import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
vi.mock("./ingestion", () => ({ syncConnector: vi.fn() }));
vi.mock("../db", () => ({ getDb: vi.fn() }));
import { deliverPncpRetry, verifyPncpRetryCallback } from "./pncpRetryDispatch";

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
