import { classifyRadarRecord, type RadarClassification } from "./orberadar-official";
import { getPool } from "../db";
type Run = {id:string;source:string;started_at:Date;finished_at:Date|null;status:string;candidate_count:number;failures:unknown};
type Payload = {object?:string;title?:string;deadlineEvidence?:string;sessionEvidence?:string;comparison?:string;sourceStatus?:string;documentUrl?:string|null};
type Candidate = {id:string;source:string;publication_id:string;source_url:string;first_seen_at:Date;last_seen_at:Date;review_status:string;
  payload:Payload|null;checked_at:Date|null;manual_deadline:Date|null;catalog_opportunity_id:string|null};

export async function listRadarReview() {
 const pool=getPool();
 const [runs,candidates,sources,pncp]=await Promise.all([
   pool.query<Run>("select id,source,started_at,finished_at,status,candidate_count,failures from orberadar_private.runs order by started_at desc limit 30"),
   pool.query<Candidate>(`select c.id,c.source,c.publication_id,c.source_url,c.first_seen_at,c.last_seen_at,c.review_status,
      o.payload,o.extracted_at as checked_at,v.deadline as manual_deadline,p.id as catalog_opportunity_id
      from (select * from orberadar_private.candidates order by last_seen_at desc limit 300) c
      left join lateral (select payload,extracted_at from orberadar_private.observations where candidate_id=c.id order by extracted_at desc limit 1) o on true
      left join lateral (select deadline from orberadar_private.review_events where candidate_id=c.id order by created_at desc limit 1) v on true
      left join public.opportunities p on p.id = case
        when c.source in ('amm-mt','licitasystem-formoso','licitasystem-cabeceira-grande','licitasystem-convales')
          and o.payload->'radarPublication'->>'status' in ('published','already_present')
          and o.payload->'radarPublication'->>'opportunityId' ~ '^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$'
          then (o.payload->'radarPublication'->>'opportunityId')::uuid
        end
      order by c.last_seen_at desc`),
   pool.query<{source:string;started_at:Date|null;status:string|null;candidate_count:number;errors:number|null;new_candidates_7d:number}>(`
      select s.source,r.started_at,r.status,coalesce(r.candidate_count,0) as candidate_count,
        case when jsonb_typeof(r.failures)='array' then jsonb_array_length(r.failures) end as errors,
        (select count(*)::int from orberadar_private.candidates c where c.source=s.source and c.first_seen_at>=now()-interval '7 days') as new_candidates_7d
      from (values ('amm-mt'),('amm-mg'),('licitasystem-formoso'),('licitasystem-cabeceira-grande'),('licitasystem-convales')) s(source)
      left join lateral (select started_at,status,candidate_count,failures from orberadar_private.runs where source=s.source order by started_at desc limit 1) r on true`),
   pool.query<{checked_at:Date;published:number;checked:number;modality:number}>(
     `select created_at as checked_at, (details->>'published')::int as published,
       (details->>'checked')::int as checked, (details->>'modality')::int as modality
       from audit_logs where action='orberadar.pncp.page' and entity_type='connector'
       order by created_at desc limit 1`),
 ]);
 const now = new Date();
 const classified=candidates.rows.map(({checked_at,manual_deadline,catalog_opportunity_id,...candidate})=>({
   ...candidate,checkedAt:checked_at?.toISOString()??null,catalogOpportunityId:catalog_opportunity_id,
   ...classifyRadarRecord(candidate.payload,candidate.review_status,now,manual_deadline,catalog_opportunity_id),
 }));
 const score: Record<RadarClassification,number> = {published_to_catalog:0,already_in_catalog:1,published_deadline:2,manual_verified:3,changed_notice:4,possible_duplicate:5,needs_evidence:6,expired_deadline:7,source_closed:8,rejected:9};
 const sorted=classified.sort((a,b)=>
   Number(b.automaticStatus==="published_to_catalog")-Number(a.automaticStatus==="published_to_catalog") ||
   Number(b.officialStatus==="open")-Number(a.officialStatus==="open") ||
   score[a.automaticStatus]-score[b.automaticStatus] ||
   (a.publishedDeadline&&b.publishedDeadline ? a.publishedDeadline.localeCompare(b.publishedDeadline) : +b.last_seen_at - +a.last_seen_at));
 const count = (status:RadarClassification) => classified.filter(c=>c.automaticStatus===status).length;
 return {
   runs:runs.rows,candidates:sorted,
   overview:{
     pncp:pncp.rows[0]??null,
     sources:sources.rows.map(row=>({source:row.source,lastRunAt:row.started_at,lastStatus:row.status,lastCandidateCount:row.candidate_count,newCandidates7d:row.new_candidates_7d,completionErrors:row.errors})),
     totals:{candidates:classified.length,publishedToCatalog:count("published_to_catalog"),publishedDeadline:count("published_deadline"),expiredDeadline:count("expired_deadline"),
       possibleDuplicate:count("possible_duplicate"),needsEvidence:count("needs_evidence"),changedNotice:count("changed_notice"),manualVerified:count("manual_verified")},
   }
 };
}

export async function setRadarReview(id:string,status:"pending"|"rejected") {
 const result=await getPool().query("update orberadar_private.candidates set review_status=$2 where id=$1 and review_status in ('pending','rejected') returning id",[id,status]);
 if(!result.rowCount) throw new Error("Candidato indisponível para revisão");
 return {id,status};
}

export async function verifyRadarCandidate(id:string, deadline:string, evidence:string) {
 const date=new Date(deadline);
 if(!Number.isFinite(date.getTime())||date.getTime()<=Date.now()) throw new Error("Informe um prazo futuro confirmado na origem");
 if(evidence.trim().length<15) throw new Error("Informe a evidência da validação");
 const client=await getPool().connect();
 try {
 await client.query("BEGIN");
 const result=await client.query("update orberadar_private.candidates set review_status='verified' where id=$1 and review_status='pending' returning id",[id]);
 if(!result.rowCount) throw new Error("Candidato não está pendente");
 await client.query("insert into orberadar_private.review_events(candidate_id,deadline,evidence) values($1,$2,$3)",[id,date,evidence.trim()]);
 await client.query("COMMIT");
 return {id,status:"verified" as const};
 }catch(error){await client.query("ROLLBACK");throw error;}finally{client.release();}
}
