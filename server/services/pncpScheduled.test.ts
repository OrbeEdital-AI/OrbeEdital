import { describe, expect, it, vi } from "vitest";
import { collectScheduledPncp } from "./pncpScheduled";
import type { syncConnector } from "./ingestion";

const record = (lastPage: number, reportedTotalPages: number, fetched = 23) => ({
  fetched, inserted: fetched ? 4 : 0, updated: fetched ? 2 : 0, lastPage, reportedTotalPages,
}) as Awaited<ReturnType<typeof syncConnector>>;
const now = new Date("2026-12-07T12:00:00Z");

describe("scheduled PNCP", () => {
  it("keeps publications independent and starts smaller national batches, ignoring the old cursor", async () => {
    const sync = vi.fn<typeof syncConnector>().mockResolvedValue(record(1, 10));
    const run = await collectScheduledPncp({ nextPncpPage: 487 }, sync, now);
    expect(sync.mock.calls[0][1]).toMatchObject({ daysBack: 2, supplementalOpenProposals: false });
    expect(sync.mock.calls[1][1]).toMatchObject({ mode: "open", openLane: "urgent", openDeadline: "20261214", openModalityCode: 6, startPage: 1, maxPages: 1 });
    expect(sync.mock.calls[2][1]).toMatchObject({ mode: "open", openLane: "coverage", openDeadline: "20270307", openModalityCode: 8, startPage: 1, maxPages: 1 });
    expect(run.successful).toHaveLength(3);
    expect(run.updatedConfiguration.pncpOpenBatches.urgent.cursors[6]).toEqual({ page: 2, deadline: "20261214" });
  });

  it("retries only the failed batch, retaining its page and deadline, without blocking successes", async () => {
    const sync = vi.fn<typeof syncConnector>().mockResolvedValue(record(1, 1)).mockRejectedValueOnce(new Error("publication timeout")).mockRejectedValueOnce(new Error("open timeout"));
    const configuration = { pncpOpenBatches: { urgent: { index: 0, cursors: { 6: { page: 3, deadline: "20261212" } } } }, pncpScheduledHealth: { urgent: { at: "2026-12-06T15:00:00Z" } } };
    const run = await collectScheduledPncp(configuration, sync, now);
    expect(run.openBatches.map(x => x.status)).toEqual(["failed", "completed"]);
    expect(run.successful).toHaveLength(1);
    expect(run.updatedConfiguration.pncpScheduledHealth.urgent).toEqual({ status: "failed", at: "2026-12-06T15:00:00Z" });
    sync.mockClear();
    await collectScheduledPncp(run.updatedConfiguration, sync, now);
    expect(sync.mock.calls[1][1]).toMatchObject({ openModalityCode: 6, startPage: 3, openDeadline: "20261212" });
    expect(sync.mock.calls[2][1]).toMatchObject({ openModalityCode: 6 });
  });

  it("preserves the failed page but rotates after a second failure to avoid starving modalities", async () => {
    const sync = vi.fn<typeof syncConnector>().mockRejectedValue(new Error("timeout"));
    const config = { pncpOpenBatches: { urgent: { index: 0, retry: true, cursors: { 6: { page: 3, deadline: "20261212" } } } } };
    const run = await collectScheduledPncp(config, sync, now);
    expect(run.successful).toHaveLength(0);
    expect(run.updatedConfiguration.pncpOpenBatches.urgent).toMatchObject({ index: 1, retry: false, cursors: { 6: { page: 3 } } });
  });

  it("treats zero as a completed batch and leaves no cursor after the final page", async () => {
    const sync = vi.fn<typeof syncConnector>().mockResolvedValue(record(1, 0, 0));
    const run = await collectScheduledPncp({}, sync, now);
    expect(run.updatedConfiguration.pncpOpenBatches.urgent.cursors).toEqual({});
    expect(run.updatedConfiguration.pncpScheduledHealth.urgent).toMatchObject({ status: "completed", fetched: 0 });
  });

  it("lets both queues visit every modality and never continues an expired horizon", async () => {
    const sync = vi.fn<typeof syncConnector>().mockResolvedValue(record(1, 1));
    let configuration: Record<string, unknown> = { pncpOpenBatches: { urgent: { cursors: { 6: { page: 99, deadline: "20261204" } } } } };
    for (let i = 0; i < 13; i++) configuration = (await collectScheduledPncp(configuration, sync, now)).updatedConfiguration;
    expect(sync.mock.calls[1][1]).toMatchObject({ startPage: 1, openDeadline: "20261214" });
    for (const lane of ["urgent", "coverage"]) {
      const codes = sync.mock.calls.map(([, x]) => x).filter(x => x?.openLane === lane).map(x => x!.openModalityCode);
      expect(new Set(codes).size).toBe(13);
    }
  });
});
