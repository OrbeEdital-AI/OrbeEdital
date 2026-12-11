import { readPublicationReplay } from "./pncpPublicationReplay";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { auditLogs, connectors, syncRuns } from "../../drizzle/schema";
import { getDb } from "../db";

const lanes = ["urgent", "coverage"] as const;
const object = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : {};
const count = (v: unknown) => typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? v : null;
const positive = (v: unknown) => { const n = count(v); return n !== null && n > 0 ? n : null; };
const ymd = (v: unknown) => typeof v === "string" && /^\d{8}$/.test(v) ? v : null;
const modalityCode = (v: unknown) => { const n = positive(v); return n !== null && n <= 99 ? n : null; };

export function summarizeCoverageRun(metaInput: unknown, status: string, errorCount: number | null, error: string | null) {
  const m = object(metaInput);
  const mode = m.mode === "open" ? "open" : m.mode === "publication" ? "publication" : null;
  const lane = mode === "open" && (m.openLane === "urgent" || m.openLane === "coverage") ? m.openLane : null;
  const modalities = Array.isArray(m.modalityCodes) ? m.modalityCodes.map(modalityCode).filter((n): n is number => n !== null).slice(0, 20) : [];
  const totalPages = (mode === "open" || (mode === "publication" && modalities.length === 1)) ? positive(m.reportedTotalPages) : null;
  const lastPage = positive(m.lastPage);
  const pagesFetched = count(m.pagesFetched);
  const coverage = status === "completed" && !errorCount && totalPages !== null &&
    lastPage !== null && pagesFetched !== null && pagesFetched > 0
    ? (lastPage < totalPages ? "partial" : "last-page") : "unknown";
  const errorCode = error?.match(/^(?:network|timeout|invalid_input|invalid_response|http_[1-5]\d\d)$/i)?.[0]?.toLowerCase() ?? (error || errorCount ? "other" : null);
  return { mode, lane, modality: mode === "open" ? modalityCode(m.openModalityCode) : null, modalities,
    deadline: mode === "open" ? ymd(m.openDeadline) : null,
    from: mode === "publication" ? ymd(m.publicationFrom) : null, to: mode === "publication" ? ymd(m.publicationTo) : null,
    firstPage: positive(m.effectiveStartPage), lastPage, totalPages, pagesFetched,
    recordsPerPage: positive(m.pageSize), skipped: count(m.skipped),
    automaticRetry: m.automatedPncpRetry === true, publicationReplay: m.publicationReplay === true, coverage, errorCode } as const;
}

export function summarizeCoverageCursors(raw: unknown, today: string) {
  const state = object(raw);
  return lanes.flatMap(lane => Object.entries(object(object(state[lane]).cursors)).flatMap(([key, value]) => {
    if (!/^\d{1,2}$/.test(key)) return [];
    const modality = modalityCode(Number(key));
    const cursor = object(value);
    const page = positive(cursor.page), deadline = ymd(cursor.deadline);
    if (!modality || !page || !deadline) return [];
    return [{ lane, modality, page, deadline, recordsPerPage: cursor.pageSize === 25 ? 25 : 50, expired: deadline < today }];
  }));
}

export function summarizePncpRecovery(raw: unknown, now: number) {
  const v = object(raw);
  const queuedAt = positive(v.queuedAt);
  const remaining = count(v.remaining);
  const attempts = count(v.attempts);
  if (!queuedAt || remaining === null || attempts === null) return null;
  const status = v.status;
  if (status !== "queued" && status !== "waiting" && status !== "running" &&
      status !== "unresolved" && status !== "recovered") return null;
  const liveLease = status === "running" && (positive(v.leaseUntil) ?? 0) > now;
  const waiting = status === "queued" || status === "waiting" || status === "running";
  const expiresAt = positive(v.expiresAt) ?? 0;
  const retryState = waiting && !liveLease && (expiresAt <= now || attempts >= 5) ? "unresolved"
    : status === "running" && !liveLease ? "waiting" : status;
  return {
    status: retryState, queuedAt, remaining, attempts,
    nextAttemptAt: retryState === "waiting" || retryState === "queued" ? positive(v.availableAt) : null,
  };
}

export async function getCollectionCoverage() {
  const db = getDb();
  const sources = await db.select({
    id: connectors.id, code: connectors.code, enabled: connectors.enabled,
    lastRunAt: connectors.lastRunAt,
    cursors: sql<unknown>`${connectors.configuration} -> 'pncpOpenBatches'`,
    recovery: sql<unknown>`${connectors.configuration} -> 'pncpRecoverySummary'`,
  }).from(connectors).where(inArray(connectors.code, ["pncp", "compras.gov.br"]));
  const now = new Date();
  const [history, scheduled, publicationReplay] = await Promise.all([Promise.all(sources.map(async source => {
    const rows = await db.select({
      id: syncRuns.id, status: syncRuns.status, startedAt: syncRuns.startedAt, finishedAt: syncRuns.finishedAt,
      fetched: syncRuns.fetchedCount, inserted: syncRuns.insertedCount, updated: syncRuns.updatedCount,
      errorCount: syncRuns.errorCount, errorSummary: syncRuns.errorSummary,
      metadata: sql<unknown>`jsonb_build_object(
        'mode', ${syncRuns.metadata}->'mode', 'openLane', ${syncRuns.metadata}->'openLane',
        'openModalityCode', ${syncRuns.metadata}->'openModalityCode', 'modalityCodes', ${syncRuns.metadata}->'modalityCodes',
        'openDeadline', ${syncRuns.metadata}->'openDeadline', 'publicationFrom', ${syncRuns.metadata}->'publicationFrom',
        'publicationTo', ${syncRuns.metadata}->'publicationTo', 'effectiveStartPage', ${syncRuns.metadata}->'effectiveStartPage',
        'lastPage', ${syncRuns.metadata}->'lastPage', 'reportedTotalPages', ${syncRuns.metadata}->'reportedTotalPages',
        'pagesFetched', ${syncRuns.metadata}->'pagesFetched', 'pageSize', ${syncRuns.metadata}->'pageSize',
        'skipped', ${syncRuns.metadata}->'skipped', 'automatedPncpRetry', ${syncRuns.metadata}->'automatedPncpRetry',
        'publicationReplay', ${syncRuns.metadata}->'publicationReplay')`,
    }).from(syncRuns).where(eq(syncRuns.connectorId, source.id)).orderBy(desc(syncRuns.startedAt)).limit(60);
    return rows.map(({ metadata, errorSummary, ...run }) => ({
      ...run, source: source.code, ...summarizeCoverageRun(metadata, run.status, run.errorCount, errorSummary),
    }));
  })), Promise.all(sources.map(async ({ code }) => {
    const [event] = await db.select({ at: auditLogs.createdAt, action: auditLogs.action }).from(auditLogs)
      .where(and(eq(auditLogs.entityType, "connector"), eq(auditLogs.entityId, code),
        inArray(auditLogs.action, ["source.schedule.completed", "source.schedule.partial", "source.schedule.failed"]),
        sql`${auditLogs.details}->>'scheduler' = 'supabase_cron'`,
        sql`${auditLogs.createdAt} >= now() - interval '14 days'`))
      .orderBy(desc(auditLogs.createdAt)).limit(1);
    return event ?? null;
  })), readPublicationReplay()]);
  return {
    checkedAt: now, publicationReplay,
    pncpRecovery: summarizePncpRecovery(sources.find(source => source.code === "pncp" && source.enabled)?.recovery, now.getTime()),
    sources: sources.map(({ code, enabled, lastRunAt }, index) => ({ code, enabled, lastRunAt, scheduled: scheduled[index] ?? null })),
    cursors: summarizeCoverageCursors(sources.find(source => source.code === "pncp")?.cursors, now.toISOString().slice(0, 10).replaceAll("-", "")),
    runs: history.flat().sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime()),
  };
}

export type CollectionCoverage = Awaited<ReturnType<typeof getCollectionCoverage>>;
