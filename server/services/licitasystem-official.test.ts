import { describe,expect,it,vi } from "vitest";
import type { RadarNotice } from "../connectors/orberadar-notice";
import type { ProcurementRecord } from "../connectors/types";
import { licitaCriteria,lookupLicitaPncp,matchLicitaPncp } from "./licitasystem-official";
const cnpj="18125153000120";
const now=new Date("2026-12-08T17:00:00Z");
const title="Solução educacional integrada para desenvolvimento de educação em tempo integral com recursos educacionais";
const n:RadarNotice={source:"licitasystem-formoso",publicationId:"172",title:"Pregão 24/2026",url:"https://app.licitasystem.com.br/entidades/prefeitura-de-formoso/licitacoes",state:"review",object:title,
modality:"Pregão",procurementNumber:"24/2026",processNumber:"174/2026",sessionEvidence:"22/12/2026 às 09:00",sourceSessionAt:"2026-12-22T09:00:00-03:00",deadlineEvidence:null,sourceStatus:"publicado",reviewReasons:[]};
const r:ProcurementRecord={source:"pncp",externalId:cnpj+"/2026/170",controlNumber:cnpj+"-1-000170/2026",title,description:null,organizationName:"MUNICIPIO DE FORMOSO",organizationCnpj:cnpj,unitName:"Prefeitura",modalityCode:6,modalityName:"Pregão eletrônico",publishedAt:"2026-12-07T09:00:00",updatedAt:null,
proposalOpensAt:"2026-12-07T09:00:00",proposalClosesAt:"2026-12-22T08:59:00",estimatedValue:null,awardedValue:null,sourceUrl:"https://pncp.gov.br/app/editais/18125153000120/2026/170",
raw:{anoCompra:2026,sequencialCompra:170,numeroCompra:"024",processo:"0174/2026",situacaoCompraNome:"Divulgada no PNCP",situacaoCompraId:1,unidadeOrgao:{ufSigla:"MG",municipioNome:"Formoso"}}};
describe("Confirmação dirigida LicitaSystem/Pncp",()=>{
 it("confirma apenas CNPJ, edital, processo, ano, modalidade e objeto que batem",()=>{
  expect(matchLicitaPncp(n,[{...r,raw:{...r.raw,processo:"175"}},r],cnpj,now)).toEqual({record:r,deadline:"2026-12-22T11:59:00.000Z"});
  expect(matchLicitaPncp(n,[r],"01603707000155",now)).toBeNull();
  expect(matchLicitaPncp(n,[{...r,modalityCode:8}],cnpj,now)).toBeNull();
  expect(matchLicitaPncp(n,[{...r,title:"Manutenção hospitalar de aparelhos de emergência intensiva"}],cnpj,now)).toBeNull();
 });
 it("não usa a sessão como encerramento nem aprova status, prazo ou UF conflitantes",()=>{
   expect(matchLicitaPncp(n,[{...r,proposalClosesAt:null}],cnpj,now)).toBeNull();
   expect(matchLicitaPncp(n,[{...r,proposalClosesAt:"2026-12-22T09:01:00"}],cnpj,now)).toBeNull();
   expect(matchLicitaPncp(n,[{...r,raw:{...r.raw,situacaoCompraNome:"Suspensa"}}],cnpj,now)).toBeNull();
   expect(matchLicitaPncp(n,[{...r,raw:{...r.raw,unidadeOrgao:{ufSigla:"MT"}}}],cnpj,now)).toBeNull();
   expect(licitaCriteria({...n,sourceStatus:"revogado"},now)).toBeNull();
 });
 it("rejects two separate PNCP controls with coinciding numbers",()=>{
   expect(matchLicitaPncp(n,[r,{...r,controlNumber:cnpj+"-1-000171/2026",raw:{...r.raw,sequencialCompra:171}}],cnpj,now)).toBeNull();
 });
 it("does not accept an incomplete source lookup",async()=>{
   const page={items:[r],metadata:{totalPages:2,totalRecords:70}};
   const mock=vi.fn().mockResolvedValue([page]);
   expect(await lookupLicitaPncp(cnpj,[n],now,6000,mock)).toBeNull();
   expect(mock).toHaveBeenCalledWith(expect.objectContaining({cnpj,dataFinal:"20261223",maxPages:1,maxRetries:0}));
   mock.mockResolvedValue([{items:[r],metadata:{totalPages:1,totalRecords:1}}]);
   expect(await lookupLicitaPncp(cnpj,[n],now,6000,mock)).toEqual([r]);
 });
});
