import type { LicitaSystemSource } from "../../shared/radarSources";
import { and, eq, or, sql } from "drizzle-orm";
import { auditLogs, connectors, opportunities } from "../../drizzle/schema";
import { isRadarChangeTitle } from "../connectors/orberadar-deadline";
import type { RadarNotice } from "../connectors/orberadar-notice";
import { searchPncpOpen } from "../connectors/pncp";
import { normalizeProcurementStatus } from "../connectors/presentation";
import type { ProcurementRecord } from "../connectors/types";
import { getDb } from "../db";
import { normalizeRecord, parsePncpProposalInstant } from "./ingestion";

const canon = (v: unknown) => String(v ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
const numberForYear = (value: unknown, year: number) => {
  const m = /^(\d{1,20})(?:\s*\/\s*(20\d{2}))?$/.exec(String(value ?? "").trim());
  return m && (!m[2] || Number(m[2]) === year) ? m[1].replace(/^0+(?=\d)/, "") : null;
};
const calendar = (now: Date, days=0) => new Date(+now-10_800_000+days*86400000).toISOString().slice(0,10).replace(/-/g,"");

export function radarPncpIdentity(r: ProcurementRecord) {
  const m = /^(\d{14})-1-(\d{6,12})\/(20\d{2})$/.exec(r.controlNumber ?? "");
  if (!m || m[1]!==r.organizationCnpj || Number(m[2]) < 1 ||
      Number(m[2])!==r.raw.sequencialCompra || Number(m[3])!==r.raw.anoCompra) return null;
  const p = numberForYear(r.raw.numeroCompra, Number(m[3]));
  const proc = numberForYear(r.raw.processo, Number(m[3]));
  return p && proc ? { cnpj:m[1],year:Number(m[3]),p,proc } : null;
}
export function publishablePncp(r: ProcurementRecord, now: Date) {
  const opening=parsePncpProposalInstant(r.proposalOpensAt), closing=parsePncpProposalInstant(r.proposalClosesAt);
  const status=normalizeProcurementStatus(r.raw);
  // Positive evidence: this record was returned by the PNCP endpoint for open proposals.
  // Conflicting, missing or non-active source states are not accepted.
  const stateName=canon(r.raw.situacaoCompraNome);
  const active=["divulgada no pncp","recebendo propostas","recebimento de propostas","aberta para recebimento de propostas","aberta"];
  const id=r.raw.situacaoCompraId;
  return radarPncpIdentity(r) && r.title?.trim() && r.organizationName?.trim() && r.modalityCode &&
    active.includes(stateName) && (id===undefined || id===1) &&
    ["published","receiving_proposals","open"].includes(status) &&
    opening && closing && +opening<=+now && +now<+closing ? {opening,closing} : null;
}

export function noticeCriteria(n: RadarNotice, now: Date) {
  const modality = new Map([["dispensa eletronica",8],["dispensa",8],["pregao eletronico",6],["pregao presencial",7],["concorrencia eletronica",4],["concorrencia presencial",5]]).get(canon(n.modality));
  const num=/^(\d+)\/(20\d{2})$/.exec(n.procurementNumber ?? "");
  const proc=/^(\d+)\/(20\d{2})$/.exec(n.processNumber ?? "");
  const deadline=Date.parse(n.publishedProposalDeadline ?? "");
  // Amendments may change the original's scope/terms. Never create a new record from one.
  if (!modality || !num || !proc || num[2]!==proc[2] || !n.municipality ||
      !Number.isFinite(deadline) || deadline<=+now || isRadarChangeTitle(n.title) || /\b(cancelamento|resultado|homologacao|adjudicacao|fracassad[ao]|desert[ao])\b/.test(canon(n.title)) || !n.object) return null;
  return { modality, year:Number(num[2]), deadline, municipality:canon(n.municipality),
    p:numberForYear(num[1],Number(num[2])), proc:numberForYear(proc[1],Number(num[2])) };
}
export function matchNotice(n: RadarNotice, results: readonly ProcurementRecord[], now: Date) {
  const c=noticeCriteria(n,now);
  if (!c) return null;
  const matches=results.filter(r=>{
    const i=radarPncpIdentity(r);
    const unit=r.raw.unidadeOrgao as {ufSigla?:unknown;municipioNome?:unknown}|null;
    const window=publishablePncp(r,now);
    const issuer=canon(r.organizationName);
    return i && unit?.ufSigla==="MT" && canon(unit.municipioNome)===c.municipality &&
      ["municipio de "+c.municipality,"prefeitura municipal de "+c.municipality].includes(issuer) &&
      i.year===c.year && i.p===c.p && i.proc===c.proc && r.modalityCode===c.modality &&
      (!n.pncpControl || r.controlNumber===n.pncpControl) &&
      window && +window.closing===c.deadline;
  });
  return matches.length===1 ? matches[0] : null;
}

export async function publishRadarPncp(r: ProcurementRecord, context: {origin:"pncp"|"amm-mt"|LicitaSystemSource; url?:string; id?:string}) {
  const i=radarPncpIdentity(r), dates=publishablePncp(r,new Date());
  if (!i || !dates) return {status:"unconfirmed" as const};
  const db=getDb();
  return db.transaction(async tx => {
    await tx.execute(sql`set local lock_timeout='1500ms'`);
    await tx.execute(sql`set local statement_timeout='3000ms'`);
    const [source]=await tx.select({id:connectors.id}).from(connectors).where(and(eq(connectors.code,"pncp"),eq(connectors.enabled,true))).limit(1);
    if (!source) return {status:"unconfirmed" as const};
    const next=normalizeRecord({...r,proposalOpensAt:dates.opening.toISOString(),proposalClosesAt:dates.closing.toISOString()},source.id,"pncp");
    if (!next?.sourceUrl || !next.state || !next.municipality || !next.controlNumber) return {status:"unconfirmed" as const};
    // Exact PNCP identity first; also hold matching same-agency/process/notice
    // from another connector even when that connector didn't provide PNCP control.
    const [existing]=await tx.select({id:opportunities.id}).from(opportunities).where(or(
      eq(opportunities.controlNumber,next.controlNumber),
      and(eq(opportunities.connectorId,source.id),eq(opportunities.sourceKey,next.sourceKey)),
      and(eq(opportunities.agencyCnpj,i.cnpj),eq(opportunities.year,i.year),
        sql`ltrim(split_part(trim(${opportunities.procurementNumber}), '/', 1), '0') = ltrim(${i.p}, '0')`,
        sql`ltrim(split_part(trim(${opportunities.processNumber}), '/', 1), '0') = ltrim(${i.proc}, '0')`),
    )).limit(1);
    if (existing) return {status:"already_present" as const, opportunityId:existing.id};
    if (+dates.closing<=Date.now()) return {status:"unconfirmed" as const};
    const [created]=await tx.insert(opportunities).values({...next, rawData:{...next.rawData, radar:{...context,checkedAt:new Date().toISOString()}}})
      .onConflictDoNothing().returning({id:opportunities.id});
    if (!created) {
      const [winner]=await tx.select({id:opportunities.id}).from(opportunities)
        .where(eq(opportunities.controlNumber,next.controlNumber)).limit(1);
      return winner ? {status:"already_present" as const,opportunityId:winner.id} : {status:"unconfirmed" as const};
    }
    await tx.insert(auditLogs).values({action:"orberadar.opportunity.published",entityType:"opportunity",entityId:created.id,
      details:{origin:context.origin,publicationId:context.id??null,controlNumber:next.controlNumber}});
    return {status:"published" as const, opportunityId:created.id};
  });
}

type Publisher=typeof publishRadarPncp;
export type RadarPublication=Awaited<ReturnType<Publisher>>;
export async function fillRadarNotice(notice: RadarNotice, now: Date, timeoutMs: number, search=searchPncpOpen, publish:Publisher=publishRadarPncp,
  resolveMunicipality=resolveMtMunicipality): Promise<RadarPublication> {
  const c=noticeCriteria(notice,now);
  if (!c) return {status:"unconfirmed"};
  const scope=await resolveMunicipality(c.municipality, Math.min(3000, Math.ceil(timeoutMs/3)));
  if (!scope) return {status:"unconfirmed"};
  const pages=await search({...scope,codigoModalidadeContratacao:c.modality,
    dataFinal:calendar(new Date(c.deadline),1), tamanhoPagina:10,maxPages:2,timeoutMs:Math.max(1,Math.floor((timeoutMs-1800)/2)),maxRetries:0});
  const last=pages.at(-1);
  // The exact notice can't safely be chosen when the scoped response itself is incomplete.
  if (!last || last.metadata.totalPages===null || last.metadata.totalPages>last.metadata.page ||
      pages.some(p=>!p.items.length && p.metadata.page<last.metadata.totalPages!)) return {status:"unconfirmed"};
  const match=matchNotice(notice,pages.flatMap(p=>p.items),now);
  return match ? publish(match,{origin:"amm-mt",id:notice.publicationId,url:notice.url}) : {status:"unconfirmed"};
}
let mtCities: Map<string,string>|undefined;
async function resolveMtMunicipality(name:string,timeoutMs:number): Promise<{cnpj:string}|{uf:string;codigoMunicipioIbge:string}|undefined> {
  // Reuse verified municipal issuer CNPJs already seen in the existing catalog;
  // the live PNCP response still has to confirm every identifier independently.
  const known=await getDb().transaction(async tx=>{
    await tx.execute(sql`select set_config('statement_timeout', ${String(timeoutMs)}, true)`);
    return tx.selectDistinct({cnpj:opportunities.agencyCnpj}).from(opportunities).where(and(
      eq(opportunities.state,"MT"),sql`${opportunities.agencyCnpj} ~ '^[0-9]{14}$'`,
      sql`translate(lower(trim(${opportunities.municipality})), 'áàâãäéèêëíìîïóòôõöúùûüç', 'aaaaaeeeeiiiiooooouuuuc')=${name}`,
      sql`translate(lower(trim(${opportunities.agencyName})), 'áàâãäéèêëíìîïóòôõöúùûüç', 'aaaaaeeeeiiiiooooouuuuc')
        in (${"municipio de "+name},${"prefeitura municipal de "+name})`,
    )).limit(2);
  });
  if (known.length===1 && known[0].cnpj) return {cnpj:known[0].cnpj};
  if (!mtCities) {
    const response=await fetch("https://servicodados.ibge.gov.br/api/v1/localidades/estados/51/municipios",
      {signal:AbortSignal.timeout(timeoutMs),redirect:"error",headers:{Accept:"application/json"}});
    if (!response.ok) throw new Error("Catálogo oficial IBGE indisponível");
    const rows: unknown=await response.json();
    if (!Array.isArray(rows) || rows.length<100 || rows.length>200) throw new Error("Catálogo oficial IBGE incompleto");
    mtCities = new Map(rows.filter(x=>typeof x?.nome==="string" && /^51\d{5}$/.test(String(x.id))).map(x=>[canon(x.nome),String(x.id)]));
  }
  const code=mtCities.get(name);
  return code ? {uf:"MT",codigoMunicipioIbge:code} : undefined;
}

/** One extra, regional page per round. Advance only after processing the page;
 * the ordinary national collectors remain independent and unchanged. */
export async function sweepRadarPncp(now: Date, budgetMs: number) {
  const began=performance.now();
  const db=getDb();
  const modalities=[8,6,4,7,5];
  const modality=modalities[Math.floor(+now/21_600_000)%modalities.length];
  const [last]=await db.select({next:sql<string>`${auditLogs.details}->>'nextPage'`}).from(auditLogs)
    .where(and(eq(auditLogs.action,"orberadar.pncp.page"),eq(auditLogs.entityType,"connector"),eq(auditLogs.entityId,`pncp:MT:${modality}`)))
    .orderBy(sql`${auditLogs.createdAt} desc`).limit(1);
  const page=Math.max(1,Math.min(1000,Number(last?.next)||1));
  const [result]=await searchPncpOpen({uf:"MT",dataFinal:calendar(now,7),codigoModalidadeContratacao:modality,
    page,maxPages:1,tamanhoPagina:10,timeoutMs:Math.floor(budgetMs*0.55),maxRetries:0});
  if (!result) return null;
  if (!result.items.length && result.metadata.totalPages!==null && result.metadata.totalPages>=page) {
    throw new Error("Página intermediária do PNCP veio vazia");
  }
  let published=0, existing=0, checked=0;
  for (const r of result.items) {
    if (performance.now()-began>budgetMs-1900) break;
    const unit=r.raw.unidadeOrgao as {ufSigla?:unknown}|null;
    if (unit?.ufSigla==="MT" && r.modalityCode===modality && publishablePncp(r,now)) {
      const outcome=await publishRadarPncp(r,{origin:"pncp"});
      if (outcome.status==="published") published++;
      if (outcome.status==="already_present") existing++;
    }
    checked++;
  }
  const total=result.metadata.totalPages;
  const nextPage=checked<result.items.length ? page : total!==null && page<total && page<1000 ? page+1 : 1;
  const details={modality,region:"MT",page,nextPage,published,existing,checked,fetched:result.items.length,totalPages:total};
  await db.insert(auditLogs).values({action:"orberadar.pncp.page",entityType:"connector",entityId:`pncp:MT:${modality}`,details});
  return details;
}
