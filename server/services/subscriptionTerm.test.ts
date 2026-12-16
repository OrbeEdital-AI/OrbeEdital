import { describe, expect, it } from "vitest";
import { cardTermFromApprovedPayment } from "./subscriptionTerm";

describe("Mercado Pago paid term", () => {
  it("uses the confirmed charge, not the original subscription date", () => {
    const first = cardTermFromApprovedPayment("2026-11-15T14:13:00Z", "monthly")!;
    const renewal = cardTermFromApprovedPayment("2026-12-15T14:13:00Z", "monthly")!;
    expect(first.end.toISOString()).toBe("2026-12-15T14:13:00.000Z");
    expect(renewal.end.toISOString()).toBe("2027-01-15T14:13:00.000Z");
    expect(cardTermFromApprovedPayment("2026-12-15T14:13:00Z", "monthly")).toEqual(renewal);
  });
  it("clamps dates at the end of the target month", () => {
    expect(cardTermFromApprovedPayment("2027-01-31T10:00:00-03:00", "monthly")?.end.toISOString())
      .toBe("2027-02-28T13:00:00.000Z");
    expect(cardTermFromApprovedPayment("2028-02-29T13:00:00Z", "annual")?.end.toISOString())
      .toBe("2029-02-28T13:00:00.000Z");
  });
  it("does not invent an approval instant", () => {
    for (const bad of [undefined, "", "2026-12-15", "not-a-dateZ"]) {
      expect(cardTermFromApprovedPayment(bad, "monthly")).toBeNull();
    }
  });
});
