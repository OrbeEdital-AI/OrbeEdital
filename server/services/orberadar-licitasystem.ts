import { and, eq, inArray, sql } from "drizzle-orm";
import { opportunities } from "../../drizzle/schema";
import { licitaSystemSourceIds, type LicitaSystemSource } from "../../shared/radarSources";
import { collectLicitaSystem } from "../connectors/licitasystem-radar";
import { getDb, getPool } from "../db";
import { persistRadarRun } from "./orberadar-staging";

const normalize=(s:string|null)=>/^(\d+)(?:\s*\/\s*(20\d{2}))?$/.exec(s?.trim()??"")?.[1].replace(/^0+(?=\d)/,"");
async function stage(source:LicitaSystemSource, start:Date, budgetMs:number){
  try{
    const result=await collectLicitaSystem(source,start,budgetMs);
    let rows:{id:string;title:string;procurementNumber:string|null;processNumber:string|null;year:number|null}[]=[];
    const years=[...new Set(result.notices.map(n=>Number(n.processNumber?.split("/")[1])))].filter(Number.isInteger);
    if(years.length){
      try {
        rows=await getDb().transaction(async tx=>{
          await tx.execute(sql`set local statement_timeout='1800ms'`);
          return tx.select({id:opportunities.id,title:opportunities.title,procurementNumber:opportunities.procurementNumber,processNumber:opportunities.processNumber,year:opportunities.year})
            .from(opportunities).where(and(eq(opportunities.agencyCnpj,result.cnpj),inArray(opportunities.year,years))).limit(1000);
        });
      } catch {
        result.failures.push("Não foi possível confrontar com o catálogo do Orbe nesta rodada.");
      }
    }
    const candidates=result.notices.map(n=>{
      const p=normalize(n.processNumber), e=normalize(n.procurementNumber), year=Number(n.processNumber?.split("/")[1]);
      const matches=p&&e?rows.filter(r=>r.year===year&&normalize(r.processNumber)===p&&normalize(r.procurementNumber)===e)
        .slice(0,3).map(r=>({id:r.id,title:r.title,reason:"CNPJ, ano, processo e edital coincidem",score:2})):[];
      return {...n,comparison:matches.length?"possible_duplicate" as const:"no_match_found" as const,matches};
    });
    return {source,...await persistRadarRun(source,start,candidates,result.failures),errors:result.failures.length};
  }catch(error){
    const msg=error instanceof Error?error.message.slice(0,180):"Falha na leitura";
    return {source,...await persistRadarRun(source,start,[],[msg]),errors:1};
  }
}
/** Only candidate staging. Never changes the customer's opportunity table. */
export async function runRadarLicitaSystem(budgetMs=6500){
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
