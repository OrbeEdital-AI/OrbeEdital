import { TRACKED_DETAIL_FRESH_DAYS } from "./trackedPncp";
import { isDeepStrictEqual } from "node:util";
import { and, eq, inArray, or, sql } from "drizzle-orm";
import { connectors, favorites, notifications, opportunities, opportunityHistory, syncRuns } from "../../drizzle/schema";
import { searchCompras } from "../connectors/compras";
import { ConnectorError, MAX_PAGE_LIMIT, type ProcurementRecord } from "../connectors/types";
import { searchPncp, searchPncpOpen } from "../connectors/pncp";
import { ensureBuiltInConnectors } from "./opportunities";
import { getDb } from "../db";
import { buildPncpDetailUrl, normalizeProcurementStatus } from "../connectors/presentation";

export type SyncInput = {
  daysBack?: number;
  modalityCodes?: number[];
  maxPages?: number;
  allPages?: boolean;
  pageSize?: number;
  startPage?: number;
  timeoutMs?: number;
  maxRetries?: number;
  retryFastNetwork?: boolean;
  automatedPncpRetry?: boolean;
  isolatedPublicationReplay?: boolean;
  scheduledPublicationWindow?: { from: string; to: string };
  supplementalOpenProposals?: boolean;
  mode?: "publication" | "open";
  openModalityCode?: number;
  openDeadline?: string; // yyyyMMdd, scheduled PNCP window
  openLane?: "urgent" | "coverage";
  cnpj?: string;
  publicationFrom?: string; // yyyyMMdd, targeted PNCP recovery
  publicationTo?: string; // yyyyMMdd
};

type SourceCode = "pncp" | "compras.gov.br";

function parseDate(value: string | null | undefined): Date | null {
  if (!value) return null;
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) ? parsed : null;
}

/** PNCP proposal times without an offset are wall times in Brasília. */
export function parsePncpProposalInstant(value: string | null) {
  const m = /^(20\d{2}-\d{2}-\d{2})T(\d{2}:\d{2}:\d{2})(\.\d{1,3})?(Z|[+-]\d{2}:\d{2})?$/.exec(value ?? "");
  if (!m || new Date(m[1]+"T00:00:00Z").toJSON()?.slice(0,10) !== m[1] || m[2] >= "24:00:00") return null;
  return parseDate(m[1]+"T"+m[2]+(m[3]??"")+(m[4]??"-03:00"));
}

function dateKey(value: Date | null | undefined): string | null {
  return value ? value.toISOString() : null;
}

function rawText(raw: Record<string, unknown>, keys: string[]): string | null {
  for (const key of keys) {
    const value = raw[key];
    if (typeof value === "string" && value.trim()) return value.trim();
    if (typeof value === "number" && Number.isFinite(value)) return String(value);
  }
  return null;
}

function modalityStatus(record: ProcurementRecord): string {
  return normalizeProcurementStatus(record.raw);
}

export function normalizeRecord(record: ProcurementRecord, sourceId: string, sourceCode: SourceCode) {
  const raw = record.raw;
  const unit = raw.unidadeOrgao && typeof raw.unidadeOrgao === "object" && !Array.isArray(raw.unidadeOrgao)
    ? raw.unidadeOrgao as Record<string, unknown>
    : {};
  const controlNumber = record.controlNumber?.trim() || null;
  const sourceKey = record.externalId?.trim() || controlNumber;
  if (!sourceKey || sourceKey.length > 300) return null;
  const publishedAt = parseDate(record.publishedAt);
  const updatedAt = parseDate(record.updatedAt);
  const openingAt = parseDate(record.proposalOpensAt);
  const deadline = parseDate(record.proposalClosesAt);
  const yearValue = raw.anoCompra ?? raw.anoCompraPncp;
  const year = typeof yearValue === "number" && Number.isInteger(yearValue) ? yearValue : null;
  const estimatedValue = typeof record.estimatedValue === "number" ? String(record.estimatedValue) : null;
  const awardedValue = typeof record.awardedValue === "number" ? String(record.awardedValue) : null;

  return {
    connectorId: sourceId,
    sourceKey,
    controlNumber,
    procurementNumber: rawText(raw, ["numeroCompra", "sequencialCompra"]),
    processNumber: rawText(raw, ["processo", "numeroProcesso"]),
    year,
    modality: record.modalityName ?? (record.modalityCode !== null ? `Modalidade ${record.modalityCode}` : null),
    procurementType: rawText(raw, ["tipoInstrumentoConvocatorioNomePncp", "tipoInstrumentoConvocatorioNome"]),
    title: record.title?.trim() || record.description?.trim() || "Objeto não informado",
    description: record.description,
    summary: null,
    agencyName: record.organizationName,
    unitName: record.unitName,
    agencyCnpj: record.organizationCnpj,
    state: rawText(raw, ["unidadeOrgaoUfSigla"]) ?? rawText(unit, ["ufSigla"]),
    municipality: rawText(raw, ["unidadeOrgaoMunicipioNome"]) ?? rawText(unit, ["municipioNome"]),
    address: null,
    publicationDate: publishedAt,
    openingDate: openingAt,
    sessionAt: parseDate(rawText(raw, ["dataSessaoPublica", "dataHoraSessao"])),
    proposalDeadline: deadline,
    estimatedValue,
    awardedValue,
    status: modalityStatus(record),
    judgmentCriterion: rawText(raw, ["criterioJulgamentoNome", "criterioJulgamento"]),
    disputeMode: rawText(raw, ["modoDisputaNome", "modoDisputaIdPncp"]),
    sourceUrl: buildPncpDetailUrl({ agencyCnpj: record.organizationCnpj, raw }),
    noticeUrl: null,
    documents: [] as Array<Record<string, unknown>>,
    itemCount: typeof raw.quantidadeItens === "number" ? raw.quantidadeItens : null,
    lastSourceUpdateAt: updatedAt,
    lastSyncedAt: new Date(),
    updatedAt: new Date(),
    rawData: { source: record.source, raw: record.raw },
  };
}

export function comparableChanges(existing: typeof opportunities.$inferSelect, next: ReturnType<typeof normalizeRecord>) {
  if (!next) return null;
  const fields = [
    "procurementNumber", "processNumber", "year", "modality", "procurementType", "title", "description", "summary",
    "agencyName", "unitName", "agencyCnpj", "state", "municipality", "address", "publicationDate", "openingDate",
    "sessionAt", "proposalDeadline", "estimatedValue", "awardedValue", "status", "judgmentCriterion", "disputeMode",
    "sourceUrl", "noticeUrl", "documents", "itemCount", "lastSourceUpdateAt",
  ] as const;
  const dateFields = new Set<string>(["publicationDate", "openingDate", "sessionAt", "proposalDeadline", "lastSourceUpdateAt"]);
  const previousValues: Record<string, unknown> = {};
  const newValues: Record<string, unknown> = {};
  for (const field of fields) {
    const oldValue = dateFields.has(field)
      ? dateKey(existing[field] as Date | null)
      : existing[field];
    const newValue = dateFields.has(field)
      ? dateKey(next[field] as Date | null)
      : next[field];
    if (!isDeepStrictEqual(oldValue ?? null, newValue ?? null)) {
      previousValues[field] = oldValue ?? null;
      newValues[field] = newValue ?? null;
    }
  }
  return Object.keys(previousValues).length ? { previousValues, newValues } : null;
}

function classifySourceUpdate(change: NonNullable<ReturnType<typeof comparableChanges>>) {
  const previousStatus = change.previousValues.status;
  const nextStatus = change.newValues.status;
  const previousDeadline = change.previousValues.proposalDeadline;
  const nextDeadline = change.newValues.proposalDeadline;
  const terminalStatuses = new Set(["closed", "suspended", "revoked", "annulled", "homologated", "awarded"]);
  const activeStatuses = new Set(["open", "receiving_proposals"]);
  if (typeof previousStatus === "string" && typeof nextStatus === "string" &&
      terminalStatuses.has(previousStatus) && activeStatuses.has(nextStatus)) {
    return { eventType: "reopened", summary: "A fonte oficial confirmou a reabertura desta licitação." };
  }
  if (typeof previousDeadline === "string" && typeof nextDeadline === "string" &&
      Date.parse(nextDeadline) > Date.parse(previousDeadline)) {
    return { eventType: "deadline_extended", summary: "A fonte oficial prorrogou o prazo desta licitação." };
  }
  if (typeof nextStatus === "string" && ["suspended", "revoked", "annulled"].includes(nextStatus)) {
    return { eventType: "status_blocked", summary: "A fonte oficial suspendeu, revogou ou anulou esta licitação." };
  }
  return { eventType: "source_update", summary: "A fonte oficial atualizou informações desta oportunidade." };
}

function dateOnly(date: Date, compact: boolean): string {
  const iso = date.toISOString().slice(0, 10);
  return compact ? iso.replace(/-/g, "") : iso;
}

export async function syncConnector(sourceCode: SourceCode, input: SyncInput = {}) {
  const replay = input.isolatedPublicationReplay === true;
  if (!replay) await ensureBuiltInConnectors();
  const db = getDb();
  const [source] = await db.select().from(connectors).where(eq(connectors.code, sourceCode)).limit(1);
  if (!source) throw new Error("Fonte não cadastrada.");
  if (!source.enabled) throw new Error("Esta fonte está desativada.");
  const mode = input.mode ?? "publication";
  if (mode === "open" && sourceCode !== "pncp") {
    throw new ConnectorError("The open-proposals query is available only in the official PNCP API.", "invalid_input", sourceCode);
  }

  const daysBack = Math.min(120, Math.max(1, input.daysBack ?? 7));
  const scheduledWindow = input.scheduledPublicationWindow;
  if (replay && (!scheduledWindow || scheduledWindow.from !== "20261208" || scheduledWindow.to !== "20261210" ||
      input.modalityCodes?.length !== 1 || input.modalityCodes[0] !== 8 || input.maxPages !== 1 ||
      input.allPages || (input.pageSize !== 50 && input.pageSize !== 25) ||
      !Number.isSafeInteger(input.startPage) || input.startPage! < 2 || input.startPage! > 500)) {
    throw new Error("Retomada PNCP fora do lote aprovado.");
  }
  if (scheduledWindow && (sourceCode !== "pncp" || mode !== "publication" || input.supplementalOpenProposals !== false || (!replay && input.startPage !== 1) || !/^\d{8}$/.test(scheduledWindow.from) || !/^\d{8}$/.test(scheduledWindow.to))) throw new Error("Janela agendada do PNCP inválida.");
  if (input.cnpj && !/^\d{14}$/.test(input.cnpj)) throw new Error("CNPJ deve conter 14 dígitos.");
  if ((input.publicationFrom || input.publicationTo) && (!input.cnpj || sourceCode !== "pncp" || mode !== "publication")) throw new Error("Período específico exige recuperação PNCP por CNPJ.");
  if ([input.publicationFrom, input.publicationTo].some(value => value && !/^\d{8}$/.test(value))) throw new Error("Datas devem usar yyyyMMdd.");
  const allPages = input.allPages === true;
  const maxPages = allPages ? MAX_PAGE_LIMIT : Math.min(MAX_PAGE_LIMIT, Math.max(1, input.maxPages ?? 1));
  const modalityCodes = mode === "open"
    ? []
    : [...new Set(input.modalityCodes?.length ? input.modalityCodes : [6])];
  const queryModalities: Array<number | undefined> = mode === "open" ? [input.openModalityCode] : modalityCodes;
  const openDeadline = mode === "open" ? input.openDeadline ?? dateOnly(new Date(Date.now() + 90 * 86_400_000), true) : null;
  const pageSize = input.pageSize ?? 50;
  const now = new Date();
  const from = new Date(now.getTime() - daysBack * 24 * 60 * 60 * 1000);
  // Continue a bounded snapshot only when the query dimensions match.
  // This avoids confusing the publication cursor with the open-proposals cursor.
  let effectiveStartPage = input.startPage ?? 1;
  let publicationFrom = scheduledWindow?.from ?? input.publicationFrom ?? dateOnly(from, true);
  let publicationTo = scheduledWindow?.to ?? input.publicationTo ?? dateOnly(now, true);
  if (publicationFrom > publicationTo) throw new Error("Data inicial posterior à final.");
  if (sourceCode === "pncp" && input.startPage === undefined && !allPages && !input.cnpj) {
    const recentRuns = await db.select({ metadata: syncRuns.metadata })
      .from(syncRuns)
      .where(and(eq(syncRuns.connectorId, source.id), eq(syncRuns.status, "completed")))
      .orderBy(sql`started_at desc`).limit(30);
    const matching = recentRuns.map(run => run.metadata as Record<string, unknown> | null)
      .find(meta => meta?.mode === mode && meta?.daysBack === daysBack &&
        meta?.pageSize === pageSize && meta?.maxPages === maxPages &&
        JSON.stringify(meta?.modalityCodes) === JSON.stringify(modalityCodes) &&
        typeof meta?.lastPage === "number" && typeof meta?.reportedTotalPages === "number");
    if (matching) {
      const lastPage = Number(matching.lastPage);
      const totalPages = Number(matching.reportedTotalPages);
      if (lastPage > 0 && lastPage < totalPages) {
        effectiveStartPage = lastPage + 1;
        if (mode === "publication" &&
            typeof matching.publicationFrom === "string" &&
            typeof matching.publicationTo === "string") {
          publicationFrom = matching.publicationFrom;
          publicationTo = matching.publicationTo;
        } else if (mode === "publication") {
          // Legacy run had no fixed window; restart instead of mixing date ranges.
          effectiveStartPage = 1;
        }
      }
    }
  }
  const runStartedAt = new Date();
  const queryConcurrency = sourceCode === "compras.gov.br" ? 3 : 1;
  const runMetadata = { ...(replay ? { publicationReplay: true } : {}), ...(input.automatedPncpRetry ? { automatedPncpRetry: true } : {}), daysBack, modalityCodes, maxPages, allPages, pageSize, mode, queryConcurrency, effectiveStartPage, publicationFrom, publicationTo, cnpj: input.cnpj ?? null, ...(mode === "open" ? { openDeadline, openModalityCode: input.openModalityCode ?? null, openLane: input.openLane ?? null } : {}) };
  const [run] = await db.insert(syncRuns).values({ connectorId: source.id, status: "running", startedAt: runStartedAt, metadata: runMetadata }).returning();
  if (!replay) await db.update(connectors).set({ status: "running", lastRunAt: runStartedAt, updatedAt: new Date() }).where(eq(connectors.id, source.id));

  let fetched = 0;
  let inserted = 0;
  let updated = 0;
  let skipped = 0;
  let pagesFetched = 0;
  let reportedTotalRecords = 0;
  let hasReportedTotal = false;
  const pageStats: Array<Record<string, number | null>> = [];
  const failures: string[] = [];
  const durationStart = Date.now();
  try {
    for (let queryOffset = 0; queryOffset < queryModalities.length; queryOffset += queryConcurrency) {
      const modalityBatch = queryModalities.slice(queryOffset, queryOffset + queryConcurrency);
      const queryResults = await Promise.all(modalityBatch.map(async modalityCode => {
        try {
          const pages = sourceCode === "pncp"
            ? mode === "open"
              ? await searchPncpOpen({ dataFinal: openDeadline!, codigoModalidadeContratacao: modalityCode, cnpj: input.cnpj, page: effectiveStartPage, maxPages, allPages, tamanhoPagina: pageSize, timeoutMs: input.timeoutMs, maxRetries: input.maxRetries })
              : await searchPncp({ dataInicial: publicationFrom, dataFinal: publicationTo, codigoModalidadeContratacao: modalityCode!, cnpj: input.cnpj, page: effectiveStartPage, maxPages, allPages, tamanhoPagina: pageSize, timeoutMs: input.timeoutMs, maxRetries: input.maxRetries, retryFastNetwork: input.retryFastNetwork, verifyReplayPage: replay })
            : await searchCompras({ dataPublicacaoPncpInicial: dateOnly(from, false), dataPublicacaoPncpFinal: dateOnly(now, false), codigoModalidade: modalityCode!, page: 1, maxPages, allPages, tamanhoPagina: pageSize });
          return { modalityCode, pages, error: null as unknown };
        } catch (error) {
          return { modalityCode, pages: null, error };
        }
      }));
      let queryFailure: { error: unknown } | null = null;
      for (const queryResult of queryResults) {
        if (!queryResult.pages) {
          queryFailure ??= { error: queryResult.error };
          continue;
        }
        const { modalityCode, pages } = queryResult;
        for (const page of pages) {
        pagesFetched++;
        pageStats.push({
          modalityCode: modalityCode ?? null,
          page: page.metadata.page,
          totalPages: page.metadata.totalPages,
          totalRecords: page.metadata.totalRecords,
          pagesRemaining: page.metadata.pagesRemaining,
          returned: page.metadata.returned,
        });
        if (page.metadata.page === 1 && page.metadata.totalRecords !== null) {
          reportedTotalRecords += page.metadata.totalRecords;
          hasReportedTotal = true;
        }
        const batchSize = 100;
        for (let offset = 0; offset < page.items.length; offset += batchSize) {
          const batch = page.items.slice(offset, offset + batchSize);
          fetched += batch.length;
          const prepared: Array<{ record: ProcurementRecord; next: NonNullable<ReturnType<typeof normalizeRecord>> }> = [];
          const seenSourceKeys = new Set<string>();
          const seenControlNumbers = new Set<string>();
          for (const record of batch) {
            const next = normalizeRecord(record, source.id, sourceCode);
            if (!next || seenSourceKeys.has(next.sourceKey) || (next.controlNumber && seenControlNumbers.has(next.controlNumber))) {
              skipped++;
              continue;
            }
            if (replay) {
              next.openingDate = parsePncpProposalInstant(record.proposalOpensAt);
              next.proposalDeadline = parsePncpProposalInstant(record.proposalClosesAt);
            }
            seenSourceKeys.add(next.sourceKey);
            if (next.controlNumber) seenControlNumbers.add(next.controlNumber);
            prepared.push({ record, next });
          }
          if (!prepared.length) continue;

          const sourceKeys = prepared.map(({ next }) => next.sourceKey);
          const controlNumbers = [...new Set(prepared.map(({ next }) => next.controlNumber).filter((value): value is string => Boolean(value)))];
          const sameSourceCondition = and(eq(opportunities.connectorId, source.id), inArray(opportunities.sourceKey, sourceKeys));
          const lookupConditions = [sameSourceCondition];
          if (controlNumbers.length) lookupConditions.push(inArray(opportunities.controlNumber, controlNumbers));
          const lookupCondition = or(...lookupConditions);
          const existingRows = lookupCondition
            ? await db.select().from(opportunities).where(lookupCondition)
            : [];
          const existingBySourceKey = new Map(existingRows.filter(row => row.connectorId === source.id).map(row => [row.sourceKey, row]));
          const existingByControlNumber = new Map(existingRows.filter(row => row.controlNumber).map(row => [row.controlNumber!, row]));
          const inserts: Array<NonNullable<ReturnType<typeof normalizeRecord>>> = [];
          const unchangedRows: Array<typeof opportunities.$inferSelect> = [];
          const pendingUpdates: Array<{
            existing: typeof opportunities.$inferSelect;
            values: Record<string, unknown>;
            change: ReturnType<typeof comparableChanges>;
          }> = [];

          for (const { record, next } of prepared) {
            const existing = existingBySourceKey.get(next.sourceKey)
              ?? (next.controlNumber ? existingByControlNumber.get(next.controlNumber) : undefined);
            if (!existing) {
              inserts.push(next);
              continue;
            }

            if (replay && existing.lastSourceUpdateAt &&
                (!next.lastSourceUpdateAt || next.lastSourceUpdateAt < existing.lastSourceUpdateAt)) {
              skipped++;
              continue;
            }

            const existingRaw = existing.rawData && typeof existing.rawData === "object" ? existing.rawData : {};
            const radar = existingRaw.radar;
            if (radar && sourceCode === "pncp") {
              // A later list collection must not shift a Radar record three hours
              // earlier simply because the PNCP sent the same timestamp without offset.
              next.openingDate = parsePncpProposalInstant(record.proposalOpensAt) ?? existing.openingDate;
              next.proposalDeadline = parsePncpProposalInstant(record.proposalClosesAt) ?? existing.proposalDeadline;
            }
            const follow = existingRaw.pncpFollow as { deadlineVerified?: boolean; statusVerified?: boolean; verifiedAt?: string } | undefined;
            const recentFollow = follow?.verifiedAt && Date.parse(follow.verifiedAt) > Date.now() - TRACKED_DETAIL_FRESH_DAYS * 86_400_000;
            // Individually verified PNCP fields must not regress when list feeds lag.
            if (recentFollow && follow?.deadlineVerified) next.proposalDeadline = existing.proposalDeadline;
            if (recentFollow && follow?.statusVerified) next.status = existing.status;
            const change = comparableChanges(existing, next);
            const { connectorId: _incomingConnectorId, sourceKey: _incomingSourceKey, ...incomingValues } = next;
            const rawData = existing.connectorId === source.id
              ? { ...next.rawData, ...(follow ? { pncpFollow: follow } : {}), ...(radar ? { radar } : {}) }
              : {
                  ...existingRaw,
                  observedSources: [...new Set([
                    ...(Array.isArray(existingRaw.observedSources) ? existingRaw.observedSources.filter((value): value is string => typeof value === "string") : []),
                    sourceCode,
                  ])],
                  rawBySource: {
                    ...(existingRaw.rawBySource && typeof existingRaw.rawBySource === "object" ? existingRaw.rawBySource : {}),
                    [sourceCode]: record.raw,
                  },
            };
            if (!change && isDeepStrictEqual(existingRaw, rawData)) {
              unchangedRows.push(existing);
              continue;
            }
            pendingUpdates.push({
              existing,
              values: {
                ...(existing.connectorId === source.id ? next : incomingValues),
                lastSyncedAt: new Date(),
                rawData: rawData as Record<string, unknown>,
                updatedAt: new Date(),
              },
              change,
            });
          }

          const upsertRows: Array<typeof opportunities.$inferInsert> = [
            ...unchangedRows.map(existing => ({ ...existing, lastSyncedAt: new Date() })),
            ...pendingUpdates.map(({ existing, values }) => ({ ...existing, ...values } as typeof opportunities.$inferInsert)),
          ];
          if (inserts.length || upsertRows.length) {
            const historyRows = pendingUpdates.flatMap(({ existing, change }) => change ? [{
              opportunityId: existing.id,
              eventType: classifySourceUpdate(change).eventType,
              summary: classifySourceUpdate(change).summary,
              previousValues: change.previousValues,
              newValues: change.newValues,
            }] : []);
            const createdCount = await db.transaction(async tx => {
              let createdRows = 0;
              if (inserts.length) {
                const created = await tx.insert(opportunities).values(inserts).onConflictDoNothing().returning({ id: opportunities.id });
                createdRows = created.length;
              }
              if (upsertRows.length) await tx.insert(opportunities).values(upsertRows).onConflictDoUpdate({
                target: opportunities.id,
                set: {
                  connectorId: sql`excluded.connector_id`,
                  sourceKey: sql`excluded.source_key`,
                  controlNumber: sql`excluded.control_number`,
                  procurementNumber: sql`excluded.procurement_number`,
                  processNumber: sql`excluded.process_number`,
                  year: sql`excluded.year`,
                  modality: sql`excluded.modality`,
                  procurementType: sql`excluded.procurement_type`,
                  title: sql`excluded.title`,
                  description: sql`excluded.description`,
                  summary: sql`excluded.summary`,
                  agencyName: sql`excluded.agency_name`,
                  unitName: sql`excluded.unit_name`,
                  agencyCnpj: sql`excluded.agency_cnpj`,
                  state: sql`excluded.state`,
                  municipality: sql`excluded.municipality`,
                  address: sql`excluded.address`,
                  publicationDate: sql`excluded.publication_date`,
                  openingDate: sql`excluded.opening_date`,
                  sessionAt: sql`excluded.session_at`,
                  proposalDeadline: sql`case when ${opportunities.rawData}->'pncpFollow'->>'deadlineVerified' = 'true' and (${opportunities.rawData}->'pncpFollow'->>'verifiedAt') > ${new Date(Date.now() - TRACKED_DETAIL_FRESH_DAYS * 86_400_000).toISOString()} then ${opportunities.proposalDeadline} else excluded.proposal_deadline end`,
                  estimatedValue: sql`excluded.estimated_value`,
                  awardedValue: sql`excluded.awarded_value`,
                  status: sql`case when ${opportunities.rawData}->'pncpFollow'->>'statusVerified' = 'true' and (${opportunities.rawData}->'pncpFollow'->>'verifiedAt') > ${new Date(Date.now() - TRACKED_DETAIL_FRESH_DAYS * 86_400_000).toISOString()} then ${opportunities.status} else excluded.status end`,
                  judgmentCriterion: sql`excluded.judgment_criterion`,
                  disputeMode: sql`excluded.dispute_mode`,
                  sourceUrl: sql`excluded.source_url`,
                  noticeUrl: sql`excluded.notice_url`,
                  documents: sql`excluded.documents`,
                  itemCount: sql`excluded.item_count`,
                  lastSourceUpdateAt: sql`excluded.last_source_update_at`,
                  lastSyncedAt: sql`excluded.last_synced_at`,
                  rawData: sql`case when ${opportunities.rawData} ? 'pncpFollow' then coalesce(excluded.raw_data, '{}'::jsonb) || jsonb_build_object('pncpFollow', ${opportunities.rawData}->'pncpFollow') else excluded.raw_data end`,
                  updatedAt: sql`excluded.updated_at`,
                },
              });
              if (historyRows.length) {
                await tx.insert(opportunityHistory).values(historyRows);
                // Notify only users who explicitly saved the opportunity.
                // Events are emitted from observed source changes, not from
                // a future deadline alone.
                const actionable = historyRows.filter(row =>
                  row.eventType === "reopened" || row.eventType === "deadline_extended");
                if (actionable.length) {
                  const watched = await tx.select({
                    userId: favorites.userId,
                    opportunityId: favorites.opportunityId,
                  }).from(favorites).where(inArray(favorites.opportunityId, actionable.map(row => row.opportunityId)));
                  const eventByOpportunity = new Map(actionable.map(row => [row.opportunityId, row]));
                  const notices = watched.flatMap(watch => {
                    const event = eventByOpportunity.get(watch.opportunityId);
                    if (!event) return [];
                    return [{
                      userId: watch.userId,
                      opportunityId: watch.opportunityId,
                      type: event.eventType,
                      title: event.eventType === "reopened" ? "Licitação reaberta" : "Prazo de licitação prorrogado",
                      message: event.summary,
                      href: `/app/opportunities/${watch.opportunityId}`,
                    }];
                  });
                  if (notices.length) await tx.insert(notifications).values(notices);
                }
              }
              return createdRows;
            });
            inserted += createdCount;
            skipped += inserts.length - createdCount;
            updated += historyRows.length;
          }
        }
        }
      }
      if (queryFailure) throw queryFailure.error;
    }
    const duration = Date.now() - durationStart;
    const finalPage = pageStats.at(-1)?.page ?? effectiveStartPage;
    const finalTotalPages = pageStats.at(-1)?.totalPages ?? null;
    const incompleteCoverage = finalTotalPages !== null && finalPage < finalTotalPages;
    if (incompleteCoverage) {
      console.warn("[ingestion] partial page coverage", { sourceCode, mode, finalPage, finalTotalPages, nextPage: finalPage + 1 });
    }
    await db.update(syncRuns).set({ status: "completed", finishedAt: new Date(), fetchedCount: fetched, insertedCount: inserted, updatedCount: updated, errorCount: failures.length, metadata: { ...runMetadata, pagesFetched, pageStats, lastPage: finalPage, reportedTotalPages: finalTotalPages, incompleteCoverage, nextPage: incompleteCoverage ? finalPage + 1 : 1, reportedTotalRecords: hasReportedTotal ? reportedTotalRecords : null, skipped } }).where(eq(syncRuns.id, run.id));
    if (!replay) await db.update(connectors).set({ status: "active", importedCount: source.importedCount + inserted, errorCount: source.errorCount, lastError: null, averageDurationMs: duration, nextRunAt: new Date(Date.now() + source.frequencySeconds * 1000), updatedAt: new Date() }).where(eq(connectors.id, source.id));
    // A busca por data de publicação não reencontra licitações antigas reabertas.
    // Em toda coleta PNCP automática, complementar com propostas abertas,
    // independentemente da data original de publicação. A paginação desse
    // segundo percurso mantém cursor próprio (mode=open) entre execuções.
    if (sourceCode === "pncp" && mode === "publication" && input.supplementalOpenProposals !== false && !input.cnpj && !input.publicationFrom && !input.publicationTo) {
      // A coleta complementar é independente: falhas ficam registradas no histórico
      // da coleta principal, sem apagar licitações já importadas com sucesso.
      let supplemental: Record<string, unknown>;
      try {
        const openResult = await syncConnector("pncp", { mode: "open", daysBack, maxPages, pageSize });
        supplemental = {
          status: "completed", runId: openResult.runId, fetched: openResult.fetched,
          inserted: openResult.inserted, updated: openResult.updated,
          pagesFetched: openResult.pagesFetched,
          incompleteCoverage: openResult.reportedTotalPages !== null && openResult.lastPage < openResult.reportedTotalPages,
        };
      } catch (openError) {
        const reason = openError instanceof Error ? openError.message.slice(0, 250) : "Falha desconhecida";
        supplemental = { status: "failed", reason };
        console.error("[ingestion] PNCP open-proposals supplemental sync failed", reason);
      }
      await db.update(syncRuns).set({
        metadata: { ...runMetadata, pagesFetched, pageStats, lastPage: finalPage,
          reportedTotalPages: finalTotalPages, incompleteCoverage,
          nextPage: incompleteCoverage ? finalPage + 1 : 1,
          reportedTotalRecords: hasReportedTotal ? reportedTotalRecords : null,
          skipped, supplementalOpenProposals: supplemental },
      }).where(eq(syncRuns.id, run.id));
      // A consulta complementar pode ter atualizado a situação da fonte; restaurar
      // o resultado da coleta principal apenas quando ambas terminaram bem.
      if (supplemental.status === "completed") {
        await db.update(connectors).set({ status: "active", lastError: null, updatedAt: new Date() }).where(eq(connectors.id, source.id));
      }
    }
    return { sourceCode, mode, pagesFetched, reportedTotalRecords: hasReportedTotal ? reportedTotalRecords : null, lastPage: pageStats.at(-1)?.page ?? effectiveStartPage, reportedTotalPages: pageStats.at(-1)?.totalPages ?? null, fetched, inserted, updated, skipped, durationMs: duration, runId: run.id };
  } catch (error) {
    const duration = Date.now() - durationStart;
    const errorCode = error instanceof ConnectorError ? `${error.code}${error.status ? `_${error.status}` : ""}` : "sync_failed";
    await db.update(syncRuns).set({ status: "failed", finishedAt: new Date(), fetchedCount: fetched, insertedCount: inserted, updatedCount: updated, errorCount: 1, errorSummary: errorCode, metadata: { ...runMetadata, pagesFetched, pageStats, reportedTotalRecords: hasReportedTotal ? reportedTotalRecords : null, skipped } }).where(eq(syncRuns.id, run.id));
    if (!replay) await db.update(connectors).set({ status: "error", errorCount: source.errorCount + 1, lastError: errorCode, averageDurationMs: duration, updatedAt: new Date() }).where(eq(connectors.id, source.id));
    throw new Error(`Falha ao consultar a fonte oficial (${errorCode}).`);
  }
}
