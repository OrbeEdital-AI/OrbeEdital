import { createHash } from "node:crypto";
import { and, desc, eq, gt, gte, inArray, isNotNull, isNull, lte, or, sql } from "drizzle-orm";
import { auditLogs, companyMembers, companyProfiles, connectors, opportunities, opportunityItems, users } from "../../drizzle/schema";
import { getDb } from "../db";
import { parsePncpProposalInstant } from "./ingestion";
import { getPlanUsageSummary } from "./planLimits";
import { sendTransactionalEmail } from "./email";

const DAY = 86400000;
const ZONE = "America/Sao_Paulo";
const PILOT_DIGEST = "1e961293f90b2bdf7658c2e075b7cea0093f2ae8d3b38d78c65f3b0287959ae0";
const ENTITY = "radar_email_pilot";
const RESERVED = "orbe_ai.radar_email.reserved";
const CONTROL = /^(\d{14})-1-(\d{6,})\/(\d{4})$/;
const MAIN_SOURCES = ["pncp","compras.gov.br"];
export const isPilotEmail = (email: string) => createHash("sha256").update(email.trim().toLowerCase()).digest("hex") === PILOT_DIGEST;

const normalize = (value: string) => value.toLowerCase().normalize("NFD").replace(/\p{M}/gu,"").replace(/[^a-z0-9]+/g," ").trim();
const generic = new Set(["material","materiais","equipamento","equipamentos","produto","produtos","servico","servicos","diversos","geral","publico","publica","tecnologia","educacao"]);
const stops = new Set(["a","o","e","de","da","do","das","dos","para","com","em"]);
const phrase = (value: string) => normalize(value).split(" ").filter(token=>token && !stops.has(token)).map(token=>token.length>4 && /[aeo]s$/.test(token) ? token.slice(0,-1):token).join(" ");
export const profileTerms = (values: string[]) => [...new Set(values.map(phrase))].filter(value => {
  const tokens = value.split(" ");
  return tokens.length >= 2 && tokens.some(token => /[a-z]{3}/.test(token) && !generic.has(token));
}).slice(0,60);

export function itemEvidence(item: {itemNumber: string | null; description: string}, terms: string[]) {
  const text = ` ${phrase(item.description)} `;
  const term = terms.find(term => text.includes(` ${term} `));
  if (!term) return null;
  // Retain the actual line instead of quoting an AI-generated summary.
  const description = item.description.replace(/\s+/g," ").trim();
  if (description.length > 480) return null; // Do not claim evidence visible in a truncated excerpt.
  return {term, description, itemNumber:item.itemNumber};
}

export function officialLink(control: string) {
  const match = CONTROL.exec(control);
  if (!match) return null;
  return `https://pncp.gov.br/app/editais/${match[1]}/${match[3]}/${Number(match[2])}`;
}

export function proposalWindow(openValue: string | null, endValue: string | null, now: Date, daily: boolean) {
  const opening = parsePncpProposalInstant(openValue);
  const deadline = parsePncpProposalInstant(endValue);
  return opening && deadline && +opening<=+now && +deadline>+now && (daily || +deadline<=+now+DAY) ? deadline : null;
}

export function eligibleRound(runs: Array<Record<string,unknown>>) {
  return MAIN_SOURCES.every(source => {
    const row = runs.find(run => run.source === source);
    return row?.status === "completed" && row.partial !== true;
  });
}

type Match = {control: string; title: string; agency: string | null; municipality: string | null; state: string | null; deadline: Date; url: string; evidence: NonNullable<ReturnType<typeof itemEvidence>>};
const esc = (value:string) => value.replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]!));
const hour = (date:Date) => Number(new Intl.DateTimeFormat("en-GB",{timeZone:ZONE,hour:"2-digit",hourCycle:"h23"}).format(date));
const dayKey = (date:Date) => new Intl.DateTimeFormat("sv-SE",{timeZone:ZONE,year:"numeric",month:"2-digit",day:"2-digit"}).format(date);
const deadlineText = (date:Date) => new Intl.DateTimeFormat("pt-BR",{timeZone:ZONE,dateStyle:"short",timeStyle:"short"}).format(date);
export function messageFor(matches: Match[], now: Date, daily: boolean) {
  const subject = daily ? "[Piloto OrbeEdital] Resumo do Radar Profissional" : "[Piloto OrbeEdital] Oportunidades que encerram em menos de 24 horas";
  const intro = "Teste exclusivo do Radar Profissional. Confirme o prazo e as condições na fonte oficial antes de participar.";
  const intro2 = "Seleção das oportunidades recentes com item encontrado pelo Radar. Não representa uma conferência de todos os editais do país.";
  const lines = (match: Match) => [
    match.title,
    [match.agency,[match.municipality,match.state].filter(Boolean).join("/")].filter(Boolean).join(" · "),
    `Compatibilidade: ${match.evidence.term}`,
    `Item ${match.evidence.itemNumber || "sem numeração informada"}: ${match.evidence.description}`,
    `Prazo: ${deadlineText(match.deadline)} (Brasília)`,
  ].filter(Boolean);
  return {subject,
    text:[intro,...matches.map(m=>[...lines(m),m.url].join("\n")),intro2].join("\n\n"),
    html:`<main lang="pt-BR"><h1>${esc(subject)}</h1><p>${esc(intro)}</p><ol>${matches.map(m=>`<li><p>${lines(m).map(esc).join("<br>")}<br><a href="${esc(m.url)}">Conferir no PNCP</a></p></li>`).join("")}</ol><p>${esc(intro2)}</p></main>`,
    idempotencyKey:`radar-pilot-${dayKey(now)}-${createHash("sha256").update(matches.map(m=>m.control).sort().join("|")).digest("hex")}`,
  };
}

export async function pilotMatches(userId: string, now: Date, daily: boolean) {
  const db = getDb();
  const rows = await db.select({id:users.id,email:users.email,companyId:companyMembers.companyId,profile:companyProfiles})
    .from(users).innerJoin(companyMembers,eq(users.id,companyMembers.userId))
    .leftJoin(companyProfiles,eq(companyProfiles.companyId,companyMembers.companyId))
    .where(and(eq(users.id,userId),isNotNull(users.emailVerifiedAt),isNull(users.suspendedAt))).limit(2);
  const [owner] = rows;
  if (rows.length!==1 || !owner?.profile || !isPilotEmail(owner.email)) return null;
  const usage = await getPlanUsageSummary(owner.id);
  if (!usage.hasSubscription || usage.plan?.code!=="profissional") return null;
  const {profile} = owner;
  const terms = profileTerms([...profile.products,...profile.services,...profile.keywords]);
  if (!terms.length) return {owner,matches:[]};
  const states = profile.servedStates.map(s=>s.toUpperCase()).filter(s=>/^[A-Z]{2}$/.test(s));
  const cities = profile.servedMunicipalities.map(normalize).filter(s=>s && !["todos","todas","todos os municipios"].includes(s));
  const candidates = await db.select({id:opportunities.id,control:opportunities.controlNumber,title:opportunities.title,agency:opportunities.agencyName,municipality:opportunities.municipality,state:opportunities.state,openingRaw:sql<string|null>`coalesce(${opportunities.rawData}->'raw'->>'dataAberturaProposta',${opportunities.rawData}->'raw'->>'dataAberturaPropostaPncp')`,
    deadlineRaw:sql<string|null>`coalesce(${opportunities.rawData}->'raw'->>'dataEncerramentoProposta',${opportunities.rawData}->'raw'->>'dataEncerramentoPropostaPncp')`})
    .from(opportunities).innerJoin(connectors,eq(connectors.id,opportunities.connectorId))
    .where(and(eq(connectors.enabled,true),inArray(connectors.code,MAIN_SOURCES),
      inArray(opportunities.status,["published","open","receiving_proposals"]), isNotNull(opportunities.controlNumber),
      gt(opportunities.proposalDeadline,new Date(+now-10800000)),
      lte(opportunities.openingDate,new Date(+now+10800000)),
      daily ? undefined : lte(opportunities.proposalDeadline,new Date(+now+DAY+10800000)),
      gte(opportunities.createdAt,new Date(+now-2*DAY)),
      gte(opportunities.lastSyncedAt,new Date(+now-DAY)),
      states.length ? inArray(opportunities.state,states) : undefined,
      profile.minimumValue ? gte(opportunities.estimatedValue,profile.minimumValue) : undefined,
      profile.maximumValue ? lte(opportunities.estimatedValue,profile.maximumValue) : undefined))
    .orderBy(desc(opportunities.createdAt),opportunities.id).limit(1200);
  const eligible = candidates.filter(row=>!cities.length || cities.includes(normalize(row.municipality??"")));
  const matched: Match[] = [];
  for (let i=0;i<eligible.length;i+=150) {
    const batch=eligible.slice(i,i+150);
    const items=await db.select({id:opportunityItems.opportunityId,itemNumber:opportunityItems.itemNumber,description:opportunityItems.description})
      .from(opportunityItems).where(inArray(opportunityItems.opportunityId,batch.map(row=>row.id)))
      .orderBy(opportunityItems.opportunityId,opportunityItems.itemNumber,opportunityItems.id).limit(20000);
    const evidence = new Map<string,NonNullable<ReturnType<typeof itemEvidence>>>();
    for (const item of items) {
      if (evidence.has(item.id)) continue;
      const match = itemEvidence(item,terms);
      if(match) evidence.set(item.id,match);
    }
    for(const row of batch) {
      const proof=evidence.get(row.id);
      const url=row.control && officialLink(row.control);
      const deadline=proposalWindow(row.openingRaw,row.deadlineRaw,now,daily);
      if(proof && row.control && deadline && url) matched.push({
        control:row.control,title:row.title,agency:row.agency,municipality:row.municipality,state:row.state,deadline,url,evidence:proof,
      });
    }
  }
  return {owner,matches:matched.sort((a,b)=>+a.deadline-+b.deadline)};
}

export async function runRadarEmailPilot(runs: Array<Record<string,unknown>>, now: Date = new Date()) {
  const mode = process.env.ORBE_RADAR_EMAIL_PILOT_MODE;
  const userId = process.env.ORBE_RADAR_EMAIL_PILOT_USER_ID;
  if ((mode!=="dry-run" && mode!=="send") || !userId || !/^[a-f0-9-]{36}$/i.test(userId) || process.env.VERCEL_ENV !== "production") return {status:"disabled"};
  if (!eligibleRound(runs)) return {status:"partial_collection"};
  const daily = hour(now)===9;
  const result = await pilotMatches(userId,now,daily);
  if (!result) return {status:"restricted"};
  const {owner,matches}=result;
  if (mode==="dry-run" || !matches.length) return {status:mode==="dry-run"?"dry_run":"no_matches",matches:matches.length};
  const db = getDb();
  // PostgreSQL serializes reservation for this pilot. Reserve before SMTP to avoid
  // duplicate mail if a concurrent cron runs or provider acceptance is ambiguous.
  const selected = await db.transaction(async tx=>{
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${ENTITY}),hashtext(${owner.id}))`);
    const seen=await tx.select({control:auditLogs.entityId}).from(auditLogs).where(and(
      eq(auditLogs.actorUserId,owner.id),eq(auditLogs.action,RESERVED),
      eq(auditLogs.entityType,ENTITY),inArray(auditLogs.entityId,matches.map(m=>m.control))));
    const sent = new Set(seen.map(r=>r.control));
    const fresh = new Map<string,Match>();
    for (const match of matches) {
      if (!sent.has(match.control) && !fresh.has(match.control)) fresh.set(match.control,match);
      if (fresh.size===8) break;
    }
    const batch = [...fresh.values()];
    if(batch.length) await tx.insert(auditLogs).values(batch.map(m=>({
      actorUserId:owner.id,companyId:owner.companyId,action:RESERVED,entityType:ENTITY,entityId:m.control,
    })));
    return batch;
  });
  if (!selected.length) return {status:"already_reserved"};
  const message=messageFor(selected,now,daily);
  try {
    await sendTransactionalEmail({to:owner.email,...message});
  } catch {
    await db.insert(auditLogs).values({actorUserId:owner.id,companyId:owner.companyId,action:"orbe_ai.radar_email.delivery_unconfirmed",entityType:ENTITY,details:{count:selected.length}}).catch(()=>undefined);
    return {status:"delivery_unconfirmed"};
  }
  await db.insert(auditLogs).values({actorUserId:owner.id,companyId:owner.companyId,action:"orbe_ai.radar_email.accepted",entityType:ENTITY,details:{count:selected.length}}).catch(()=>undefined);
  return {status:"accepted",count:selected.length};
}
