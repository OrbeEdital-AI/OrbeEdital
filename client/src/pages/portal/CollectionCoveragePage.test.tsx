import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { summarizeCoverageCursors, summarizeCoverageRun, summarizePncpRecovery, type CollectionCoverage } from "../../../../server/services/collectionCoverage";
import { CollectionCoverageView, collectionPollInterval } from "./CollectionCoveragePage";

const now = new Date("2026-12-10T12:15:00Z");
const base = { mode: "open", openLane: "urgent", openModalityCode: 6, openDeadline: "20261214",
  effectiveStartPage: 1, lastPage: 1, pagesFetched: 1, reportedTotalPages: 167, pageSize: 50, skipped: 2 };
const summary = summarizeCoverageRun(base, "completed", 0, null);
const sample: CollectionCoverage = {
  checkedAt: now, publicationReplay: null, pncpRecovery: null,
  sources: [{ code: "pncp", enabled: true, lastRunAt: now, scheduled: { at: now, action: "source.schedule.completed" } }],
  cursors: summarizeCoverageCursors({ urgent: { cursors: { "6": { page: 2, deadline: "20261214" } } } }, "20261210"),
  runs: [{ ...summary, id: "fixture", source: "pncp", status: "completed", startedAt: now, finishedAt: now, fetched: 50, updated: 13, inserted: 35, errorCount: 0 }],
};
describe("Coleta: etapas e avanço comprovado", () => {
  it("atualiza mais rápido durante a execução e mantém dados visíveis se a conexão cair", () => {
    const at = now.getTime();
    expect(collectionPollInterval(sample, false, at)).toBe(15_000);
    const busy = { ...sample, runs: [{ ...sample.runs[0], status: "running" }] };
    expect(collectionPollInterval(busy, false, at)).toBe(5_000);
    expect(collectionPollInterval(busy, true, at)).toBe(15_000);
    expect(collectionPollInterval(busy, false, at + 16 * 60_000)).toBe(15_000);
    const html = renderToStaticMarkup(<CollectionCoverageView data={sample} disconnected onRefresh={() => {}}/>);
    expect(html).toContain("Dados da última leitura");
    expect(html).toContain("Última página lida: 1 de 167.");
  });

  it("não confunde 1 de 167 páginas com cobertura completa", () => {
    expect(summary.coverage).toBe("partial");
    const html = renderToStaticMarkup(<CollectionCoverageView data={sample} onRefresh={() => {}}/>);
    expect(html).toContain("Cobertura incompleta nesta consulta");
    expect(html).toContain("Última página lida: 1 de 167.");
    expect(html).toContain("Próxima página: 2");
    expect(html).toContain("Pregão eletrônico");
    expect(html).toContain("Novos no catálogo");
    expect(html).toContain("Histórico das execuções");
  });
  it("diferencia as frequências e dá destaque aos novos registros da retomada", () => {
    const withReplay: CollectionCoverage = { ...sample,
      publicationReplay: { status: "queued", processing: false, page: 14, total: 113, pageSize: 50, attempts: 0,
        availableAt: 0, fetched: 600, inserted: 600, updated: 0, updatedAt: now, from: "20261208", to: "20261210" } };
    const html = renderToStaticMarkup(<CollectionCoverageView data={withReplay} onRefresh={() => {}}/>);
    expect(html.indexOf("Retomada extra do PNCP")).toBeLessThan(html.indexOf("Coleta regular · de 6 em 6 horas"));
    expect(html).toContain("A cada 5 min, até 2 páginas.");
    expect(html).toContain("14 de 113");
    expect(html).toMatch(/Novos no catálogo<.*?>600/);
    expect(html).toContain("Só a retomada extra");
    expect(html).not.toContain('<details open=""');
  });
  it("não chama última página de cobertura integral", () => {
    const result = summarizeCoverageRun({ ...base, effectiveStartPage: 167, lastPage: 167 }, "completed", 0, null);
    expect(result.coverage).toBe("last-page");
    expect(result.pagesFetched).toBe(1);
  });
  it("distingue ausência de total, timeout e múltiplas modalidades", () => {
    expect(summarizeCoverageRun({ ...base, reportedTotalPages: null }, "completed", 0, null).coverage).toBe("unknown");
    const failed = summarizeCoverageRun({ ...base, automatedPncpRetry: true }, "failed", 1, "timeout");
    expect(failed).toMatchObject({ errorCode: "timeout", automaticRetry: true, coverage: "unknown" });
    expect(summarizeCoverageRun({ ...base, mode: "publication", modalityCodes: [3, 5] }, "completed", 0, null).totalPages).toBeNull();
    expect(summarizeCoverageRun(base, "failed", 1, "erro com detalhes privados").errorCode).toBe("other");
  });
  it("não chama janela vencida de próxima coleta e só retorna campos próprios", () => {
    expect(summarizeCoverageCursors({ coverage: { cursors: {
      "6": { page: 3, deadline: "20261209", pageSize: 25, notExported: true },
      fake: { page: 4, deadline: "20261211" },
      "7": { page: -2, deadline: "20261211" },
    } } }, "20261210")).toEqual([{ lane: "coverage", modality: 6, page: 3, deadline: "20261209", expired: true, recordsPerPage: 25 }]);
  });
});

it("mostra a retomada de falhas separada da retomada pontual, sem expor a credencial", () => {
  const at = now.getTime();
  const raw = { status: "running", queuedAt: at, leaseUntil: at + 180_000, expiresAt: at + 500_000, remaining: 1, attempts: 1, token: "never-exported" };
  const recovery = summarizePncpRecovery(raw, at);
  expect(recovery).toEqual({ status: "running", queuedAt: at, remaining: 1, attempts: 1, nextAttemptAt: null });
  expect(summarizePncpRecovery(raw, at + 190_000)?.status).toBe("waiting");
  expect(summarizePncpRecovery(raw, at + 501_000)?.status).toBe("unresolved");
  const inProgress = { ...sample, pncpRecovery: recovery };
  const html = renderToStaticMarkup(<CollectionCoverageView data={inProgress} onRefresh={() => {}}/>);
  expect(html).toContain("Retomada automática de falhas do PNCP");
  expect(html).toContain("Nova tentativa em andamento");
  expect(html).not.toContain("never-exported");
  expect(collectionPollInterval(inProgress, false, at)).toBe(5_000);
});
