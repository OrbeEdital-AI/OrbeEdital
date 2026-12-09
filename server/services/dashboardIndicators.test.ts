import { describe, expect, it } from "vitest";
import { dashboardIndicatorWindows } from "./opportunities";

describe("dashboard indicator windows", () => {
  it("uses continuous, non-overlapping Brasília deadline ranges across UTC midnight", () => {
    const { filters } = dashboardIndicatorWindows(new Date("2026-12-09T02:59:00Z"));
    expect(filters.today).toEqual({ deadlineFrom:"2026-12-09T02:59:00.000Z",deadlineTo:"2026-12-09T03:00:00.000Z" });
    expect(filters.days1to3).toEqual({ deadlineFrom:filters.today.deadlineTo, deadlineTo:"2026-12-12T03:00:00.000Z" });
    expect(filters.days4to7).toEqual({ deadlineFrom:filters.days1to3.deadlineTo, deadlineTo:"2026-12-16T03:00:00.000Z" });
    expect(filters.favoriteUrgent.deadlineTo).toBe(filters.days4to7.deadlineTo);
    expect(filters.new24h.createdFrom).toBe("2026-12-08T02:59:00.000Z");
  });
});
