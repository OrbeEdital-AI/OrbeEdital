import { and, eq, exists, or, gte, isNull, sql } from "drizzle-orm";
import { auditLogs, favorites, notifications, opportunities, opportunityHistory } from "../../drizzle/schema";
import { normalizeProcurementStatus } from "../connectors/presentation";
import { getDb } from "../db";
import { officialTrackedEmailFields, trackedEmailConfig, TRACKED_EMAIL_ENTITY, TRACKED_EMAIL_QUEUED } from "./trackedEmailPilot";

type Json = Record<string, unknown>;
type Document = { id: string; title: string; publishedAt: string };
type Snapshot = { opening: Date | null; deadline: Date | null; status: string | null; revision: string | null };
type Change = { eventType: string; summary: string; previousValues: Json; newValues: Json };
type Opportunity = typeof opportunities.$inferSelect;

const object = (value: unknown): Json => value && typeof value === "object" && !Array.isArray(value) ? value as Json : {};
const text = (value: unknown): string => typeof value === "string" ? value.trim() : "";
const day = 86_400_000;
export const TRACKED_DETAIL_FRESH_DAYS = 3;
export const TRACKED_PNCP_DETAIL_TIMEOUT_MS = 36_000;
export const TRACKED_PNCP_DOCUMENT_TIMEOUT_MS = 6_500;
const TRACKED_PNCP_MAX_PER_RUN = 6;
const TRACKED_PNCP_CONCURRENCY = 3;
const brasilia = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" });

// PNCP supplies local procurement times without an offset on this route.
function pncpDate(value: unknown): Date | null {
  const raw = text(value);
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)?$/.test(raw)) return null;
  const d = new Date(/(?:Z|[+-]\d\d:\d\d)$/.test(raw) ? raw : raw + "-03:00");
  return Number.isFinite(d.getTime()) ? d : null;
}

export function trackedPncpUrls(control: string | null) {
  const id = control?.match(/^(\d{14})-1-0*([1-9]\d{0,11})\/(20\d{2}|2100)$/);
  if (!id) return null;
  const path = `orgaos/${id[1]}/compras/${id[3]}/${id[2]}`;
  return {
    detail: `https://pncp.gov.br/api/consulta/v1/${path}`,
    documents: `https://pncp.gov.br/api/pncp/v1/${path}/arquivos`,
    publicUrl: `https://pncp.gov.br/app/editais/${id[1]}/${id[3]}/${id[2]}`,
  };
}

export function parseTrackedSnapshot(payload: unknown, control: string): Snapshot | null {
  const raw = object(payload);
  if (raw.numeroControlePNCP !== control) return null;
  const status = normalizeProcurementStatus(raw);
  const deadline = pncpDate(raw.dataEncerramentoProposta);
  if (!deadline && status === "unknown") return null;
  return {
    opening: pncpDate(raw.dataAberturaProposta), deadline, status: status === "unknown" ? null : status,
    revision: pncpDate(raw.dataAtualizacaoGlobal ?? raw.dataAtualizacao)?.toISOString() ?? null,
  };
}

export function parseTrackedDocuments(payload: unknown): Document[] | null {
  if (!Array.isArray(payload) || payload.length > 500) return null;
  const result = new Map<string, Document>();
  for (const value of payload) {
    const row = object(value);
    const id = Number(row.sequencialDocumento);
    const title = text(row.titulo).replace(/\s+/g, " ").slice(0, 180);
    if (!Number.isSafeInteger(id) || id < 1 || !title || typeof row.statusAtivo !== "boolean") return null;
    if (row.statusAtivo) result.set(String(id), { id: String(id), title, publishedAt: text(row.dataPublicacaoPncp).slice(0, 40) });
  }
  return [...result.values()].sort((a, b) => Number(a.id) - Number(b.id));
}

export function trackedPncpChange(current: Pick<Opportunity, "proposalDeadline" | "status" | "rawData">, fresh: Snapshot | null, documents: Document[] | null) {
  const watch = object(current.rawData?.pncpFollow);
  const previousRevision = text(watch.revision);
  if (previousRevision && fresh?.revision && fresh.revision < previousRevision) fresh = null;
  const previous = current.proposalDeadline;
  const rawDeadline = text(object(current.rawData?.raw).dataEncerramentoProposta);
  // Older ingestion interpreted a PNCP local time as UTC. Correct its display,
  // but do not send a deadline-change notice if the source value is unchanged.
  const legacy = !watch.deadlineVerified && rawDeadline && previous &&
    new Date(rawDeadline + (/(?:Z|[+-]\d\d:\d\d)$/.test(rawDeadline) ? "" : "Z")).getTime() === previous.getTime();
  const before = legacy ? pncpDate(rawDeadline) ?? previous : previous;
  const previousValues: Json = {};
  const newValues: Json = {};
  const messages: string[] = [];
  let type = "tracked_pncp_update";
  if (fresh?.deadline && before?.getTime() !== fresh.deadline.getTime()) {
    previousValues.proposalDeadline = before?.toISOString() ?? null;
    newValues.proposalDeadline = fresh.deadline.toISOString();
    type = before && fresh.deadline > before ? "deadline_extended" : "tracked_deadline_changed";
    messages.push(`Prazo: ${before ? brasilia.format(before) : "não informado"} → ${brasilia.format(fresh.deadline)} (Brasília).`);
  }
  const blocks: Record<string, string> = { suspended: "suspensa", revoked: "revogada", annulled: "anulada" };
  const reopened = fresh?.status && ["open", "receiving_proposals", "published"].includes(fresh.status)
    && ["suspended", "closed"].includes(current.status);
  if (fresh?.status && fresh.status !== current.status && (blocks[fresh.status] || reopened)) {
    previousValues.status = current.status;
    newValues.status = fresh.status;
    type = blocks[fresh.status] ? "status_blocked" : reopened ? "reopened" : "tracked_status_changed";
    messages.push(blocks[fresh.status] ? `Situação no PNCP: ${blocks[fresh.status]}.` : "O PNCP registrou uma mudança após o bloqueio da licitação.");
  }
  // The first successful document request establishes a baseline, not a flood of old notices.
  if (documents && Array.isArray(watch.documents)) {
    const old = new Map(watch.documents.map(d => [text(object(d).id), object(d)]));
    const added = documents.filter(d => {
      const previous = old.get(d.id);
      return !previous || previous.title !== d.title || previous.publishedAt !== d.publishedAt;
    });
    if (added.length) {
      previousValues.documents = [];
      newValues.documents = added;
      messages.push(`Novo documento ou nova versão: ${added.slice(0, 3).map(d => d.title).join(", ")}${added.length > 3 ? ` e mais ${added.length - 3}` : ""}.`);
    }
  }
  const change: Change | null = messages.length ? { eventType: type, summary: messages.join(" "), previousValues, newValues } : null;
  return { fresh, change };
}

type ReadFailure = "timeout" | "network" | "invalid_payload" | "stale_revision" | `http_${number}`;
type JsonResponse = { data: unknown; failure: null } | { data: null; failure: ReadFailure };
type TimeoutSignal = (ms: number) => AbortSignal;

async function json(url: string, fetcher: typeof fetch, timeout: AbortSignal, allowEmpty = false): Promise<JsonResponse> {
  try {
    const resp = await fetcher(url, { headers: { Accept: "application/json" }, redirect: "error", signal: timeout });
    if (resp.status === 204 && allowEmpty) return { data: [], failure: null };
    if (!resp.ok) return { data: null, failure: `http_${resp.status}` };
    try {
      return { data: await resp.json(), failure: null };
    } catch {
      return { data: null, failure: timeout.aborted ? "timeout" : "invalid_payload" };
    }
  } catch {
    return { data: null, failure: timeout.aborted ? "timeout" : "network" };
  }
}

export async function fetchTrackedPncp(
  control: string,
  fetcher: typeof fetch = fetch,
  timeoutSignal: TimeoutSignal = ms => AbortSignal.timeout(ms),
) {
  const urls = trackedPncpUrls(control);
  if (!urls) return null;
  // The detail endpoint can take tens of seconds, even for a single known ID.
  // The documents endpoint is independent and keeps its original budget.
  const [detail, files] = await Promise.all([
    json(urls.detail, fetcher, timeoutSignal(TRACKED_PNCP_DETAIL_TIMEOUT_MS)),
    json(urls.documents, fetcher, timeoutSignal(TRACKED_PNCP_DOCUMENT_TIMEOUT_MS), true),
  ]);
  const snapshot = parseTrackedSnapshot(detail.data, control);
  const documents = parseTrackedDocuments(files.data);
  return {
    snapshot, documents,
    detailFailure: detail.failure ?? (!snapshot ? "invalid_payload" : null),
    documentFailure: files.failure ?? (!documents ? "invalid_payload" : null),
  };
}

export async function refreshTrackedPncp(limit = 6, fetcher: typeof fetch = fetch) {
  const db = getDb();
  const rows = await db.select({ id: opportunities.id, controlNumber: opportunities.controlNumber })
    .from(opportunities)
    .where(and(
      sql`${opportunities.controlNumber} ~ '^[0-9]{14}-1-[0-9]+/[0-9]{4}$'`,
      or(isNull(opportunities.proposalDeadline), gte(opportunities.proposalDeadline, new Date(Date.now() - 30 * day))),
      exists(db.select({ id: favorites.id }).from(favorites).where(eq(favorites.opportunityId, opportunities.id))),
    ))
    .orderBy(sql`coalesce(${opportunities.rawData}->'pncpFollow'->>'attemptedAt', '')`, opportunities.id)
    .limit(Math.min(TRACKED_PNCP_MAX_PER_RUN, Math.max(1, limit)));
  const observedNow = new Date();
  const observedAt = observedNow.toISOString();
  const emailPilot = trackedEmailConfig();
  let checked = 0, deadlineChecks = 0, statusChecks = 0, documentChecks = 0, changed = 0, failed = 0;
  const detailErrors: Partial<Record<ReadFailure, number>> = {};
  const documentErrors: Partial<Record<ReadFailure, number>> = {};
  async function checkOne(row: typeof rows[number]) {
    if (!row.controlNumber) return;
    try {
      const read = await fetchTrackedPncp(row.controlNumber, fetcher);
      if (!read) return;
      const { snapshot: observed, documents, detailFailure, documentFailure } = read;
      const result = await db.transaction(async tx => {
        const [current] = await tx.select().from(opportunities).where(eq(opportunities.id, row.id)).for("update");
        if (!current || current.controlNumber !== row.controlNumber) return;
        const watch = object(current.rawData?.pncpFollow);
        if (text(watch.attemptedAt) >= observedAt) return;
        const { fresh, change } = trackedPncpChange(current, observed, documents);
        const detailReason = detailFailure ?? (!fresh ? "stale_revision" : null);
        // Allow documents-only success, but don't clear the previous valid baseline.
        const storedDocuments = new Map(
          (Array.isArray(watch.documents) ? watch.documents : []).map(d => [text(object(d).id), d] as const),
        );
        if (documents) for (const doc of documents) storedDocuments.set(doc.id, doc);
        const state = {
          ...watch, attemptedAt: observedAt, lastDeadlineConfirmed: !!fresh?.deadline, lastStatusConfirmed: !!fresh?.status,
          ...(fresh ? { verifiedAt: observedAt, detailFailed: false, detailFailure: null, revision: fresh.revision ?? watch.revision } : { detailFailed: true, detailFailure: detailReason }),
          ...(fresh?.deadline ? { deadlineVerified: true } : {}),
          ...(fresh?.status ? { statusVerified: true } : {}),
          ...(documents ? { documents: [...storedDocuments.values()].slice(-500), documentsVerifiedAt: observedAt, documentsFailed: false, documentsFailure: null } : { documentsFailed: true, documentsFailure: documentFailure }),
        };
        await tx.update(opportunities).set({
          rawData: { ...current.rawData, pncpFollow: state },
          ...(fresh?.deadline ? { proposalDeadline: fresh.deadline } : {}),
          ...(fresh?.status ? { status: fresh.status } : {}),
          ...(change ? { updatedAt: new Date(observedAt) } : {}),
        }).where(eq(opportunities.id, row.id));
        if (change) {
          await tx.insert(opportunityHistory).values({ opportunityId: row.id, ...change });
          const watchers = await tx.select({ userId: favorites.userId }).from(favorites).where(eq(favorites.opportunityId, row.id));
          if (watchers.length) await tx.insert(notifications).values(watchers.map(watcher => ({
            ...watcher, opportunityId: row.id, type: change.eventType,
            title: `Atualização no edital: ${current.title.slice(0, 180)}`,
            message: change.summary, href: `/app/opportunities/${row.id}`,
          })));
          if (fresh && emailPilot && watchers.some(watcher => watcher.userId === emailPilot.userId)) {
            const fields = officialTrackedEmailFields(change, fresh, observedNow);
            if (fields.length) await tx.insert(auditLogs).values({
              actorUserId: emailPilot.userId, action: TRACKED_EMAIL_QUEUED, entityType: TRACKED_EMAIL_ENTITY,
              entityId: row.id, details: { control: row.controlNumber, fields },
            });
          }
        }
        return {
          detail: !!fresh, deadline: !!fresh?.deadline, status: !!fresh?.status, docs: !!documents,
          changed: !!change, detailReason, documentFailure,
        };
      });
      if (!result) return; // Record was superseded by another check or no longer exists.
      if (result.detail) checked++;
      if (result.deadline) deadlineChecks++;
      if (result.status) statusChecks++;
      if (result.docs) documentChecks++;
      if (result.changed) changed++;
      if (result.detailReason) detailErrors[result.detailReason] = (detailErrors[result.detailReason] ?? 0) + 1;
      if (result.documentFailure) documentErrors[result.documentFailure] = (documentErrors[result.documentFailure] ?? 0) + 1;
      if (!result.detail && !result.docs) failed++;
    } catch {
      failed++;
    }
  }
  // Two waves at most: up to 72 s for PNCP requests, within the existing
  // scheduled endpoint budget and independent of the main collection.
  for (let i = 0; i < rows.length; i += TRACKED_PNCP_CONCURRENCY) {
    await Promise.all(rows.slice(i, i + TRACKED_PNCP_CONCURRENCY).map(checkOne));
  }
  return { scanned: rows.length, checked, deadlineChecks, statusChecks, documentChecks, changed, failed, detailErrors, documentErrors };
}
