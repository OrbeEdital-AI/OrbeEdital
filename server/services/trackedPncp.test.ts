import { describe, expect, it, vi } from "vitest";
import { fetchTrackedPncp, TRACKED_PNCP_DETAIL_TIMEOUT_MS, TRACKED_PNCP_DOCUMENT_TIMEOUT_MS, parseTrackedDocuments, parseTrackedSnapshot, trackedPncpChange, trackedPncpUrls } from "./trackedPncp";

const id = "34841267000123-1-000194/2026";
const before = { status: "published", proposalDeadline: new Date("2026-12-14T08:30:00Z"), rawData: { raw: { dataEncerramentoProposta: "2026-12-14T08:30:00" } } };
const read = (date: string, status = "Divulgada no PNCP") => parseTrackedSnapshot({ numeroControlePNCP: id, situacaoCompraNome: status, dataEncerramentoProposta: date }, id);
const doc = { sequencialDocumento: 7, titulo: "Retificação do edital.pdf", statusAtivo: true, dataPublicacaoPncp: "2026-12-04T08:00:25" };

describe("automatic follow-up on PNCP notices", () => {
  it("uses only validated purchase IDs and the official detail route", () => {
    expect(trackedPncpUrls(id)?.detail).toBe("https://pncp.gov.br/api/consulta/v1/orgaos/34841267000123/compras/2026/194");
    expect(trackedPncpUrls("https://example.com")).toBeNull();
    expect(trackedPncpUrls("34841267000123-2-000194/2026")).toBeNull();
    expect(parseTrackedSnapshot({ numeroControlePNCP: "other", situacaoCompraNome: "Suspensa" }, id)).toBeNull();
  });
  it("reports the real Canhoba extension in Brasília time", () => {
    const result = trackedPncpChange(before, read("2026-12-17T08:30:00"), null);
    expect(result.change?.eventType).toBe("deadline_extended");
    expect(result.change?.previousValues.proposalDeadline).toBe("2026-12-14T11:30:00.000Z");
    expect(result.change?.newValues.proposalDeadline).toBe("2026-12-17T11:30:00.000Z");
    expect(result.change?.summary).toContain("17/12/2026, 08:30");
  });
  it("does not call mere timezone normalization or repeat snapshots a change", () => {
    expect(trackedPncpChange(before, read("2026-12-14T08:30:00"), null).change).toBeNull();
    expect(trackedPncpChange({ ...before, proposalDeadline: new Date("2026-12-17T11:30:00Z"), rawData: { pncpFollow: { deadlineVerified: true } } }, read("2026-12-17T08:30:00"), null).change).toBeNull();
  });
  it("alerts on suspension even without a valid deadline", () => {
    expect(trackedPncpChange(before, read("", "Suspensa"), null).change?.eventType).toBe("status_blocked");
  });
  it("alerts on new documents only after the initial baseline, and ignores disabled ones", () => {
    const docs = parseTrackedDocuments([doc, { ...doc, sequencialDocumento: 9, statusAtivo: false }]);
    expect(docs).toHaveLength(1);
    expect(trackedPncpChange(before, null, docs).change).toBeNull();
    expect(trackedPncpChange({ ...before, rawData: { pncpFollow: { documents: [] } } }, null, docs).change?.summary).toContain(doc.titulo);
    expect(trackedPncpChange({ ...before, rawData: { pncpFollow: { documents: docs } } }, null, docs).change).toBeNull();
  });
  it("does not infer changes from an invalid response or a stale revision", () => {
    expect(parseTrackedDocuments([{ titulo: "Inválido" }])).toBeNull();
    const fresh = read("2026-12-17T08:30:00")!;
    expect(trackedPncpChange({ ...before, rawData: { pncpFollow: { revision: "2026-12-05T00:00:00Z" } } }, { ...fresh, revision: "2026-12-04T00:00:00Z" }, null).change).toBeNull();
  });
});

describe("tracked PNCP transport", () => {
  it("allows a slow detail request without lengthening the documents deadline", async () => {
    const timeouts: number[] = [];
    const timeoutSignal = (milliseconds: number) => {
      timeouts.push(milliseconds);
      return new AbortController().signal;
    };
    let resolveDetail!: (res: Response) => void;
    const detailReply = new Promise<Response>(resolve => { resolveDetail = resolve; });
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async input =>
      String(input).endsWith("/arquivos") ? Response.json([doc]) : detailReply,
    );
    const result = fetchTrackedPncp(id, fetcher, timeoutSignal);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(timeouts).toEqual([TRACKED_PNCP_DETAIL_TIMEOUT_MS, TRACKED_PNCP_DOCUMENT_TIMEOUT_MS]);
    expect(timeouts[0]).toBeGreaterThan(25_500);
    expect(timeouts[1]).toBe(6500);
    resolveDetail(Response.json({ numeroControlePNCP: id, dataEncerramentoProposta: "2026-12-17T08:30:00", situacaoCompraNome: "Divulgada no PNCP" }));
    expect(await result).toMatchObject({ detailFailure: null, documentFailure: null, snapshot: { deadline: new Date("2026-12-17T11:30:00Z"), status: "published" }, documents: [{id: "7"}] });
  });

  it("keeps document success when the detail endpoint times out", async () => {
    const detail = new AbortController();
    detail.abort();
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async input => {
      if (String(input).endsWith("/arquivos")) return Response.json([doc]);
      throw new DOMException("Timeout", "TimeoutError");
    });
    const result = await fetchTrackedPncp(id, fetcher, milliseconds =>
      milliseconds === TRACKED_PNCP_DETAIL_TIMEOUT_MS ? detail.signal : new AbortController().signal,
    );
    expect(result).toMatchObject({ snapshot: null, detailFailure: "timeout", documentFailure: null, documents: [{id: "7"}] });
  });

  it("does not treat a failed HTTP response or a mismatched control ID as fresh data", async () => {
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ numeroControlePNCP: "other", situacaoCompraNome: "Suspensa" }))
      .mockResolvedValueOnce(new Response(null, { status: 503 }));
    expect(await fetchTrackedPncp(id, fetcher)).toMatchObject({
      snapshot: null, detailFailure: "invalid_payload", documents: null, documentFailure: "http_503",
    });
  });
});
