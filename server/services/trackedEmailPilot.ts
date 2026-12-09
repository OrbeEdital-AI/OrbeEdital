import { createHash } from "node:crypto";
import { and, asc, eq, gte, isNotNull, isNull, sql } from "drizzle-orm";
import { auditLogs, companyMembers, favorites, opportunities, users } from "../../drizzle/schema";
import { getDb } from "../db";
import { sendTransactionalEmail } from "./email";
import { getPlanUsageSummary } from "./planLimits";
import { isPilotEmail } from "./pilotRecipient";

export const TRACKED_EMAIL_ENTITY = "tracked_email_pilot";
export const TRACKED_EMAIL_QUEUED = "source.follow.email.queued";
const RESERVED = "source.follow.email.reserved";
const HOUR = 3_600_000;
const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const OPEN = new Set(["published", "open", "receiving_proposals"]);
const BLOCKED = new Set(["suspended", "annulled", "revoked"]);
const labels: Record<string, string> = {
  published: "Publicada", open: "Aberta", receiving_proposals: "Recebendo propostas",
  suspended: "Suspensa", annulled: "Anulada", revoked: "Revogada", closed: "Encerrada",
  judging: "Em julgamento", homologated: "Homologada", awarded: "Adjudicada",
};
const format = new Intl.DateTimeFormat("pt-BR", {
  timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short",
});
const time = (value: unknown) => typeof value === "string" && Number.isFinite(Date.parse(value)) ? new Date(value) : null;
const statusName = (value: unknown) => typeof value === "string" && Object.hasOwn(labels, value) ? labels[value] : "Não confirmada";
const dateName = (value: Date | null) => value ? `${format.format(value)} (Brasília)` : "Não confirmado";
const escape = (value: string) => value.replace(/[&<>"']/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"}[c]!));

export function trackedEmailConfig(env = process.env) {
  const mode = env.ORBE_TRACKED_EMAIL_PILOT_MODE;
  const userId = env.ORBE_RADAR_EMAIL_PILOT_USER_ID;
  return env.VERCEL_ENV === "production" && userId && UUID.test(userId) && (mode === "dry-run" || mode === "send")
    ? { mode, userId } : null;
}

export function officialTrackedEmailFields(
  change: { previousValues: Record<string, unknown>; newValues: Record<string, unknown> },
  fresh: { status: string | null; opening: Date | null; deadline: Date | null },
  now: Date,
) {
  const fields: Array<{ label: string; before: string; after: string }> = [];
  const beforeStatus = change.previousValues.status;
  const newStatus = fresh.status;
  const verifiedWindow = fresh.opening && fresh.deadline && +fresh.opening <= +now && +now < +fresh.deadline;
  const reopened = !!verifiedWindow && !!newStatus && OPEN.has(newStatus) &&
    (beforeStatus === "suspended" || beforeStatus === "closed");
  const blocked = !!newStatus && BLOCKED.has(newStatus) && beforeStatus !== newStatus && change.newValues.status === newStatus;
  if (blocked || reopened) fields.push({ label: "Situação", before: statusName(beforeStatus), after: reopened ? "Reaberta para propostas" : statusName(newStatus) });

  const oldDeadline = time(change.previousValues.proposalDeadline);
  const deadlineChanged = oldDeadline && fresh.deadline && +oldDeadline !== +fresh.deadline &&
    change.newValues.proposalDeadline === fresh.deadline.toISOString();
  if (deadlineChanged || (reopened && fresh.deadline)) {
    fields.push({ label: "Prazo para propostas", before: dateName(oldDeadline), after: dateName(fresh.deadline) });
  }
  return fields;
}

type Field = ReturnType<typeof officialTrackedEmailFields>[number];
type Alert = { id: string; title: string; agency: string | null; control: string; fields: Field[] };

export function trackedEmailMessage(alerts: Alert[]) {
  const subject = alerts.length === 1 ? "[Piloto OrbeEdital] Mudança em edital acompanhado"
    : `[Piloto OrbeEdital] ${alerts.length} atualizações de editais acompanhados`;
  const intro = alerts.length === 1 ? "O PNCP confirmou uma mudança em um edital que você acompanha."
    : "O PNCP confirmou mudanças nos editais que você acompanha.";
  const footer = "Confira os prazos e as condições na fonte oficial antes de agir. Este é um e-mail piloto do OrbeEdital.";
  const entries = alerts.map(alert => {
    const match = /^(\d{14})-1-0*([1-9]\d{0,11})\/(20\d{2}|2100)$/.exec(alert.control);
    if (!match) throw new Error("Invalid official control");
    const url = `https://pncp.gov.br/app/editais/${match[1]}/${match[3]}/${match[2]}`;
    return {
      text: [alert.title, alert.agency, ...alert.fields.map(field => `${field.label}\nAntes: ${field.before}\nAgora: ${field.after}`),
        `Consultar edital no PNCP: ${url}`].filter(Boolean).join("\n"),
      html: `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:0 0 16px;border:1px solid #dbe4ef;border-radius:12px"><tr><td style="padding:16px;overflow-wrap:anywhere">
        <h2 style="font-size:17px;line-height:1.45;color:#102b4e;margin:0 0 8px">${escape(alert.title)}</h2>
        ${alert.agency ? `<p style="margin:0 0 12px;color:#42556e">${escape(alert.agency)}</p>` : ""}
        ${alert.fields.map(field => `<p style="padding:10px 12px;background:#eef5ff;border-left:3px solid #235fa8;line-height:1.5;margin:0 0 12px"><strong>${escape(field.label)}</strong><br>Antes: ${escape(field.before)}<br><strong>Agora: ${escape(field.after)}</strong></p>`).join("")}
        <a href="${url}" style="display:inline-block;padding:12px 16px;background:#174e8b;color:#fff;border-radius:6px;font-weight:bold;text-decoration:none">Consultar edital no PNCP</a>
      </td></tr></table>`,
    };
  });
  return {
    subject,
    text: ["OrbeEdital | Acompanhamento de editais", intro, ...entries.map(entry => entry.text), footer].join("\n\n"),
    html: `<!doctype html><html lang="pt-BR"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(subject)}</title></head><body style="margin:0;background:#f2f6fb;font-family:Arial,Helvetica,sans-serif;color:#17263a">
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr><td align="center" style="padding:16px 10px"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:620px;background:#fff;border-radius:14px;border:1px solid #dbe4ef">
        <tr><td bgcolor="#102b4e" style="padding:24px;color:#fff;border-radius:13px 13px 0 0"><p style="margin:0 0 8px;font-weight:bold;color:#b9dcff;font-size:13px">ORBEEDITAL · PLANO PROFISSIONAL</p><h1 style="margin:0;font-size:23px">Mudança em edital acompanhado</h1></td></tr>
        <tr><td style="padding:16px"><p style="margin:0 0 16px;line-height:1.55">${escape(intro)}</p>${entries.map(entry => entry.html).join("")}<p style="margin:0;color:#46576c;line-height:1.5;font-size:13px">${escape(footer)}</p></td></tr>
      </table></td></tr></table></body></html>`,
    idempotencyKey: `tracked-pilot-${createHash("sha256").update(alerts.map(a => a.id).sort().join("|")).digest("hex")}`,
  };
}

export async function runTrackedEmailPilot(now = new Date(), send = sendTransactionalEmail) {
  const config = trackedEmailConfig();
  if (!config) return { status: "disabled", count: 0 };
  const db = getDb();
  const memberships = await db.select({ email: users.email, companyId: companyMembers.companyId })
    .from(users).innerJoin(companyMembers, eq(users.id, companyMembers.userId))
    .where(and(eq(users.id, config.userId), isNotNull(users.emailVerifiedAt), isNull(users.suspendedAt))).limit(2);
  const [owner] = memberships;
  if (memberships.length !== 1 || !owner || !isPilotEmail(owner.email)) return { status: "restricted", count: 0 };
  const access = await getPlanUsageSummary(config.userId);
  if (!access.hasSubscription || access.plan?.code !== "profissional") return { status: "restricted", count: 0 };

  const selected = await db.transaction(async tx => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${TRACKED_EMAIL_ENTITY}),hashtext(${config.userId}))`);
    const pending = await tx.select({ id: auditLogs.id, control: opportunities.controlNumber,
      title: opportunities.title, agency: opportunities.agencyName, details: auditLogs.details })
      .from(auditLogs)
      .innerJoin(favorites, and(eq(favorites.userId, config.userId),
        eq(sql`${favorites.opportunityId}::text`, auditLogs.entityId), sql`${favorites.createdAt} <= ${auditLogs.createdAt}`))
      .innerJoin(opportunities, eq(opportunities.id, favorites.opportunityId))
      .where(and(eq(auditLogs.actorUserId, config.userId), eq(auditLogs.entityType, TRACKED_EMAIL_ENTITY),
        eq(auditLogs.action, TRACKED_EMAIL_QUEUED), gte(auditLogs.createdAt, new Date(+now - 12 * HOUR)),
        sql`not exists (select 1 from audit_logs claimed where claimed.actor_user_id = ${config.userId}
          and claimed.entity_type = ${TRACKED_EMAIL_ENTITY} and claimed.action = ${RESERVED}
          and claimed.entity_id = ${auditLogs.id}::text)`))
      .orderBy(asc(auditLogs.createdAt), asc(auditLogs.id)).limit(16);
    const alerts: Alert[] = [];
    for (const row of pending) {
      if (!row.control || !/^(\d{14})-1-0*([1-9]\d{0,11})\/(20\d{2}|2100)$/.test(row.control) || row.details?.control !== row.control) continue;
      const candidate = row.details.fields;
      if (!Array.isArray(candidate) || !candidate.length || candidate.length > 2 ||
          !candidate.every(field => field && ["Situação", "Prazo para propostas"].includes(field.label) &&
            typeof field.before === "string" && typeof field.after === "string")) continue;
      alerts.push({ id: row.id, title: row.title, agency: row.agency, control: row.control, fields: candidate as Field[] });
      if (alerts.length === 4) break;
    }
    if (alerts.length && config.mode === "send") {
      await tx.insert(auditLogs).values(alerts.map(alert => ({
        actorUserId: config.userId, companyId: owner.companyId, action: RESERVED,
        entityType: TRACKED_EMAIL_ENTITY, entityId: alert.id,
      })));
    }
    return alerts;
  });
  if (!selected.length || config.mode === "dry-run") {
    return { status: config.mode === "dry-run" ? "dry_run" : "no_changes", count: selected.length };
  }
  try {
    await send({ to: owner.email, ...trackedEmailMessage(selected) });
  } catch {
    // Provider acceptance may be ambiguous. Never repeat a reserved event automatically.
    return { status: "delivery_unconfirmed", count: selected.length };
  }
  return { status: "accepted", count: selected.length };
}
