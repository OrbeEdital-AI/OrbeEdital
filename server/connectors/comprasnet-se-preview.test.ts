import { describe, expect, it, vi } from "vitest";
import { COMPRASNET_SE_DISPENSAS, parseComprasnetSeDispensas, previewComprasnetSeDispensas } from "./comprasnet-se-preview";
import { previewLicitaCon } from "./candidate-sources";

const now = new Date("2026-12-08T12:00:00Z");
const grid = "phContent_ucConsulta_Grid";
const row = (notice = "DV1284/2026", status = "Em disputa", start = "04/Dez às 13:20", end = "09/Dez às 13:20", agency = "ITPS") =>
  `<tr><td><a href="javascript:ignored()"></a></td><td><a id="${grid}_lnk2_0"><div><b>${agency} - ${notice}</b></div><div>Objeto privado de teste</div></a></td><td><a id="${grid}_lnk4_0"><span>${status}</span><div id="${grid}_div_disputa_1_0">De <b>${start}</b> até <b>${end}</b></div></a></td></tr>`;
const page = (...rows: string[]) => `<table id="${grid}"><tr><th></th><th>Processo</th><th>Situação</th></tr>${rows.join("")}</table>`;

describe("ComprasNet.SE public preview", () => {
  it("shows only visible in-dispute records with explicit valid window, using UTC-03", () => {
    const result = parseComprasnetSeDispensas(page(
      row(), row("DV1248/2026", "Em disputa", "01/Dez às 10:00", "09/Dez às 09:00", "IPESA&Uacute;DE"),
      row("DV1285/2026", "Suspensa"), row("DV1286/2026", "Publicado"),
      row("DV1287/2026", "Em disputa", "09/Dez às 13:20", "10/Dez às 11:00"),
      row("DV1288/2026", "Em disputa", "04/Dez às 13:20", "08/Dez às 09:00"),
      row("DV1289/2026", "Em disputa", "31/Nov às 09:00"), row("DV1290/2026", "Em disputa", "01/Dez às 09:00", "09/Dez"),
    ), now);
    expect(result.recognized).toBe(8);
    expect(result.records).toEqual([
      { agency: "IPESAÚDE", notice: "DV1248/2026", startsAt: "2026-12-01T13:00:00.000Z", deadline: "2026-12-09T12:00:00.000Z" },
      { agency: "ITPS", notice: "DV1284/2026", startsAt: "2026-12-04T16:20:00.000Z", deadline: "2026-12-09T16:20:00.000Z" },
    ]);
  });

  it("does not guess a rollover or include duplicate/conflicting rows", () => {
    expect(parseComprasnetSeDispensas(page(row(),row(),row("DV1285/2026"),row("DV1285/2026","Em disputa","04/Dez às 13:20","10/Dez às 13:20")),now).records).toHaveLength(1);
    const yearEnd = page(row("DV1284/2026", "Em disputa", "30/Dez às 10:00", "03/Jan às 09:00"));
    expect(parseComprasnetSeDispensas(yearEnd, new Date("2026-12-31T15:00:00Z")).records).toEqual([]);
    const explicit = page(row("DV1284/2026", "Em disputa", "30/Dez de 2026 às 10:00", "03/Jan de 2027 às 09:00"));
    expect(parseComprasnetSeDispensas(explicit, new Date("2027-01-01T15:00:00Z")).records).toHaveLength(1);
  });

  it("does not treat a sign-in page or changed layout as zero opportunities", () => {
    expect(() => parseComprasnetSeDispensas("<form>Entrar</form>",now)).toThrow("tabela");
    expect(() => parseComprasnetSeDispensas(page("<tr><td></td><td>Vendor</td><td>Notices</td></tr>"),now)).toThrow("interpretado");
  });

  it("uses only the fixed public URL and rejects provider errors, wrong type and oversized bodies", async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(new Response(null,{status:503}))
      .mockResolvedValueOnce(new Response("{}",{headers:{"content-type":"application/json"}}))
      .mockResolvedValueOnce(new Response("a".repeat(500001),{headers:{"content-type":"text/html"}}));
    vi.stubGlobal("fetch",fetch);
    try {
      await expect(previewComprasnetSeDispensas()).rejects.toThrow("503");
      await expect(previewComprasnetSeDispensas()).rejects.toThrow("formato");
      await expect(previewComprasnetSeDispensas()).rejects.toThrow("limite");
      expect(fetch).toHaveBeenCalledWith(COMPRASNET_SE_DISPENSAS, expect.objectContaining({redirect:"error"}));
    } finally { vi.unstubAllGlobals(); }
  });
});

describe("LicitaCon catalog preview", () => {
  it("requires the official current annual archive and does not download it", async () => {
    const year = new Date(Date.now() - 3 * 3_600_000).getUTCFullYear();
    const archiveUrl = `https://dados.tce.rs.gov.br/dados/licitacon/licitacao/ano/${year}.csv.zip`;
    const reply = (url: string) => Response.json({success:true,result:{name:`licitacoes-consolidado-${year}`,metadata_modified:`${year}-01-08T08:00:00.918445`,resources:[{url,format:"ZIP"}]}});
    const fetch = vi.fn().mockResolvedValueOnce(reply(archiveUrl)).mockResolvedValueOnce(reply("https://example.com/unknown.zip"));
    vi.stubGlobal("fetch",fetch);
    try {
      await expect(previewLicitaCon()).resolves.toEqual({year,archiveUrl,metadataUpdatedAt:`${year}-01-08T08:00:00.918Z`});
      await expect(previewLicitaCon()).rejects.toThrow("arquivo anual");
      expect(fetch.mock.calls.every(([url]) => url.startsWith("https://dados.tce.rs.gov.br/api/3/"))).toBe(true);
    } finally { vi.unstubAllGlobals(); }
  });
});
