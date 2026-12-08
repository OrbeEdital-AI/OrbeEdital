import { describe, expect, it, vi } from "vitest";
import { fillRadarNotice, matchNotice, noticeCriteria, publishablePncp } from "./orberadar-publish";
import { ammMtMunicipality } from "../connectors/orberadar-fetch";
import { parseRadarNotice } from "../connectors/orberadar-notice";
import type { ConnectorPage, ProcurementRecord } from "../connectors/types";

const title="AVISO DE LICITAÇÃO DISPENSA ELETRONICA N.º 52/2026 PROCESSO ADMINISTRATIVO N° 213/2026";
const html='<strong class="entity-title">Pref. Aripuanã</strong><div id="publication-text">';
const notice={...parseRadarNotice({source:"amm-mt",publicationId:"1952196",url:"https://amm.diariomunicipal.org/publicacao/1952196/",title,state:"review"},
  "Objeto: aquisição de 21 poltronas individuais novas. Encerramento das Propostas: dia 08/12/2026 às 23:59 horas (Horário de Brasília - DF); Data de Início da Sessão: dia 09/12/2026 às 09:00 horas (Horário de Brasília - DF)"),
  municipality:ammMtMunicipality(html)};
const cnpj="03507498000171";
const now=new Date("2026-12-08T16:00:00Z");
const record:ProcurementRecord={
  source:"pncp", externalId:cnpj+"/2026/161",controlNumber:cnpj+"-1-000161/2026",
  title:"Aquisição de 21 poltronas",description:null,organizationName:"MUNICIPIO DE ARIPUANA",organizationCnpj:cnpj,
  unitName:"Prefeitura",modalityCode:8,modalityName:"Dispensa",publishedAt:null,updatedAt:null,
  proposalOpensAt:"2026-12-01T09:00:00",proposalClosesAt:"2026-12-08T23:59:00",estimatedValue:null,awardedValue:null,
  sourceUrl:"https://pncp.gov.br/app/editais/03507498000171/2026/161",raw:{
    situacaoCompraId:1,situacaoCompraNome:"Divulgada no PNCP",anoCompra:2026,sequencialCompra:161,numeroCompra:"052",processo:"213",
    unidadeOrgao:{ufSigla:"MT",municipioNome:"Aripuanã"},
  },
};
const pages=(items:ProcurementRecord[],totalPages=1):ConnectorPage<ProcurementRecord>[]=>[{source:"pncp",items,
  metadata:{page:1,totalPages,totalRecords:items.length,pagesRemaining:totalPages-1,returned:items.length},requestUrl:"https://pncp.gov.br"}];

describe("OrbeRadar: publicação automática baseada em evidência",()=>{
 it("extrai o emissor de Aripuanã e não confunde sessão com prazo",()=>{
   expect(notice.municipality).toBe("Aripuanã");
   expect(ammMtMunicipality('<strong>Câmara Municipal de Aripuanã</strong><div id="publication-text">Pref. Outra</div>')).toBeNull();
   expect(noticeCriteria(notice,now)?.deadline).toBe(Date.parse("2026-12-09T02:59:00Z"));
 });
 it("encaminha apenas o edital certo, ignorando a outra dispensa no mesmo horário",async()=>{
   const unrelated={...record,raw:{...record.raw,processo:"214"}};
   const search=vi.fn().mockResolvedValue(pages([unrelated,record]));
   const publisher=vi.fn().mockResolvedValue({status:"published",opportunityId:"id"});
   const result=await fillRadarNotice(notice,now,10000,search,publisher,async()=>({cnpj}));
   expect(result.status).toBe("published");
   expect(search).toHaveBeenCalledWith(expect.objectContaining({cnpj,codigoModalidadeContratacao:8,dataFinal:"20261209",maxRetries:0}));
   expect(publisher).toHaveBeenCalledTimes(1);
   expect(publisher).toHaveBeenCalledWith(record,{origin:"amm-mt",id:"1952196",url:notice.url});
 });
 it("não importa quando a página está incompleta ou a correspondência não é única",async()=>{
   const publisher=vi.fn();
   const resolve=async()=>({cnpj});
   expect(await fillRadarNotice(notice,now,10000,vi.fn().mockResolvedValue(pages([record],3)),publisher,resolve)).toEqual({status:"unconfirmed"});
   expect(await fillRadarNotice(notice,now,10000,vi.fn().mockResolvedValue(pages([record,record])),publisher,resolve)).toEqual({status:"unconfirmed"});
   expect(publisher).not.toHaveBeenCalled();
 });
 it("não usa aviso suspenso, encerrado, data impossível ou registro sem prova",()=>{
   expect(publishablePncp({...record,raw:{...record.raw,situacaoCompraNome:"Suspensa"}},now)).toBeNull();
   expect(publishablePncp(record,new Date("2026-12-09T02:59:00Z"))).toBeNull();
   expect(publishablePncp({...record,proposalOpensAt:"2026-11-31T09:00:00"},now)).toBeNull();
   expect(matchNotice({...notice,title:"Retificação "+title},[record],now)).toBeNull();
   expect(matchNotice(notice,[{...record,proposalClosesAt:"2026-12-09T09:00:00"}],now)).toBeNull();
   expect(matchNotice({...notice,procurementNumber:null},[record],now)).toBeNull();
 });
 it("mantém uma oportunidade que já existe, sem forçar a republicação",async()=>{
   const publisher=vi.fn().mockResolvedValue({status:"already_present",opportunityId:"existing"});
   const result=await fillRadarNotice(notice,now,10000,vi.fn().mockResolvedValue(pages([record])),publisher,async()=>({cnpj}));
   expect(result).toEqual({status:"already_present",opportunityId:"existing"});
 });
});

it("mantém a hora oficial de Brasília em respostas com e sem fuso explícito",()=>{
 expect(publishablePncp(record,now)?.closing.toISOString()).toBe("2026-12-09T02:59:00.000Z");
 expect(publishablePncp({...record,proposalClosesAt:"2026-12-08T23:59:00-03:00"},now)?.closing.toISOString()).toBe("2026-12-09T02:59:00.000Z");
 expect(publishablePncp({...record,proposalClosesAt:"2026-12-09T02:59:00Z"},now)?.closing.toISOString()).toBe("2026-12-09T02:59:00.000Z");
});
