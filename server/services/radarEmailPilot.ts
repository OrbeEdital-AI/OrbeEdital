import { createHash } from "node:crypto";
import { and, desc, eq, gt, gte, inArray, isNotNull, isNull, lte, or, sql } from "drizzle-orm";
import { auditLogs, companyMembers, companyProfiles, connectors, opportunities, opportunityItems, users } from "../../drizzle/schema";
import { getDb } from "../db";
import { parsePncpProposalInstant } from "./ingestion";
import { getPlanUsageSummary } from "./planLimits";
import { sendTransactionalEmail } from "./email";
import { isPilotEmail } from "./pilotRecipient";
import { radarEmailLock, radarEmailOptedOut, radarUnsubscribeUrl } from "./radarEmailPreferences";
import { normalize, phrase, relatedFamiliesFor, relatedItemEvidence } from "./radarEmailRelated";

const DAY = 86400000;
const ZONE = "America/Sao_Paulo";
const ENTITY = radarEmailLock;
const RESERVED = "orbe_ai.radar_email.reserved";
const ROUND_RESERVED = "orbe_ai.radar_email.round_reserved";
const CONTROL = /^(\d{14})-1-(\d{6,})\/(\d{4})$/;
const MAIN_SOURCES = ["pncp","compras.gov.br"];
export { isPilotEmail };

const generic = new Set(["material","materiais","equipamento","equipamentos","produto","produtos","servico","servicos","diversos","geral","publico","publica","tecnologia","educacao"]);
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

type Match = {control: string; title: string; agency: string | null; municipality: string | null; state: string | null; deadline: Date; url: string; evidence: NonNullable<ReturnType<typeof itemEvidence>>; related?: {label: string; basis: string}};
const esc = (value:string) => value.replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]!));
const hour = (date:Date) => Number(new Intl.DateTimeFormat("en-GB",{timeZone:ZONE,hour:"2-digit",hourCycle:"h23"}).format(date));
const dayKey = (date:Date) => new Intl.DateTimeFormat("sv-SE",{timeZone:ZONE,year:"numeric",month:"2-digit",day:"2-digit"}).format(date);
export const roundKey = (date:Date) => `${dayKey(date)}T${String(hour(date)).padStart(2,"0")}`;
const deadlineText = (date:Date) => new Intl.DateTimeFormat("pt-BR",{timeZone:ZONE,dateStyle:"short",timeStyle:"short"}).format(date);
function compactItemName(description: string) {
  const flat = description.replace(/\s+/g," ").trim();
  const short = flat.length > 105 ? flat.slice(0,105).replace(/\s+\S*$/,"") + "…" : flat;
  const cased = short === short.toLocaleUpperCase("pt-BR") ? short.toLocaleLowerCase("pt-BR") : short;
  return cased.replace(/^./u, ch => ch.toLocaleUpperCase("pt-BR"));
}
export function messageFor(matches: Match[], now: Date, daily: boolean, unsubscribeUrl?: string) {
  const direct = matches.filter(match => !match.related);
  const related = matches.filter(match => match.related);
  const directLabel = direct.length === 1 ? "1 oportunidade compatível" : `${direct.length} oportunidades compatíveis`;
  const relatedLabel = related.length === 1 ? "1 sugestão relacionada" : `${related.length} sugestões relacionadas`;
  const countLabel = [direct.length ? directLabel : "", related.length ? relatedLabel : ""].filter(Boolean).join(" e ");
  const heading = daily ? "Radar de oportunidades" : "Prazos nas próximas 24 horas";
  const subject = `[Piloto OrbeEdital] ${daily ? "Radar Profissional" : "Prazo próximo"} | ${countLabel}`;
  const displayDate = new Intl.DateTimeFormat("pt-BR",{timeZone:ZONE,dateStyle:"short"}).format(now);
  const footer = "Confira o objeto, o prazo e os requisitos no edital oficial.";
  const group = (title: string, list: Match[]) => {
    if (!list.length) return { text: "", html: "" };
    const cards = [...list].sort((a,b)=>+a.deadline-+b.deadline).map(m=>{
      const name = compactItemName(m.evidence.description) || compactItemName(m.title);
      const location = [m.municipality,m.state].filter(Boolean).join("/") || m.agency || "";
      const deadline = `Até ${deadlineText(m.deadline)} (Brasília)`;
      const urgent = +m.deadline > +now && +m.deadline - +now <= DAY;
      const why = m.related?.basis.replace(/^Área do perfil: /,"Relacionado a ").replace(/^Setores do perfil: /,"Relacionado aos seus setores: ");
      const itemLabel = m.evidence.itemNumber ? `Item ${m.evidence.itemNumber}` : "";
      const url = officialLink(m.control);
      return {
        text: [urgent ? "ENCERRA EM ATÉ 24 HORAS" : "",[itemLabel,name].filter(Boolean).join(": "),
          [location, deadline].filter(Boolean).join(" · "),why ? `${why}.` : "", url ? `Ver edital no PNCP: ${url}` : ""].filter(Boolean).join("\n"),
        html: `<tr><td style="border-bottom:1px solid #dce5ee;padding:13px 0 16px;overflow-wrap:anywhere">
          ${urgent ? '<p style="font-size:12px;color:#8b3d0e;font-weight:bold;margin:0 0 5px">ENCERRA EM ATÉ 24 HORAS</p>' : ""}
          <h3 style="font-size:17px;line-height:1.35;margin:0 0 5px;color:#102b4e">${esc(name)}</h3>
          <p style="font-size:14px;line-height:1.48;margin:0;color:#42556e">${esc([location,itemLabel].filter(Boolean).join(" · "))}<br><strong>${esc(deadline)}</strong></p>
          ${why ? `<p style="font-size:13px;line-height:1.45;margin:6px 0;color:#42556e">${esc(why)}.</p>` : ""}
          ${url ? `<p style="margin:9px 0 0"><a href="${esc(url)}" style="font-size:14px;color:#164e86;font-weight:bold">Ver edital no PNCP</a></p>` : ""}
        </td></tr>`,
      };
    });
    return {
      text: `${title}\n\n${cards.map(card=>card.text).join("\n\n")}`,
      html: `<tr><td style="padding:17px 0 0"><h2 style="font-size:15px;margin:0;color:#102b4e">${esc(title)}</h2>
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0">${cards.map(card=>card.html).join("")}</table></td></tr>`,
    };
  };
  const hits = group("Compatíveis com seu perfil",direct);
  const suggestions = group("Também pode interessar",related);
  const unsubscribe = unsubscribeUrl?.startsWith("https://orbeedital.vercel.app/api/email/radar/cancelar?t=") ? unsubscribeUrl : null;
  const optout = unsubscribe ? `Cancelar inscrição nos e-mails do Radar: ${unsubscribe}` : "";
  return {
    subject,
    text: [`OrbeEdital | ${heading} · ${displayDate}\n${countLabel}`,hits.text,suggestions.text,footer,optout].filter(Boolean).join("\n\n"),
    html: `<!doctype html><html lang="pt-BR"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(subject)}</title></head>
      <body style="margin:0;background:#fff;color:#17263a;font-family:Arial,Helvetica,sans-serif">
        <div style="display:none;max-height:0;overflow:hidden;mso-hide:all">${esc(countLabel)}</div>
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="width:100%;max-width:540px">
          <tr><td style="padding:16px">
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
              <tr><td bgcolor="#102b4e" style="padding:16px 18px;color:#fff;border-radius:9px;text-align:left">
                <p style="font-size:11px;font-weight:bold;margin:0 0 5px;color:#c9e1fa">ORBEEDITAL · RADAR PROFISSIONAL</p>
                <h1 style="font-size:21px;margin:0 0 5px;line-height:1.3">${esc(heading)}</h1>
                <p style="font-size:13px;margin:0;color:#e1eefb">${esc(countLabel)} · ${esc(displayDate)}</p>
              </td></tr>
              ${hits.html}${suggestions.html}
              <tr><td style="padding:16px 0 0;color:#42556e;font-size:13px;line-height:1.5;text-align:left">
                <p style="margin:0 0 9px">${esc(footer)}</p>
                ${unsubscribe ? `<a href="${esc(unsubscribe)}" style="display:inline-block;padding:8px 12px;border:1px solid #b9cbe0;border-radius:6px;color:#164e86;text-decoration:underline;font-weight:bold">Cancelar inscrição</a>` : ""}
              </td></tr>
            </table>
          </td></tr>
        </table>
      </body></html>`,
    idempotencyKey: `radar-pilot-${dayKey(now)}-${createHash("sha256").update(matches.map(m=>m.control).sort().join("|")).digest("hex")}`,
  };
}

export async function pilotMatches(userId: string, now: Date, daily: boolean, includeRelated = false) {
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
  const capabilities = [...profile.products,...profile.services,...profile.keywords];
  const terms = profileTerms(capabilities);
  const families = includeRelated ? relatedFamiliesFor(profile.segments, capabilities) : [];
  if (!terms.length && !families.length) return {owner,matches:[]};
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
    const suggest = new Map<string,NonNullable<ReturnType<typeof relatedItemEvidence>>>();
    for (const item of items) {
      if (evidence.has(item.id)) continue;
      const match = terms.length ? itemEvidence(item,terms) : null;
      if (match) evidence.set(item.id,match);
      else if (families.length && !suggest.has(item.id)) {
        const related = relatedItemEvidence(item,families,terms);
        if (related) suggest.set(item.id,related);
      }
    }
    for(const row of batch) {
      const exact = evidence.get(row.id);
      const suggestion = exact ? undefined : suggest.get(row.id);
      const proof = exact ?? suggestion;
      const url=row.control && officialLink(row.control);
      const deadline=proposalWindow(row.openingRaw,row.deadlineRaw,now,daily);
      if(proof && row.control && deadline && url) matched.push({
        control:row.control,title:row.title,agency:row.agency,municipality:row.municipality,state:row.state,deadline,url,evidence:proof,related:suggestion?.related,
      });
    }
  }
  return {owner,matches:matched.sort((a,b)=>+a.deadline-+b.deadline)};
}

export function selectRadarEmailBatch(matches: Match[], sent: ReadonlySet<string>) {
  const fresh = new Map<string,Match>();
  let suggestions = 0;
  for (const match of [...matches].sort((a,b)=>Number(Boolean(a.related))-Number(Boolean(b.related)) || +a.deadline-+b.deadline)) {
    if (sent.has(match.control) || fresh.has(match.control) || (match.related && suggestions >= 2)) continue;
    fresh.set(match.control,match);
    if (match.related) suggestions++;
    if (fresh.size===8) break;
  }
  return [...fresh.values()];
}

export async function runRadarEmailPilot(runs: Array<Record<string,unknown>>, now: Date = new Date()) {
  const mode = process.env.ORBE_RADAR_EMAIL_PILOT_MODE;
  const userId = process.env.ORBE_RADAR_EMAIL_PILOT_USER_ID;
  if ((mode!=="dry-run" && mode!=="send") || !userId || !/^[a-f0-9-]{36}$/i.test(userId) || process.env.VERCEL_ENV !== "production") return {status:"disabled"};
  if (!eligibleRound(runs)) return {status:"partial_collection"};
  const round = roundKey(now);
  if (await radarEmailOptedOut(userId)) return {status:"unsubscribed"};
  // Leave the new email section off until the pilot owner approves the wording.
  const result = await pilotMatches(userId,now,true,process.env.ORBE_RADAR_EMAIL_RELATED_PILOT === "enabled");
  if (!result) return {status:"restricted"};
  const {owner,matches}=result;
  if (mode==="dry-run" || !matches.length) return {status:mode==="dry-run"?"dry_run":"no_matches",matches:matches.length,related:matches.filter(match=>match.related).length};
  const unsubscribeUrl = radarUnsubscribeUrl(owner.id);
  if (!unsubscribeUrl) return {status:"preferences_unavailable"};
  const db = getDb();
  let canceledAtReservation = false;
  // PostgreSQL serializes reservation for this pilot. Reserve before SMTP to avoid
  // duplicate mail if a concurrent cron runs or provider acceptance is ambiguous.
  const selected = await db.transaction(async tx=>{
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${ENTITY}),hashtext(${owner.id}))`);
    if (await radarEmailOptedOut(owner.id,tx)) { canceledAtReservation = true; return []; }
    const [roundAlreadyClaimed] = await tx.select({id:auditLogs.id}).from(auditLogs).where(and(
      eq(auditLogs.actorUserId,owner.id),eq(auditLogs.action,ROUND_RESERVED),
      eq(auditLogs.entityType,ENTITY),eq(auditLogs.entityId,round))).limit(1);
    if (roundAlreadyClaimed) return [];
    const seen=await tx.select({control:auditLogs.entityId}).from(auditLogs).where(and(
      eq(auditLogs.actorUserId,owner.id),inArray(auditLogs.action,[RESERVED,"orbe_ai.radar_email.test_professional_layout.accepted"]),
      eq(auditLogs.entityType,ENTITY),inArray(auditLogs.entityId,matches.map(m=>m.control))));
    const batch = selectRadarEmailBatch(matches,new Set(seen.flatMap(r=>r.control ? [r.control] : [])));
    if(batch.length) await tx.insert(auditLogs).values([
      {actorUserId:owner.id,companyId:owner.companyId,action:ROUND_RESERVED,entityType:ENTITY,entityId:round},
      ...batch.map(m=>({actorUserId:owner.id,companyId:owner.companyId,action:RESERVED,entityType:ENTITY,entityId:m.control})),
    ]);
    return batch;
  });
  if (!selected.length) return {status:canceledAtReservation ? "unsubscribed" : "already_reserved"};
  if (await radarEmailOptedOut(owner.id)) return {status:"unsubscribed"};
  const message=messageFor(selected,now,true,unsubscribeUrl);
  try {
    await sendTransactionalEmail({to:owner.email,...message});
  } catch {
    await db.insert(auditLogs).values({actorUserId:owner.id,companyId:owner.companyId,action:"orbe_ai.radar_email.delivery_unconfirmed",entityType:ENTITY,details:{count:selected.length}}).catch(()=>undefined);
    return {status:"delivery_unconfirmed"};
  }
  await db.insert(auditLogs).values({actorUserId:owner.id,companyId:owner.companyId,action:"orbe_ai.radar_email.accepted",entityType:ENTITY,details:{count:selected.length,related:selected.filter(match=>match.related).length}}).catch(()=>undefined);
  return {status:"accepted",count:selected.length,related:selected.filter(match=>match.related).length};
}
