import type { syncConnector as syncConnectorType } from "./ingestion";

type Sync = typeof syncConnectorType;
type SyncResult = Awaited<ReturnType<Sync>>;
type Attempt = { status: "completed"; result: SyncResult }
  | { status: "failed"; error: string };
type Lane = "urgent" | "coverage";
type Cursor = { page: number; deadline: string };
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

async function openBatch(lane: Lane, raw: unknown, now: Date, sync: Sync) {
  const state = object(raw);
  const order = openModalities[lane];
  const index = boundedIndex(state.index, order.length);
  const modality = order[index];
  const cursors: LaneState["cursors"] = {};
  for (const code of order) {
    const saved = object(object(state.cursors)[code]);
    if (typeof saved.page === "number" && Number.isSafeInteger(saved.page) && saved.page >= 1 &&
        typeof saved.deadline === "string" && /^\d{8}$/.test(saved.deadline) && saved.deadline >= date(now)) {
      cursors[code] = { page: saved.page, deadline: saved.deadline };
    }
  }
  const cursor = cursors[modality] ?? { page: 1, deadline: date(now, days[lane]) };
  // Commit one page at a time. A timeout on a deep page cannot discard an earlier page.
  const run = await attempt(() => sync("pncp", {
    mode: "open", openLane: lane, openModalityCode: modality, openDeadline: cursor.deadline,
    startPage: cursor.page, maxPages: 1, pageSize: 50, timeoutMs: 40_000, maxRetries: 0,
  }));
  const retry = run.status === "failed" && state.retry !== true;
  if (run.status === "failed") {
    cursors[modality] = cursor;
  } else if (run.result.reportedTotalPages !== null && cursor.page < run.result.reportedTotalPages) {
    cursors[modality] = { ...cursor, page: cursor.page + 1 };
  } else {
    delete cursors[modality]; // Start the next sweep on page 1 with a fresh horizon.
  }
  // Retry once in the following scheduled round, then give other modalities a turn.
  const next: LaneState = { index: retry ? index : (index + 1) % order.length, retry, cursors };
  return { ...run, lane, modality, page: cursor.page, deadline: cursor.deadline, next };
}

const health = (run: Attempt, old: unknown, at: string): Health => {
  const previous = object(old);
  return run.status === "completed"
    ? { status: run.status, at, fetched: run.result.fetched }
    : { status: run.status, ...(typeof previous.at === "string" ? { at: previous.at } : {}) };
};

export async function collectScheduledPncp(configuration: Record<string, unknown>, sync: Sync, now = new Date()) {
  const modalityIndex = boundedIndex(configuration.publicationModalityIndex, modalities.length);
  const publicationModality = modalities[modalityIndex];
  const publication = await attempt(() => sync("pncp", {
    mode: "publication", daysBack: 2, modalityCodes: [publicationModality],
    startPage: 1, maxPages: 1, pageSize: 50, timeoutMs: 40_000,
    maxRetries: 0, supplementalOpenProposals: false,
  }));
  const state = object(configuration.pncpOpenBatches);
  // Keep ingestion serial: both batches can update the same opportunity and connector.
  const urgent = await openBatch("urgent", state.urgent, now, sync);
  const coverage = await openBatch("coverage", state.coverage, now, sync);
  const openBatches = [urgent, coverage].map(({ next: _next, ...batch }) => batch);
  const oldHealth = object(configuration.pncpScheduledHealth);
  const at = new Date().toISOString();
  const updatedConfiguration = {
    ...configuration, nextPublicationPage: 1, publicationModalityIndex: (modalityIndex + 1) % modalities.length,
    pncpOpenBatches: { urgent: urgent.next, coverage: coverage.next },
    pncpScheduledHealth: {
      publication: health(publication, oldHealth.publication, at),
      urgent: health(urgent, oldHealth.urgent, at),
      coverage: health(coverage, oldHealth.coverage, at),
    },
  };
  const successful = [urgent, coverage, publication].flatMap(value => value.status === "completed" ? [value.result] : []);
  return { open: urgent.status === "completed" ? urgent : coverage, openBatches,
    publication: { ...publication, modality: publicationModality }, updatedConfiguration, successful };
}
