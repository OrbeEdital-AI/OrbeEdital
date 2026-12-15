import { describe, expect, it } from "vitest";
import { subscriptionPeriod } from "./subscriptionPeriod";

describe("vigência da assinatura no horário de Brasília", () => {
  const end = "2027-01-02T02:30:00Z"; // 01/01 às 23h30 em Brasília
  it.each([
    ["2026-12-25T03:00:00Z", 7],
    ["2026-12-27T03:00:00Z", 5],
    ["2026-12-29T03:00:00Z", 3],
    ["2026-12-31T03:00:00Z", 1],
    ["2026-12-25T02:59:59Z", null],
    ["2026-12-26T03:00:00Z", null],
    ["2026-12-28T03:00:00Z", null],
    ["2026-12-30T03:00:00Z", null],
    ["2027-01-01T03:00:00Z", 0],
    ["2027-01-02T02:29:59Z", 0],
    ["2027-01-02T02:30:00Z", null],
    ["2027-01-02T02:30:01Z", null],
    ["2027-01-02T03:00:00Z", null],
  ])("retorna o aviso correto para %s", (now, reminderDays) => {
    expect(subscriptionPeriod(end, new Date(now))).toEqual({ dateLabel: "01/01/2027", reminderDays });
  });
  it("não inventa data de vigência", () => {
    expect(subscriptionPeriod(null)).toBeNull();
    expect(subscriptionPeriod("inválida")).toBeNull();
  });
});
