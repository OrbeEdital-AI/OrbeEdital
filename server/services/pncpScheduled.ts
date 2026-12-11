import type { SyncInput, syncConnector as syncConnectorType } from "./ingestion";

type Sync = typeof syncConnectorType;
type SyncResult = Awaited<ReturnType<Sync>>;
type Attempt = { status: "completed"; result: SyncResult }
  | { status: "failed"; error: string };
type Lane = "urgent" | "coverage";
type Cursor = { page: number; deadline: string; pageSize?: 25 };
type LaneState = { index: number; retry: boolean; cursors: Record<string, Cursor> };
type Health = { status: Attempt["status"]; at?: string; fetched?: number };

const modalities = [6, 8, 9, 4, 5, 7, 12, 13];
const openModalities = {
  urgent: [6, 8, 9, 4, 5, 7, 12, 13, 1, 2, 3, 10, 11],
  coverage: [8, 6, 4, 9, 5, 7, 12, 13, 1, 2, 3, 10, 11],
};
const days = { urgent: 7, coverage: 90 };
const object = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const boundedIndex = (value: unknown, length: number) =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value % length : 0;
const date = (now: Date, horizon = 0) =>
  new Date(now.getTime() + horizon * 86_400_000).toISOString().slice(0, 10).replaceAll("-", "");

async function attempt(call: () => Promise<SyncResult>): Promise<Attempt> {
  try {
    return { status: "completed", result: await call() };
  } catch (error) {
    return { status: "failed", error: error instanceof Error ? error.message.slice(0, 200) : "Erro desconhecido" };
  }
}

async function openBatch(lane: Lane, raw: unknown, now: Date, sync: Sync, timeoutAllowanceMs = 40_000) {
  const state = object(raw);
  const order = openModalities[lane];
  const index = boundedIndex(state.index, order.length);
  const modality = order[index];
  const cursors: LaneState["cursors"] = {};
  for (const code of order) {
    const saved = object(object(state.cursors)[code]);
    if (typeof saved.page === "number" && Number.isSafeInteger(saved.page) && saved.page >= 1 &&
        typeof saved.deadline === "string" && /^\d{8}$/.test(saved.deadline) && saved.deadline >= date(now)) {
      cursors[code] = { page: saved.page, deadline: saved.deadline, ...(lane === "coverage" && saved.pageSize === 25 ? { pageSize: 25 as const } : {}) };
    }
  }
  const cursor = cursors[modality] ?? { page: 1, deadline: date(now, days[lane]) };
  // Commit one page at a time. A timeout on a deep page cannot discard an earlier page.
  const pageSize = cursor.pageSize ?? 50;
  const pageTimeoutMs = lane === "coverage" && state.retry === true
    ? Math.max(40_000, Math.min(54_000, timeoutAllowanceMs)) : 40_000;
  const run = await attempt(() => sync("pncp", {
    mode: "open", openLane: lane, openModalityCode: modality, openDeadline: cursor.deadline,
    startPage: cursor.page, maxPages: 1, pageSize, timeoutMs: pageTimeoutMs, maxRetries: 0,
  }));
  const retry = run.status === "failed" && state.retry !== true;
  if (run.status === "failed") {
    // After both coverage attempts time out, use half-sized pages at the same
    // record offset. Keep the 90-day cutoff and never skip the failed page.
    const useSmallerPage = lane === "coverage" && state.retry === true && pageSize === 50 && /\btimeout\b/i.test(run.error);
    const smallerPage = (cursor.page - 1) * 2 + 1;
    cursors[modality] = useSmallerPage && Number.isSafeInteger(smallerPage)
      ? { ...cursor, page: smallerPage, pageSize: 25 }
      : cursor;
  } else if (run.result.reportedTotalPages !== null && cursor.page < run.result.reportedTotalPages) {
    cursors[modality] = { ...cursor, page: cursor.page + 1 };
  } else {
    delete cursors[modality]; // Start the next sweep on page 1 with a fresh horizon.
  }
  // Retry once in the following scheduled round, then give other modalities a turn.
  const next: LaneState = { index: retry ? index : (index + 1) % order.length, retry, cursors };
  return { ...run, lane, modality, page: cursor.page, pageSize, pageTimeoutMs, deadline: cursor.deadline, next };
}

const health = (run: Attempt, old: unknown, at: string): Health => {
  const previous = object(old);
  return run.status === "completed"
    ? { status: run.status, at, fetched: run.result.fetched }
    : { status: run.status, ...(typeof previous.at === "string" ? { at: previous.at } : {}) };
};

export async function collectScheduledPncp(configuration: Record<string, unknown>, sync: Sync, now = new Date()) {
  const started = performance.now();
  const modalityIndex = boundedIndex(configuration.publicationModalityIndex, modalities.length);
  const publicationModality = modalities[modalityIndex];
  const previousRetry = object(configuration.pncpPublicationRetry);
  const hasSavedWindow = previousRetry.modality === publicationModality &&
    typeof previousRetry.from === "string" && /^\d{8}$/.test(previousRetry.from) && previousRetry.from >= date(now, -4) &&
    typeof previousRetry.to === "string" && /^\d{8}$/.test(previousRetry.to) && previousRetry.to <= date(now) &&
    previousRetry.from <= previousRetry.to;
  const window = hasSavedWindow
    ? { from: String(previousRetry.from), to: String(previousRetry.to) }
    : { from: date(now, -2), to: date(now) };
  const publication = await attempt(() => sync("pncp", {
    mode: "publication", daysBack: 2, modalityCodes: [publicationModality],
    startPage: 1, maxPages: 1, pageSize: 50, timeoutMs: 40_000,
    maxRetries: 0, retryFastNetwork: true, supplementalOpenProposals: false, scheduledPublicationWindow: window,
  }));
  const retryPublication = publication.status === "failed" && !hasSavedWindow &&
    /\b(?:network|timeout|http_429|http_5\d{2})\b/i.test(publication.error);
  const state = object(configuration.pncpOpenBatches);
  // Keep ingestion serial: both batches can update the same opportunity and connector.
  const urgent = await openBatch("urgent", state.urgent, now, sync);
  // A coverage retry can borrow time left by faster earlier batches without
  // increasing the original 3 × 40-second network envelope.
  const coverage = await openBatch("coverage", state.coverage, now, sync, Math.floor(120_000 - (performance.now() - started)));
  const openBatches = [urgent, coverage].map(({ next: _next, ...batch }) => batch);
  const oldHealth = object(configuration.pncpScheduledHealth);
  const at = new Date().toISOString();
  const updatedConfiguration = {
    ...configuration, nextPublicationPage: 1,
    publicationModalityIndex: retryPublication ? modalityIndex : (modalityIndex + 1) % modalities.length,
    pncpPublicationRetry: retryPublication ? { modality: publicationModality, ...window } : null,
    pncpOpenBatches: { urgent: urgent.next, coverage: coverage.next },
    pncpScheduledHealth: {
      publication: health(publication, oldHealth.publication, at),
      urgent: health(urgent, oldHealth.urgent, at),
      coverage: health(coverage, oldHealth.coverage, at),
    },
  };
  const successful = [urgent, coverage, publication].flatMap(value => value.status === "completed" ? [value.result] : []);
  return { open: urgent.status === "completed" ? urgent : coverage, openBatches,
    publication: { ...publication, modality: publicationModality, window, scheduledRetry: hasSavedWindow }, updatedConfiguration, successful };
}

type RetryLane = "urgent" | "publication" | "coverage";
type RetryBatch = { lane: RetryLane; options: SyncInput; previousError: string };
type ScheduledResult = Awaited<ReturnType<typeof collectScheduledPncp>>;

export const isTransientPncpError = (error: string) => /\b(?:network|timeout|http_429|http_5\d{2})\b/i.test(error);

export function buildPncpRetryPlan(round: ScheduledResult) {
  const { publication, openBatches, updatedConfiguration } = round;
  const batches: RetryBatch[] = [];
  const errors: Partial<Record<RetryLane, string>> = {};
  for (const lane of ["urgent", "publication", "coverage"] as const) {
    const batch = lane === "publication" ? publication : openBatches.find(x => x.lane === lane)!;
    if (batch.status !== "failed") continue;
    errors[lane] = batch.error;
    if (!isTransientPncpError(batch.error)) continue;
    if (lane === "publication") {
      batches.push({ lane, previousError: batch.error, options: {
        mode: "publication", daysBack: 2, modalityCodes: [publication.modality],
        startPage: 1, maxPages: 1, pageSize: 50, timeoutMs: 40_000, maxRetries: 0,
        supplementalOpenProposals: false, scheduledPublicationWindow: publication.window,
      } });
    } else {
      const cursor = updatedConfiguration.pncpOpenBatches[lane].cursors[batch.modality];
      batches.push({ lane, previousError: batch.error, options: {
        mode: "open", openLane: lane, openModalityCode: batch.modality, openDeadline: cursor.deadline,
        startPage: cursor.page, pageSize: cursor.pageSize ?? 50, maxPages: 1,
        timeoutMs: lane === "coverage" ? 43_000 : 40_000, maxRetries: 0,
      } });
    }
  }
  return { batches, errors };
}

export type PncpRetryPlan = ReturnType<typeof buildPncpRetryPlan>;

export async function runPncpRetryPlan(plan: PncpRetryPlan, configuration: Record<string, unknown>, sync: Sync,
  remainingMs = () => 150_000) {
  const errors = { ...plan.errors };
  const runs = [];
  const next = structuredClone(configuration);
  const nextHealth = object(next.pncpScheduledHealth);
  for (const { lane, options } of plan.batches) {
    if (remainingMs() < (options.timeoutMs ?? 40_000) + 8_000) break;
    const run = await attempt(() => sync("pncp", { ...options, automatedPncpRetry: true }));
    runs.push({ lane, ...run });
    if (run.status === "failed") {
      errors[lane] = run.error;
      continue;
    }
    delete errors[lane];
    nextHealth[lane] = health(run, nextHealth[lane], new Date().toISOString());
    if (lane === "publication") {
      if (options.modalityCodes?.[0] === object(next.pncpPublicationRetry).modality) {
        next.publicationModalityIndex = (boundedIndex(next.publicationModalityIndex, modalities.length) + 1) % modalities.length;
        next.pncpPublicationRetry = null;
      }
    } else {
      const laneState = object(object(next.pncpOpenBatches)[lane]);
      const cursors = object(laneState.cursors);
      const code = options.openModalityCode!;
      const current = object(cursors[code]);
      if (current.page !== options.startPage || current.deadline !== options.openDeadline) continue;
      if (run.result.reportedTotalPages !== null && options.startPage! < run.result.reportedTotalPages) {
        cursors[code] = { ...current, page: options.startPage! + 1 };
      } else {
        delete cursors[code];
      }
      const order = openModalities[lane];
      const index = boundedIndex(laneState.index, order.length);
      if (laneState.retry === true && order[index] === code) {
        laneState.index = (index + 1) % order.length;
        laneState.retry = false;
      }
    }
  }
  next.pncpScheduledHealth = nextHealth;
  return { errors, runs, configuration: next };
}
