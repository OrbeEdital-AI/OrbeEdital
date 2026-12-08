import { parse } from "parse5";
import { licitaSystemSources, type LicitaSystemSource } from "../../shared/radarSources";
import type { RadarNotice } from "./orberadar-notice";

const origin="https://app.licitasystem.com.br";
const obj=(v:unknown):Record<string,unknown> => v!==null && typeof v==="object"&&!Array.isArray(v) ? v as Record<string,unknown>: {};
const txt=(v:unknown)=>typeof v==="string"?v.trim():typeof v==="number"&&Number.isSafeInteger(v)?String(v):"";
export const licitaSystemUrl=(source:LicitaSystemSource)=>origin+"/entidades/"+licitaSystemSources[source].slug+"/licitacoes";

function pageData(html:string) {
  type Node={attrs?:Array<{name:string;value:string}>;childNodes?:Node[]};
  const queue:Node[]=[parse(html) as Node];
  for(let i=0;i<queue.length;i++){
    const n=queue[i];
    const attr=n.attrs?.find(x=>x.name==="data-page");
    if(attr) return obj(JSON.parse(attr.value));
    if(n.childNodes) queue.push(...n.childNodes);
  }
  throw new Error("Página sem dados públicos do catálogo");
}
function documentUrl(r:Record<string,unknown>) {
  if(!Array.isArray(r.documents))return null;
  for(const d of r.documents.map(obj)){
    if(d.type!=="edital"||typeof d.url!=="string")continue;
    try{
      const u=new URL(d.url);
      if(u.origin===origin&&!u.username&&!u.password&&new RegExp("^/storage/biddings/"+txt(r.id)+"/documents/[A-Za-z0-9_-]+[.]pdf$","i").test(u.pathname))return u.origin+u.pathname;
    }catch{/* Invalid document links omitted. */}
  }
  return null;
}
function day(v:unknown){
  const s=txt(v).slice(0,10);
  return /^20\d{2}-\d{2}-\d{2}$/.test(s)&&new Date(s+"T00:00:00Z").toJSON()?.slice(0,10)===s?s:null;
}
const modalities:Record<string,string>={pregao:"Pregão",concorrencia:"Concorrência",dispensa:"Dispensa",credenciamento:"Credenciamento",leilao:"Leilão",chamada_publica:"Chamada pública"};
export function parseLicitaSystemPage(html:string, source:LicitaSystemSource, now:Date) {
  const page=pageData(html);
  const props=obj(page.props), org=obj(props.organization), b=obj(props.biddings);
  const cnpj=txt(org.cnpj).replace(/\D/g,"");
  if(page.component!=="Site/Licitation"||org.uf!=="MG"||org.uri!==licitaSystemSources[source].slug||cnpj.length!==14||
      b.current_page!==1||!Array.isArray(b.data)||b.data.length>50||
      !Number.isInteger(b.total)||Number(b.total)<b.data.length||(!b.data.length&&b.total!==0))
    throw new Error("Identidade ou paginação do catálogo não confirmada");
  const today=new Date(+now-10_800_000).toISOString().slice(0,10);
  const from=new Date(+now-10_800_000-21*86_400_000).toISOString().slice(0,10);
  const notices:RadarNotice[]=[];
  const ids=new Set<string>();
  let rejected=0;
  for(const candidate of b.data){
    const r=obj(candidate), id=txt(r.id), p=txt(r.proccess_number), n=txt(r.notice_number);
    const y=txt(r.year), description=txt(r.description), status=txt(r.status).toLowerCase();
    const publication=day(r.publication_date), session=day(r.opening_date), updated=day(r.updated_at);
    if(!/^\d{1,12}$/.test(id)||!/^20\d{2}$/.test(y)||!description||!/^\d{1,20}$/.test(p)||!n||!status||txt(r.organization_id)!==txt(org.id)){rejected++;continue;}
    if(ids.has(id)) {rejected++;continue;}
    ids.add(id);
    if((!publication||publication<from)&&(!updated||updated<from)&&(!session||session<today))continue;
    const time=txt(r.opening_hours);
    const modality=modalities[txt(r.modality)]??txt(r.modality);
    const formatNumber=(x:string)=>/^\d+$/.test(x)?x+"/"+y:x.slice(0,70);
    notices.push({source,publicationId:id,url:licitaSystemUrl(source), state:"review",
      title:`${modality || "Edital"} ${formatNumber(n)} · Processo ${formatNumber(p)}`,
      object:description.slice(0,1200), modality:modality||null, procurementNumber:formatNumber(n), processNumber:formatNumber(p),
      sessionEvidence:session ? session.split("-").reverse().join("/") + (/^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(time)?" às "+time.slice(0,5):"") : null,
      sourceSessionAt:session && /^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(time) ? session+"T"+time.slice(0,5)+":00-03:00" : null,
      deadlineEvidence:null,publishedProposalDeadline:null,pncpControl:null,sourceStatus:status.slice(0,50),
      documentUrl:documentUrl(r),reviewReasons:["Prazo de propostas não vem na listagem; consultar edital e fonte oficial."]});
  }
  return {notices,failures:rejected?[`${rejected} registro(s) com identificação inválida ou repetida.`]:[],total:Number(b.total),cnpj};
}

export async function collectLicitaSystem(source:LicitaSystemSource,now:Date,timeoutMs=6500,request:typeof fetch=fetch){
  const response=await request(licitaSystemUrl(source),{signal:AbortSignal.timeout(timeoutMs),redirect:"error",
    headers:{Accept:"text/html","User-Agent":"OrbeRadar/1.0 (consulta a catálogo público)"},cache:"no-store"});
  if(!response.ok||!response.headers.get("content-type")?.includes("text/html"))throw new Error(`Catálogo público indisponível (HTTP ${response.status})`);
  const reader=response.body?.getReader();
  if(!reader)throw new Error("Catálogo sem resposta");
  const decoder=new TextDecoder();let html="",size=0;
  try{
    for(;;){
      const part=await reader.read();if(part.done)break;
      size+=part.value.length;if(size>1_500_000)throw new Error("Página acima do limite de leitura");
      html+=decoder.decode(part.value,{stream:true});
    }
  }finally{void reader.cancel().catch(()=>undefined);}
  return parseLicitaSystemPage(html+decoder.decode(),source,now);
}
