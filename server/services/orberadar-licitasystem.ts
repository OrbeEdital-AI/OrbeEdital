import { and, eq, inArray, sql } from "drizzle-orm";
import { opportunities } from "../../drizzle/schema";
import { licitaSystemSourceIds, type LicitaSystemSource } from "../../shared/radarSources";
import { collectLicitaSystem } from "../connectors/licitasystem-radar";
import { getDb, getPool } from "../db";
import { persistRadarRun } from "./orberadar-staging";
import { licitaCriteria, lookupLicitaPncp, matchLicitaPncp } from "./licitasystem-official";
import { publishRadarPncp, type RadarPublication } from "./orberadar-publish";

const normalize=(s:string|null)=>/^(\d+)(?:\s*\/\s*(20\d{2}))?$/.exec(s?.trim()??"")?.[1].replace(/^0+(?=\d)/,"");
const compatibleYear=(s:string|null,y:number)=>!s?.includes("/")||Number(s.split("/")[1])===y;
async function stage(source:LicitaSystemSource, start:Date, budgetMs:number){
  const began=performance.now(), remaining=()=>Math.floor(budgetMs-(performance.now()-began));
  try{
    const result=await collectLicitaSystem(source,start,Math.min(6500,budgetMs));
    let rows:{id:string;title:string;procurementNumber:string|null;processNumber:string|null;year:number|null}[]=[];
    const years=[...new Set(result.notices.map(n=>Number(n.processNumber?.split("/")[1])))].filter(Number.isInteger);
    let catalogChecked=false;
    const rejected=new Set<string>();
    if(years.length){
      try {
        const check=await getDb().transaction(async tx=>{
          await tx.execute(sql`set local statement_timeout='2000ms'`);
          const rows=await tx.select({id:opportunities.id,title:opportunities.title,procurementNumber:opportunities.procurementNumber,processNumber:opportunities.processNumber,year:opportunities.year})
            .from(opportunities).where(and(eq(opportunities.agencyCnpj,result.cnpj),inArray(opportunities.year,years))).limit(1000);
          const ids=await tx.execute<{id:string}>(sql`select publication_id as id from orberadar_private.candidates where source=${source} and review_status='rejected'`);
          return {rows, ids};
        });
        rows=check.rows;
        catalogChecked=rows.length<1000;
        for(const row of check.ids.rows)rejected.add(row.id);
        if(!catalogChecked)result.failures.push("Conferência no catálogo local incompleta.");
      } catch {
        result.failures.push("Não foi possível confrontar com o catálogo do Orbe nesta rodada.");
      }
    }
    const candidates=result.notices.map(n=>{
      const p=normalize(n.processNumber), e=normalize(n.procurementNumber), year=Number(n.processNumber?.split("/")[1]);
      const matches=p&&e?rows.filter(r=>r.year===year&&compatibleYear(r.processNumber,year)&&compatibleYear(r.procurementNumber,year)&&
        normalize(r.processNumber)===p&&normalize(r.procurementNumber)===e)
        .slice(0,3).map(r=>({id:r.id,title:r.title,reason:"CNPJ, ano, processo e edital coincidem",score:2})):[];
      const radarPublication:RadarPublication|undefined=matches.length===1&&!rejected.has(n.publicationId)
        ? {status:"already_present",opportunityId:matches[0].id}:undefined;
      return {...n,comparison:matches.length?"possible_duplicate" as const:"no_match_found" as const,matches,
        radarPublication:radarPublication as RadarPublication|undefined, licitaValidation:undefined as {status:"not_confirmed"|"unavailable";checkedAt:string}|undefined};
    });
    const eligible=catalogChecked?candidates.filter(n=>!n.matches.length&&!rejected.has(n.publicationId)&&licitaCriteria(n,start)):[];
    let published=0;
    if(eligible.length&&remaining()>=3500){
      let records:Awaited<ReturnType<typeof lookupLicitaPncp>>=null;
      try{
        records=await lookupLicitaPncp(result.cnpj,eligible,start,Math.min(13_500,remaining()-2000));
        if(!records)result.failures.push("PNCP: resposta incompleta; nenhuma oportunidade nova liberada.");
      }catch{
        result.failures.push("PNCP não respondeu à confirmação de propostas nesta rodada.");
      }
      for(const n of eligible){
        n.licitaValidation={status:records?"not_confirmed":"unavailable",checkedAt:new Date().toISOString()};
        if(!records||remaining()<1400)continue;
        const found=matchLicitaPncp(n,records,result.cnpj,new Date());
        if(!found)continue;
        try {
          const outcome=await publishRadarPncp(found.record,{origin:source,id:n.publicationId,url:n.url});
          n.radarPublication=outcome;
          if(outcome.status==="published")published++;
          if(outcome.status!=="unconfirmed") n.licitaValidation=undefined;
        }catch{
          result.failures.push(n.publicationId+": não foi possível concluir o registro no catálogo.");
          n.licitaValidation={status:"unavailable",checkedAt:new Date().toISOString()};
        }
      }
    }
    return {source,...await persistRadarRun(source,start,candidates,result.failures),errors:result.failures.length,published};
  }catch(error){
    const msg=error instanceof Error?error.message.slice(0,180):"Falha na leitura";
    return {source,...await persistRadarRun(source,start,[],[msg]),errors:1,published:0};
  }
}
/** Three public catalogs in parallel. Writes require live PNCP evidence and a fresh duplicate check. */
export async function runRadarLicitaSystem(budgetMs=22_000){
  const lock=await getPool().connect();
  try{
    await lock.query("BEGIN");
    const result=await lock.query<{locked:boolean}>("select pg_try_advisory_xact_lock(481229, 8) as locked");
    if(!result.rows[0]?.locked)return {status:"busy" as const,runs:[]};
    const start=new Date();
    const recent=await lock.query("select 1 from orberadar_private.runs where source=$1 and started_at>now()-interval '90 seconds' limit 1",[licitaSystemSourceIds[0]]);
    if(recent.rowCount) return {status:"recent" as const,runs:[]};
    const runs=await Promise.all(licitaSystemSourceIds.map(s=>stage(s,start,budgetMs)));
    return {status:"collected" as const,runs};
  }finally{
    try{await lock.query("ROLLBACK");lock.release();}
    catch{lock.release(true);}
  }
}
