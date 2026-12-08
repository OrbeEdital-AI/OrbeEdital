import type { RadarNotice } from "../connectors/orberadar-notice";
import { searchPncpOpen } from "../connectors/pncp";
import type { ProcurementRecord } from "../connectors/types";
import { publishablePncp, radarPncpIdentity } from "./orberadar-publish";

const fold=(x:string|null|undefined)=>(x??"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase();
const number=/^(\d{1,20})\s*\/\s*(20\d{2})$/;
export const cleanNumber=(s:string)=>s.replace(/^0+(?=\d)/,"");
const codes:Record<string,number[]>={pregao:[6,7],concorrencia:[4,5],dispensa:[8],credenciamento:[12],leilao:[1,2]};
const words=(s:string|null)=>new Set((fold(s).match(/[a-z0-9]+/g)??[])
  .filter(w=>w.length>=4&&!["para","servicos","empresa","especializada","aquisicao","contratacao","licitacao","precos","registro","eventual","atraves","conforme"].includes(w)));
function corroborates(a:string|null,b:string|null){
  const x=words(a),y=words(b), size=Math.min(x.size,y.size);
  return size>=4 && [...x].filter(w=>y.has(w)).length>=Math.max(4,Math.ceil(size*0.6));
}

export function licitaCriteria(n:RadarNotice,now:Date){
  const p=number.exec(n.processNumber??""), e=number.exec(n.procurementNumber??"");
  const modality=codes[fold(n.modality)];
  const session=Date.parse(n.sourceSessionAt??"");
  if(!p || !e || p[2]!==e[2] || !modality || !n.object ||
    !["publicado","em_andamento"].includes(n.sourceStatus??"")||!Number.isFinite(session)||session<=+now) return null;
  return {p:cleanNumber(p[1]),e:cleanNumber(e[1]),year:Number(p[2]),modality,session};
}
export function matchLicitaPncp(n:RadarNotice,records:readonly ProcurementRecord[],cnpj:string,now:Date){
  const c=licitaCriteria(n,now);
  if(!c)return null;
  const exact=new Map<string,ProcurementRecord>();
  for(const r of records){
    const id=radarPncpIdentity(r);
    const unit=r.raw.unidadeOrgao as {ufSigla?:unknown}|null;
    if(id?.cnpj===cnpj&&id.year===c.year&&id.proc===c.p&&id.p===c.e&&
       r.modalityCode!==null&&c.modality.includes(r.modalityCode)&&unit?.ufSigla==="MG"&&r.controlNumber)
      exact.set(r.controlNumber,r);
  }
  if(exact.size!==1)return null;
  const r=[...exact.values()][0]!;
  const window=publishablePncp(r,now);
  // The local session corroborates identity, never substitutes for the PNCP cutoff.
  if(!window||+window.closing>c.session||c.session-+window.closing>7*86_400_000||
     !corroborates(n.object,r.title))return null;
  return {record:r,deadline:window.closing.toISOString()};
}

export async function lookupLicitaPncp(cnpj:string,notices:RadarNotice[],now:Date,timeoutMs:number,search=searchPncpOpen){
  const eligible=notices.map(n=>licitaCriteria(n,now)).filter(c=>c!==null);
  if(!eligible.length)return [];
  const horizon=Math.min(Math.max(...eligible.map(c=>c.session)),+now+60*86_400_000);
  const deadline=new Date(horizon-10_800_000+86_400_000).toISOString().slice(0,10).replace(/-/g,"");
  const pages=await search({cnpj,dataFinal:deadline,maxPages:1,tamanhoPagina:50,timeoutMs,maxRetries:0});
  const page=pages[0];
  if(!page)return null;
  if(page.metadata.totalPages===null || page.metadata.totalPages>1 ||
      (page.metadata.totalRecords!==null&&page.metadata.totalRecords!==page.items.length))
    return null;
  return page.items;
}
