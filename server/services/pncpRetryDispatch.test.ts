import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
vi.mock("./ingestion", () => ({ syncConnector: vi.fn() }));
vi.mock("../db", () => ({ getDb: vi.fn() }));
import { deliverPncpRetry, verifyPncpRetryCallback, nextPncpRecovery, recoveryWindow } from "./pncpRetryDispatch";

import { runPncpRetryPlan, type PncpRetryPlan } from "./pncpScheduled";
import type { syncConnector } from "./ingestion";
describe("PNCP retry callback authentication", () => {
  it("rejects requests without the round's scoped signature", () => {
    const key = "test-key";
    const token = "4aa9bd99-463c-4906-aed2-5d5a6652761a";
    const signature = createHmac("sha256", key).update(`orbeedital:pncp-fast-retry:v1:${token}`).digest("hex");
    expect(verifyPncpRetryCallback(token, signature, key)).toBe(true);
    expect(verifyPncpRetryCallback(token, "x", key)).toBe(false);
    expect(verifyPncpRetryCallback(token, signature, undefined)).toBe(false);
    expect(verifyPncpRetryCallback(token.replace("4", "5"), signature, key)).toBe(false);
    expect(verifyPncpRetryCallback(token, signature, "other key")).toBe(false);
  });
});

describe("PNCP retry dispatch", () => {
  it("sends a scoped POST and accepts only an explicit acknowledgement", async () => {
    const send = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({status:"retry_accepted"}))
      .mockResolvedValueOnce(Response.json({status:"retry_ignored"}))
      .mockResolvedValueOnce(Response.json({status:"synchronized"}));
    expect(await deliverPncpRetry("token","signature",send)).toBe(true);
    expect(await deliverPncpRetry("token","signature",send)).toBe(true);
    expect(await deliverPncpRetry("token","signature",send)).toBe(false);
    expect(send.mock.calls[0]).toMatchObject(["https://orbeedital.vercel.app/api/scheduled/sync?task=pncp-retry", {
      method:"POST",redirect:"error",headers:{"x-orbe-pncp-retry":"signature"},
      body:JSON.stringify({token:"token"}),
    }]);
  });
  it("returns failure for network errors and non-OK statuses so the alternate transport can run", async () => {
    const send = vi.fn<typeof fetch>().mockRejectedValueOnce(new TypeError("network"))
      .mockResolvedValueOnce(Response.json({}, {status:503}));
    expect(await deliverPncpRetry("token","signature",send)).toBe(false);
    expect(await deliverPncpRetry("token","signature",send)).toBe(false);
  });
});

describe("persistent PNCP recovery", () => {
  const now = Date.parse("2026-12-11T12:04:00Z");
  const plan: PncpRetryPlan = { errors: { urgent: "timeout", coverage: "timeout", publication: "http_403" }, batches: [
    { lane: "urgent", options: { mode: "open", openLane: "urgent", openModalityCode: 6, startPage: 2, maxPages: 1, pageSize: 50, openDeadline: "20261214" }, previousError: "timeout" },
    { lane: "coverage", options: { mode: "open", openLane: "coverage", openModalityCode: 8, startPage: 2, maxPages: 1, pageSize: 50, openDeadline: "20270307" }, previousError: "timeout" },
  ] };
  it("only requeues work that still failed and preserves the page, window, and other unsolved errors", () => {
    const errors = { coverage: "timeout", publication: "http_403" } as const;
    const later = nextPncpRecovery(plan, errors, 1, now, recoveryWindow(now));
    expect(later.plan.batches).toEqual([plan.batches[1]]);
    expect(later.plan.errors).toEqual(errors);
    expect(later.availableAt).toBe(now + 5 * 60_000);
    expect(later.shouldRetry).toBe(true);
    expect(nextPncpRecovery(later.plan, errors, 3, now, recoveryWindow(now)).availableAt).toBe(now + 20 * 60_000);
    expect(nextPncpRecovery(later.plan, { publication: "http_403", coverage: "invalid_input" }, 2, now, recoveryWindow(now)).shouldRetry).toBe(false);
  });
  it("stops after recovery or bounded failures and reserves time before the next main round", () => {
    const expiry = recoveryWindow(now);
    expect(expiry).toBe(Date.parse("2026-12-11T17:50:00Z"));
    expect(nextPncpRecovery(plan, {}, 1, now, expiry).shouldRetry).toBe(false);
    expect(nextPncpRecovery(plan, plan.errors, 5, now, expiry).shouldRetry).toBe(false);
    expect(nextPncpRecovery(plan, plan.errors, 2, expiry - 600_000, expiry).shouldRetry).toBe(false);
  });
  it("a persistent failure then recovery advances exactly one page and never repeats the successful lot", async () => {
    const sync = vi.fn<typeof syncConnector>().mockResolvedValue({ fetched: 10, lastPage: 2, reportedTotalPages: 5 } as Awaited<ReturnType<typeof syncConnector>>)
      .mockRejectedValueOnce(new Error("timeout"));
    const config = { pncpOpenBatches: { urgent: { index: 0, retry: true, cursors: { 6: { page: 2, deadline: "20261214" } } },
      coverage: { index: 0, retry: true, cursors: { 8: { page: 2, deadline: "20270307" } } } } };
    const first = await runPncpRetryPlan(plan, config, sync);
    expect(first.configuration).toMatchObject({ pncpOpenBatches: { urgent: { cursors: { 6: { page: 2 } } }, coverage: { cursors: { 8: { page: 3 } } } } });
    const next = nextPncpRecovery(plan, first.errors, 1, now, recoveryWindow(now));
    expect(next.plan.batches).toHaveLength(1);
    sync.mockClear();
    const second = await runPncpRetryPlan(next.plan, first.configuration, sync);
    expect(sync.mock.calls).toEqual([["pncp", { ...plan.batches[0].options, automatedPncpRetry: true }]]);
    expect(second.errors).toEqual({ publication: "http_403" });
    expect(second.configuration).toMatchObject({ pncpOpenBatches: { urgent: { cursors: { 6: { page: 3 } } }, coverage: { cursors: { 8: { page: 3 } } } } });
  });
});
