import { expect, it } from "vitest";
import { isApprovedRelatedEmailRequest } from "./radarEmailApprovedTest";
it("rejects an unauthenticated request, a wrong credential, preview, GET and expired approval", () => {
  const now = new Date("2026-12-11T13:17:00Z");
  const wrong = "Bearer " + "a".repeat(64);
  expect(isApprovedRelatedEmailRequest("POST", undefined, now, true)).toBe(false);
  expect(isApprovedRelatedEmailRequest("POST", wrong, now, true)).toBe(false);
  expect(isApprovedRelatedEmailRequest("GET", wrong, now, true)).toBe(false);
  expect(isApprovedRelatedEmailRequest("POST", wrong, now, false)).toBe(false);
  expect(isApprovedRelatedEmailRequest("POST", wrong, new Date("2026-12-11T14:15:00Z"), true)).toBe(false);
});
