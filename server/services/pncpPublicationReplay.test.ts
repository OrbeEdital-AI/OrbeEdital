import { describe, expect, it } from "vitest";
import { advanceReplay, replayMayRunAt, replayPageInput, retryReplay } from "./pncpPublicationReplay";

const now = Date.parse("2026-12-10T14:10:00Z");
const job = { seedRun: "22222222-2222-4222-8222-222222222222", page: 2, total: 109, pageSize: 50 as const,
  attempts: 0, status: "queued" as const, availableAt: now, fetched: 0, inserted: 0, updated: 0 };
const reply = { pagesFetched: 1, lastPage: 2, reportedTotalPages: 109, fetched: 50, inserted: 7, updated: 40 };
describe("retomada limitada às publicações de dispensa das 09h", () => {
  it("começa na página 2 da janela original, sem consulta complementar", () => {
    expect(replayPageInput(2, 50)).toMatchObject({ startPage: 2, pageSize: 50, modalityCodes: [8],
      maxPages: 1, scheduledPublicationWindow: { from: "20261208", to: "20261210" },
      supplementalOpenProposals: false, isolatedPublicationReplay: true });
  });
  it("só avança página confirmada e acumula a importação", () => {
    expect(advanceReplay(job, reply, now)).toMatchObject({ page: 3, status: "queued", inserted: 7, fetched: 50, updated: 40 });
    for (const invalid of [{ ...reply, fetched: 0 }, { ...reply, lastPage: 3 }, { ...reply, reportedTotalPages: null }, { ...reply, pagesFetched: 0 }]) {
      expect(advanceReplay(job, invalid, now)).toBeNull();
    }
  });
  it("mantém o ponto após timeout e recalcula o mesmo deslocamento com páginas menores", () => {
    const first = retryReplay(job, "timeout", now);
    expect(first).toMatchObject({ page: 2, availableAt: now + 300_000, status: "retry" });
    expect(retryReplay(first, "timeout", now)).toMatchObject({ page: 3, total: 218, pageSize: 25, status: "retry" });
    expect(retryReplay({ ...job, attempts: 19 }, "timeout", now)).toMatchObject({ status: "stopped", reason: "too_many_attempts" });
  });
  it("encerra só ao atingir a última página e evita o período da coleta principal", () => {
    expect(advanceReplay({ ...job, page: 109 }, { ...reply, lastPage: 109 }, now)).toMatchObject({ status: "complete" });
    expect(replayMayRunAt(new Date("2026-12-10T18:02:00Z"))).toBe(false);
    expect(replayMayRunAt(new Date("2026-12-10T17:58:00Z"))).toBe(false);
    expect(replayMayRunAt(new Date("2026-12-10T18:10:00Z"))).toBe(true);
  });
});
