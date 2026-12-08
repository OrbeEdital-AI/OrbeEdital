import { assessRadarNotice } from "./orberadar-validation";
import { getPool } from "../db";
import { runAmmMtPilot, runAmmMgDiscovery } from "../connectors/orberadar-fetch";
import { compareRadarNotices } from "./orberadar-compare";
import { persistRadarRun } from "./orberadar-staging";
import { verifyRadarPncp } from "./orberadar-official";

export async function runRadarAutomatic(source: "amm-mt" | "amm-mg" = "amm-mt", budgetMs = 48_000) {
 const lock=await getPool().connect();
 try {
  await lock.query("BEGIN");
  const result=await lock.query<{locked:boolean}>("select pg_try_advisory_xact_lock(481229,$1) as locked", [source === "amm-mt" ? 6 : 7]);
  if(!result.rows[0].locked) return {status:"busy" as const};
  const startedAt=new Date();
  try {
   const started=performance.now();
   const signal=AbortSignal.timeout(budgetMs);
   const previous = source === "amm-mt" ? await lock.query<{publication_id:string;source_url:string;title:string|null}>(`
    select c.publication_id,c.source_url,o.payload->>'title' as title
    from orberadar_private.candidates c
    left join lateral (select payload from orberadar_private.observations where candidate_id=c.id order by extracted_at desc limit 1) o on true
    where c.source='amm-mt' and c.review_status='pending'
      and c.first_seen_at > now()-interval '21 days'
      and c.last_seen_at < now()-interval '36 hours'
      and c.publication_id ~ '^[0-9]+$'
    order by md5(c.id::text||floor(extract(epoch from clock_timestamp())/21600)::text)
    limit 2`) : null;
   const recentRechecks=(previous?.rows??[]).map(c=>({source:"amm-mt" as const, publicationId:c.publication_id,
     url:`https://amm.diariomunicipal.org/publicacao/${c.publication_id}/`, title:c.title??`Publicação AMM-MT ${c.publication_id}`, state:"review" as const}));
   const extracted=source==="amm-mt" ? await runAmmMtPilot(startedAt,fetch,{recentRechecks,signal}) : await runAmmMgDiscovery(startedAt);
   const notices=await compareRadarNotices(extracted.notices);
   const exactNotice = source==="amm-mt" && budgetMs-(performance.now()-started)>21_000
     ? notices.find(n=>n.pncpControl && n.procurementNumber) : null;
   const official = exactNotice ? await verifyRadarPncp(exactNotice,(url,init)=>fetch(url,{...init,signal:init?.signal ? AbortSignal.any([signal,init.signal]) : signal})) : null;
   const assessed=notices.map(n=>({...n,automaticAssessment:assessRadarNotice(n,false,startedAt),...(exactNotice?.publicationId===n.publicationId&&official?{officialVerification:official}:{})}));
   const saved=await persistRadarRun(source,startedAt,assessed,extracted.failures);
   return {status:extracted.failures.length ? (notices.length ? "partial" as const : "failed" as const) : "collected" as const,...saved};
  } catch(error) {
   await persistRadarRun(source,startedAt,[],[error instanceof Error ? error.message.slice(0,240) : "Falha na extração ou comparação automática"]);
   throw error;
  }
 } finally {
  try { await lock.query("ROLLBACK"); lock.release(); }
  catch { lock.release(true); }
 }
}
