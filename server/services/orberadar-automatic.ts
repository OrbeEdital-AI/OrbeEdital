import { assessRadarNotice } from "./orberadar-validation";
import { getPool } from "../db";
import { runAmmMtPilot, runAmmMgDiscovery } from "../connectors/orberadar-fetch";
import { compareRadarNotices } from "./orberadar-compare";
import { persistRadarRun } from "./orberadar-staging";
import { verifyRadarPncp } from "./orberadar-official";
import { fillRadarNotice, noticeCriteria, sweepRadarPncp, type RadarPublication } from "./orberadar-publish";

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
   const harvestSignal=source==="amm-mt" ? AbortSignal.timeout(Math.max(1000,budgetMs-12_000)) : signal;
   const failures:string[]=[];
   const previous = source === "amm-mt" ? await lock.query<{publication_id:string;source_url:string;title:string|null}>(`
    select c.publication_id,c.source_url,o.payload->>'title' as title
    from orberadar_private.candidates c
    left join lateral (select payload from orberadar_private.observations where candidate_id=c.id order by extracted_at desc limit 1) o on true
    where c.source='amm-mt' and c.review_status='pending'
      and c.first_seen_at > now()-interval '21 days'
      and c.last_seen_at < now()-interval '4 hours'
      and coalesce(o.payload->'radarPublication'->>'status','') not in ('published','already_present')
      and c.publication_id ~ '^[0-9]+$'
    order by case when o.payload->>'publishedProposalDeadline' > to_char(now() at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS') then 0 else 1 end,
      c.last_seen_at asc
    limit 2`) : null;
   const recentRechecks=(previous?.rows??[]).map(c=>({source:"amm-mt" as const, publicationId:c.publication_id,
     url:`https://amm.diariomunicipal.org/publicacao/${c.publication_id}/`, title:c.title??`Publicação AMM-MT ${c.publication_id}`, state:"review" as const}));
   const extracted=source==="amm-mt" ? await runAmmMtPilot(startedAt,fetch,{recentRechecks,signal:harvestSignal}) : await runAmmMgDiscovery(startedAt);
   const notices=await compareRadarNotices(extracted.notices);
   const remaining=()=>budgetMs-(performance.now()-started);
   failures.push(...extracted.failures);
   const publications=new Map<string,RadarPublication>();
   let sweep:Awaited<ReturnType<typeof sweepRadarPncp>>|null=null;
   if (source==="amm-mt" && remaining()>=7500) {
    const rejected=await lock.query<{publication_id:string}>(`select publication_id from orberadar_private.candidates
      where source='amm-mt' and review_status='rejected' and publication_id=any($1::text[])`,[notices.map(n=>n.publicationId)]);
    const skip=new Set(rejected.rows.map(row=>row.publication_id));
    const targets=notices.filter(n=>!skip.has(n.publicationId)&&!!noticeCriteria(n,startedAt))
      .sort((a,b)=>Date.parse(a.publishedProposalDeadline!)-Date.parse(b.publishedProposalDeadline!)).slice(0,2);
    const allowance=Math.max(4000,Math.min(10_000,Math.floor(remaining()-3200)));
    // Each query is scoped, independent, capped, and cannot delay the primary collectors.
    await Promise.all([
     ...targets.map(async n=>{
      try { publications.set(n.publicationId,await fillRadarNotice(n,startedAt,allowance)); }
      catch { failures.push(n.publicationId+": consulta direcionada do PNCP não concluída"); }
     }),
     (async()=>{try { sweep=await sweepRadarPncp(startedAt,allowance); }
      catch { failures.push("PNCP: varredura complementar não concluída"); }})(),
    ]);
   }
   const exactNotice=source==="amm-mt" && remaining()>21_000
     ? notices.find(n=>n.pncpControl && n.procurementNumber && !publications.has(n.publicationId)) : null;
   const official=exactNotice ? await verifyRadarPncp(exactNotice,(url,init)=>fetch(url,{...init,signal:init?.signal ? AbortSignal.any([signal,init.signal]) : signal})) : null;
   const assessed=notices.map(n=>({...n,
     automaticAssessment:assessRadarNotice(n,false,startedAt),
     ...(publications.has(n.publicationId)?{radarPublication:publications.get(n.publicationId)}:{}),
     ...(exactNotice?.publicationId===n.publicationId&&official?{officialVerification:official}:{})}));
   const saved=await persistRadarRun(source,startedAt,assessed,failures);
   return {status:failures.length ? (notices.length ? "partial" as const : "failed" as const) : "collected" as const,...saved,
     published:[...publications.values()].filter(x=>x.status==="published").length,pncpSweep:sweep};
  } catch(error) {
   await persistRadarRun(source,startedAt,[],[error instanceof Error ? error.message.slice(0,240) : "Falha na extração ou comparação automática"]);
   throw error;
  }
 } finally {
  try { await lock.query("ROLLBACK"); lock.release(); }
  catch { lock.release(true); }
 }
}
