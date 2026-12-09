import { describe, expect, it, vi } from "vitest";
import { buildPncpHistoryUrl, fetchPncpHistory, mapPncpHistoryRecords } from "./pncpHistory";

const input = {
  agencyCnpj: "02.304.470/0001-74",
  year: 2026,
  controlNumber: "02304470000174-1-000167/2026",
  rawData: {},
};

describe("PNCP official procurement history", () => {
  it("builds the official history route from the procurement control number", () => {
    expect(buildPncpHistoryUrl(input)).toBe("https://pncp.gov.br/api/pncp/v1/orgaos/02304470000174/compras/2026/167/historico");
  });

  it("maps the official event, name, local timestamp and missing justification without inventing a value", () => {
    const events = mapPncpHistoryRecords([
      {
        tipoLogManutencaoNome: "Inclusão",
        categoriaLogManutencaoNome: "Contratação",
        logManutencaoDataInclusao: "2026-11-17T21:45:38",
        justificativa: null,
        documentoTitulo: null,
      },
      {
        tipoLogManutencaoNome: "Inclusão",
        categoriaLogManutencaoNome: "Documento de Contratação",
        logManutencaoDataInclusao: "2026-11-17T21:45:38",
        justificativa: null,
        documentoTitulo: "Edital_PE 90055_2026.pdf",
        documentoSequencial: 1,
      },
      {
        tipoLogManutencaoNome: "Retificação",
        categoriaLogManutencaoNome: "Item de Contratação",
        logManutencaoDataInclusao: "2026-11-17T21:46:39",
        justificativa: "Alteração do item devido a mudança de situação para Em Andamento",
        itemNumero: 1,
      },
    ]);

    expect(events.map(({ event, name, happenedAt, justification }) => ({ event, name, happenedAt, justification }))).toEqual([
      { event: "Inclusão - Contratação", name: "", happenedAt: "2026-11-17T21:45:38", justification: "Não informada" },
      { event: "Inclusão - Documento de Contratação", name: "Edital_PE 90055_2026.pdf", happenedAt: "2026-11-17T21:45:38", justification: "Não informada" },
      { event: "Retificação - Item de Contratação", name: "", happenedAt: "2026-11-17T21:46:39", justification: "Alteração do item devido a mudança de situação para Em Andamento" },
    ]);
  });

  const sample = {
    tipoLogManutencaoNome: "Inclusão", categoriaLogManutencaoNome: "Contratação",
    logManutencaoDataInclusao: "2026-11-17T21:45:38", justificativa: null,
  };

  it("prefers the exact canonical identity over divergent local metadata", () => {
    expect(buildPncpHistoryUrl({ ...input, agencyCnpj: "99999999000199", year: 2020 })).toBe(buildPncpHistoryUrl(input));
    expect(buildPncpHistoryUrl({ ...input, controlNumber: "02304470000174-2-000167/2026" })).toBeNull();
  });

  it("loads a short verified page directly without making the count request", async () => {
    const fakeFetch = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json([sample]));
    const result = await fetchPncpHistory(input, fakeFetch);
    expect(fakeFetch).toHaveBeenCalledTimes(1);
    expect(String(fakeFetch.mock.calls[0][0])).toContain("/historico?pagina=1&tamanhoPagina=100");
    expect(result).toMatchObject({ status: "available", events: [{ event: "Inclusão - Contratação", justification: "Não informada" }] });
  });

  it("continues after a full page without requesting a count", async () => {
    const fakeFetch = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json(Array.from({ length: 100 }, () => sample)))
      .mockResolvedValueOnce(Response.json([sample]));
    const result = await fetchPncpHistory(input, fakeFetch);
    expect(result.events).toHaveLength(101);
    expect(new Set(result.events.map(event => event.id)).size).toBe(101);
    expect(result.status).toBe("available");
  });

  it("keeps confirmed rows if a later page fails", async () => {
    const fakeFetch = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json(Array.from({ length: 100 }, () => sample)))
      .mockRejectedValueOnce(new DOMException("Network timeout", "TimeoutError"));
    expect(await fetchPncpHistory(input, fakeFetch)).toMatchObject({ status: "partial" });
    expect(fakeFetch).toHaveBeenCalledTimes(2);
  });

  it("distinguishes valid empty results from unavailability or an invalid payload", async () => {
    const empty = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response(null, { status: 204 }));
    const denied = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response(null, { status: 503 }));
    const invalid = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({ bogus: [] }));
    expect(await fetchPncpHistory(input, empty)).toEqual({ status: "available", events: [] });
    expect(await fetchPncpHistory(input, denied)).toEqual({ status: "unavailable", events: [] });
    expect(await fetchPncpHistory(input, invalid)).toEqual({ status: "unavailable", events: [] });
  });
});
