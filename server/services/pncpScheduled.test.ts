import { describe, expect, it, vi } from "vitest";
import { collectScheduledPncp } from "./pncpScheduled";
import type { syncConnector } from "./ingestion";

const record = (lastPage: number, reportedTotalPages: number) => ({
  fetched: 23, inserted: 4, updated: 2, lastPage, reportedTotalPages,
}) as Awaited<ReturnType<typeof syncConnector>>;

describe("scheduled PNCP", () => {
  it("imports publications even if open proposals timeout, and keeps the open cursor", async () => {
    const sync = vi.fn<typeof syncConnector>()
      .mockResolvedValueOnce(record(1, 20)).mockRejectedValueOnce(new Error("timeout"));
    const run = await collectScheduledPncp({ nextPncpPage: 487 }, sync);
    expect(run.publication.status).toBe("completed");
    expect(run.open.status).toBe("failed");
    expect(run.successful.map(value => value.inserted)).toEqual([4]);
    expect(run.updatedConfiguration.nextPncpPage).toBe(487);
    expect(sync.mock.calls[0][1]).toMatchObject({ daysBack: 2, timeoutMs: 40_000, supplementalOpenProposals: false });
  });

  it("continues open proposals and rotates publications if the publication request fails", async () => {
    const sync = vi.fn<typeof syncConnector>()
      .mockRejectedValueOnce(new Error("timeout")).mockResolvedValueOnce(record(490, 900));
    const run = await collectScheduledPncp({ nextPncpPage: 487, publicationModalityIndex: 1 }, sync);
    expect(run.publication.status).toBe("failed");
    expect(run.open.status).toBe("completed");
    expect(run.updatedConfiguration).toMatchObject({ nextPncpPage: 491, publicationModalityIndex: 2 });
    expect(sync.mock.calls[1][1]).toMatchObject({ mode: "open", startPage: 487, maxRetries: 0 });
  });

  it("does not report success if both requests failed", async () => {
    const sync = vi.fn<typeof syncConnector>().mockRejectedValue(new Error("network"));
    const run = await collectScheduledPncp({}, sync);
    expect(run.successful).toEqual([]);
    expect(run.open.status).toBe("failed");
    expect(run.publication.status).toBe("failed");
  });
});
