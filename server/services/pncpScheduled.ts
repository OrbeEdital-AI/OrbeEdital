import type { syncConnector as syncConnectorType } from "./ingestion";

type Sync = typeof syncConnectorType;
type SyncResult = Awaited<ReturnType<Sync>>;
type Attempt = { status: "completed"; result: SyncResult }
  | { status: "failed"; error: string };

const modalities = [6, 8, 9, 4, 5, 7, 12, 13];
const positiveInteger = (value: unknown, fallback: number) =>
  typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : fallback;
const nextPage = (result: SyncResult) =>
  result.reportedTotalPages !== null && result.lastPage < result.reportedTotalPages
    ? result.lastPage + 1 : 1;

async function attempt(call: () => Promise<SyncResult>): Promise<Attempt> {
  try {
    return { status: "completed", result: await call() };
  } catch (error) {
    return { status: "failed", error: error instanceof Error ? error.message.slice(0, 200) : "Erro desconhecido" };
  }
}

/** Publication and open proposals are separate PNCP requests. Let either ingest if the other is unavailable. */
export async function collectScheduledPncp(configuration: Record<string, unknown>, sync: Sync) {
  // Revisit only the head of the recent-publication list; it is a bounded
  // complement, not a replacement for the paginated open-proposal sweep.
  const rawIndex = configuration.publicationModalityIndex;
  const modalityIndex = typeof rawIndex === "number" && Number.isSafeInteger(rawIndex) && rawIndex >= 0
    ? rawIndex % modalities.length : 0;
  const publicationModality = modalities[modalityIndex];
  const openPage = positiveInteger(configuration.nextPncpPage, 1);
  const publication = await attempt(() => sync("pncp", {
    mode: "publication", daysBack: 2, modalityCodes: [publicationModality],
    startPage: 1, maxPages: 1, pageSize: 50, timeoutMs: 40_000,
    maxRetries: 0, supplementalOpenProposals: false,
  }));
  const open = await attempt(() => sync("pncp", {
    mode: "open", startPage: openPage, maxPages: 4, pageSize: 50,
    timeoutMs: 24_000, maxRetries: 0,
  }));
  // Rotate recent publications every round so a slow modality cannot starve others.
  // Keep the deep open-proposal cursor on failure; it is independent of the publication sweep.
  const updatedConfiguration = {
    ...configuration,
    nextPncpPage: open.status === "completed" ? nextPage(open.result) : openPage,
    nextPublicationPage: 1,
    publicationModalityIndex: (modalityIndex + 1) % modalities.length,
  };
  const successful = [open, publication].flatMap(value => value.status === "completed" ? [value.result] : []);
  return {
    open, publication: { ...publication, modality: publicationModality }, updatedConfiguration,
    successful,
  };
}
