import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
vi.mock("./ingestion", () => ({ syncConnector: vi.fn() }));
vi.mock("../db", () => ({ getDb: vi.fn() }));
import { verifyPncpRetryCallback } from "./pncpRetryDispatch";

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
