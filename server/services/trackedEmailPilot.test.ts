import { describe, it, expect, vi } from "vitest";
import { officialTrackedEmailFields, trackedEmailConfig, trackedEmailMessage, runTrackedEmailPilot } from "./trackedEmailPilot";
import { parseTrackedSnapshot, trackedPncpChange } from "./trackedPncp";

const control = "34841267000123-1-000194/2026";
const now = new Date("2026-12-12T16:00:00Z");
const legacy = { status: "published", proposalDeadline: new Date("2026-12-14T08:30:00Z"),
  rawData: { raw: { dataEncerramentoProposta: "2026-12-14T08:30:00" } } };
function fields(status: string, deadline: string, opening = "2026-12-10T08:30:00", previous = legacy) {
  const snapshot = parseTrackedSnapshot({ numeroControlePNCP: control, situacaoCompraNome: status,
    dataAberturaProposta: opening, dataEncerramentoProposta: deadline }, control);
  const { change, fresh } = trackedPncpChange(previous, snapshot, null);
  return change && fresh ? officialTrackedEmailFields(change, fresh, now) : [];
}
const env = { ORBE_RADAR_EMAIL_PILOT_USER_ID: "12345678-1234-1234-1234-123456789abc", ORBE_TRACKED_EMAIL_PILOT_MODE: "send" };

describe("tracked editais email pilot", () => {
  it("is off in preview and off without a separate switch; accepts only the configured pilot identity", () => {
    expect(trackedEmailConfig({ ...env, VERCEL_ENV: "preview" })).toBeNull();
    expect(trackedEmailConfig({ ...env, VERCEL_ENV: "production", ORBE_TRACKED_EMAIL_PILOT_MODE: "" })).toBeNull();
    expect(trackedEmailConfig({ ...env, VERCEL_ENV: "production", ORBE_RADAR_EMAIL_PILOT_USER_ID: "demo" })).toBeNull();
    expect(trackedEmailConfig({ ...env, VERCEL_ENV: "production", ORBE_TRACKED_EMAIL_PILOT_MODE: "dry-run" })?.mode).toBe("dry-run");
  });
  it("never invokes the transport without production configuration", async () => {
    const send = vi.fn();
    expect(await runTrackedEmailPilot(now, send)).toMatchObject({ status: "disabled" });
    expect(send).not.toHaveBeenCalled();
  });
  it("shows real deadline changes in Brasília, not timezone repairs or first known dates", () => {
    expect(fields("Divulgada", "2026-12-14T08:30:00")).toEqual([]);
    expect(fields("Divulgada", "2026-12-17T08:30:00", undefined, { ...legacy, proposalDeadline: null! })).toEqual([]);
    expect(fields("Divulgada", "2026-12-17T08:30:00")).toEqual([
      { label: "Prazo para propostas", before: "14/12/2026, 08:30 (Brasília)", after: "17/12/2026, 08:30 (Brasília)" },
    ]);
  });
  it("confirms suspension without a date and suppresses missing evidence", () => {
    expect(fields("Suspensa", "")).toEqual([{ label: "Situação", before: "Publicada", after: "Suspensa" }]);
    expect(fields("Indefinida", "")).toEqual([]);
  });
  it("only labels reopening with a verified active proposal window and a prior blocked state", () => {
    const blocked = { ...legacy, status: "suspended" };
    expect(fields("Divulgada", "2026-12-14T08:30:00", "2026-12-10T08:30:00", blocked)[0])
      .toMatchObject({ before: "Suspensa", after: "Reaberta para propostas" });
    expect(fields("Divulgada", "2026-12-14T08:30:00", "2026-12-13T08:30:00", blocked)).toEqual([]);
    expect(fields("Divulgada", "2026-12-14T08:30:00", "", blocked)).toEqual([]);
  });
  it("escapes HTML, renders both formats with the official link and rejects foreign controls", () => {
    const alert = { id: "one", control, title: "<Edital>", agency: "Órgão", fields: fields("Suspensa", "") };
    const message = trackedEmailMessage([alert]);
    expect(message.html).toContain("&lt;Edital&gt;");
    expect(message.html).not.toContain("<Edital>");
    expect(message.html).toContain('href="https://pncp.gov.br/app/editais/34841267000123/2026/194"');
    expect(message.text).toContain("Antes: Publicada\nAgora: Suspensa");
    expect(trackedEmailMessage([alert]).idempotencyKey).toBe(message.idempotencyKey);
    expect(() => trackedEmailMessage([{ ...alert, control: "https://example.org" }])).toThrow();
  });
});
