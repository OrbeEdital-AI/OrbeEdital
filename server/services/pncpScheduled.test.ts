import { describe, expect, it, vi } from "vitest";
import { buildPncpRetryPlan, collectScheduledPncp, runPncpRetryPlan } from "./pncpScheduled";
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

describe("scheduled PNCP transient recovery", () => {
  it("keeps the same publication modality and date window for one following round", async () => {
    const sync = vi.fn<typeof syncConnector>().mockResolvedValue(record(1, 1))
      .mockRejectedValueOnce(new Error("Falha ao consultar a fonte oficial (network)."));
    const first = await collectScheduledPncp({ publicationModalityIndex: 2 }, sync, now);
    expect(first.updatedConfiguration.pncpPublicationRetry).toEqual({ modality: 9, from: "20261205", to: "20261207" });
    expect(first.updatedConfiguration.publicationModalityIndex).toBe(2);
    expect(first.successful).toHaveLength(2);
    sync.mockClear().mockRejectedValueOnce(new Error("Falha ao consultar a fonte oficial (network)."));
    const next = await collectScheduledPncp(first.updatedConfiguration, sync, new Date("2026-12-08T00:00:00Z"));
    expect(sync.mock.calls[0][1]).toMatchObject({ modalityCodes: [9], retryFastNetwork: true, maxRetries: 0, scheduledPublicationWindow: { from: "20261205", to: "20261207" }});
    expect(next.updatedConfiguration.publicationModalityIndex).toBe(3);
    expect(next.updatedConfiguration.pncpPublicationRetry).toBeNull();
  });

  it("retries the same coverage page first, then halves width without skipping records", async () => {
    const sync = vi.fn<typeof syncConnector>().mockResolvedValue(record(1, 1))
      .mockRejectedValueOnce(new Error("HTTP unavailable")); // publication on first round
    sync.mockImplementation(async (_source, input) => {
      if (input?.openLane === "coverage") throw new Error("Falha ao consultar a fonte oficial (timeout).");
      return record(1, 1);
    });
    const config = { pncpOpenBatches: { coverage: { index: 0, cursors: { 8: { page: 4, deadline: "20270307" } } } } };
    const first = await collectScheduledPncp(config, sync, now);
    expect(first.updatedConfiguration.pncpOpenBatches.coverage.cursors[8]).toEqual({page:4,deadline:"20270307"});
    const second = await collectScheduledPncp(first.updatedConfiguration, sync, now);
    expect(sync.mock.calls.at(-1)?.[1]).toMatchObject({ startPage:4, pageSize:50, timeoutMs:54_000 });
    expect(second.updatedConfiguration.pncpOpenBatches.coverage.cursors[8]).toEqual({page:7,deadline:"20270307",pageSize:25});
    const resume = { ...second.updatedConfiguration, pncpOpenBatches: { ...second.updatedConfiguration.pncpOpenBatches, coverage: { ...second.updatedConfiguration.pncpOpenBatches.coverage, index: 0 } } };
    sync.mockResolvedValue(record(7, 20));
    const third = await collectScheduledPncp(resume,sync,now);
    expect(sync.mock.calls.at(-1)?.[1]).toMatchObject({ startPage:7, pageSize:25, openDeadline:"20270307" });
    expect(third.updatedConfiguration.pncpOpenBatches.coverage.cursors[8]).toEqual({page:8,deadline:"20270307",pageSize:25});
  });

  it("does not let a coverage retry increase the existing network budget", async () => {
    const clock = vi.spyOn(performance, "now").mockReturnValueOnce(0).mockReturnValueOnce(78_000);
    try {
      const sync = vi.fn<typeof syncConnector>().mockResolvedValue(record(1,1));
      await collectScheduledPncp({pncpOpenBatches:{coverage:{retry:true}}},sync,now);
      expect(sync.mock.calls.at(-1)?.[1]).toMatchObject({timeoutMs:42_000});
    } finally { clock.mockRestore(); }
  });
});

describe("independent PNCP fallback", () => {
  it("only retries transient failures; preserves the exact window and record offset", async () => {
    const sync = vi.fn<typeof syncConnector>().mockResolvedValue(record(1, 1))
      .mockRejectedValueOnce(new Error("network"))
      .mockRejectedValueOnce(new Error("http_403"))
      .mockRejectedValueOnce(new Error("timeout"));
    const round = await collectScheduledPncp({pncpOpenBatches:{coverage:{retry:true,cursors:{8:{page:4,deadline:"20270307"}}}}},sync,now);
    const plan = buildPncpRetryPlan(round);
    expect(plan.batches.map(x => x.lane)).toEqual(["publication","coverage"]);
    expect(plan.batches[0].options).toMatchObject({ scheduledPublicationWindow:{from:"20261205",to:"20261207"} });
    expect(plan.batches[1].options).toMatchObject({startPage:7,pageSize:25,openDeadline:"20270307"});
    sync.mockClear().mockResolvedValue(record(7,10));
    const recovered = await runPncpRetryPlan(plan, round.updatedConfiguration, sync);
    expect(sync).toHaveBeenCalledTimes(2);
    expect(sync.mock.calls.every(([source,input]) => source === "pncp" && input?.automatedPncpRetry)).toBe(true);
    expect(recovered.errors).toEqual({urgent:"http_403"});
    expect(recovered.configuration).toMatchObject({
      pncpPublicationRetry:null, publicationModalityIndex:1, pncpOpenBatches:{coverage:{cursors:{8:{page:8,pageSize:25}}}},
    });
  });

  it("leaves the original continuation intact when the retry fails or lacks time", async () => {
    const sync = vi.fn<typeof syncConnector>().mockRejectedValue(new Error("timeout"));
    const round = await collectScheduledPncp({},sync,now);
    const plan = buildPncpRetryPlan(round);
    const budget = vi.fn().mockReturnValueOnce(100_000).mockReturnValueOnce(20_000);
    sync.mockClear();
    const result = await runPncpRetryPlan(plan, round.updatedConfiguration, sync, budget);
    expect(sync).toHaveBeenCalledTimes(1);
    expect(sync.mock.calls[0][1]?.openLane).toBe("urgent");
    expect(result.errors).toEqual({urgent:"timeout",publication:"timeout",coverage:"timeout"});
    expect(result.configuration).toEqual(round.updatedConfiguration);
  });

  it("does not schedule a recovery for a successful round, including empty results", async () => {
    const sync = vi.fn<typeof syncConnector>().mockResolvedValue(record(1,0,0));
    const round = await collectScheduledPncp({},sync,now);
    expect(buildPncpRetryPlan(round)).toEqual({batches:[],errors:{}});
  });
});
