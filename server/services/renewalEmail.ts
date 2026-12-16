import { createHash } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { auditLogs } from "../../drizzle/schema";
import { getDb } from "../db";
import { EmailDeliveryError, sendTransactionalEmail } from "./email";

const action = "billing.renewal_email.dispatch";
const entityType = "subscription_renewal_email";
const zone = "America/Sao_Paulo";
const billingUrl = "https://orbeedital.vercel.app/app/billing";
const hourBR = new Intl.DateTimeFormat("en-GB", { timeZone: zone, hour: "2-digit", hourCycle: "h23" });
const dateBR = new Intl.DateTimeFormat("pt-BR", { timeZone: zone, day: "2-digit", month: "2-digit", year: "numeric" });
type PlanCode = "essencial" | "profissional";

const planDetails = {
  essencial: { name: "Essencial", benefits: ["Busca de licitações no PNCP e no Compras.gov.br", "Favoritos e pesquisas salvas", "Acompanhamento de editais pelo portal"] },
  profissional: { name: "Profissional", benefits: ["Radar de licitações pelo perfil da sua empresa", "Busca assistida e análise de editais com IA", "Suporte prioritário pelo portal"] },
};

export function renewalReminderEnabled(env: NodeJS.ProcessEnv, now: Date) {
  const hour = Number(hourBR.format(now));
  return env.VERCEL_ENV === "production" && env.ORBE_RENEWAL_EMAIL_ENABLED !== "false" && hour >= 8 && hour < 21;
}

export function renewalEmailContents(code: PlanCode, expires: Date) {
  const { name, benefits } = planDetails[code];
  const date = dateBR.format(expires);
  const subject = `Seu plano ${name} vence em breve`;
  const intro = `Seu plano ${name} está vigente até ${date} (horário de Brasília). Para continuar usando o OrbeEdital sem interrupção, confira sua assinatura no portal.`;
  const footer = "Precisa de ajuda? Fale com a gente pelo suporte do OrbeEdital.";
  return {
    subject,
    text: ["OrbeEdital", subject, intro, "Ver minha assinatura: " + billingUrl, "O que seu plano inclui", ...benefits.map(x => "• " + x), footer].join("\n\n"),
    html: `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0;background:#f4f8fb;font-family:Arial,sans-serif;color:#1e293b"><table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr><td align="center" style="padding:20px 12px"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background:#fff;border:1px solid #e2e8f0;border-radius:14px"><tr><td style="padding:28px"><p style="font-weight:bold;letter-spacing:.05em;color:#087eaa">OrbeEdital</p><h1 style="font-size:25px;line-height:1.25;color:#102b4e;margin:16px 0">${subject}</h1><p style="font-size:15px;line-height:1.6">${intro.replace(date, "<strong>" + date + "</strong>")}</p><p style="margin:22px 0"><a href="${billingUrl}" style="display:inline-block;background:#102b4e;color:#fff;text-decoration:none;padding:13px 19px;font-weight:bold;border-radius:8px">Ver minha assinatura</a></p><h2 style="font-size:16px;color:#102b4e;margin:24px 0 8px">O que seu plano inclui</h2><ul style="padding-left:20px;font-size:14px;line-height:1.65">${benefits.map(x => `<li>${x}</li>`).join("")}</ul><p style="border-top:1px solid #e2e8f0;padding-top:16px;margin-top:22px;font-size:12px;color:#475569">${footer}</p></td></tr></table></td></tr></table></body></html>`,
  };
}

// Select the current paid plan first. Only then test the Pix method and deadline,
// so an older Pix subscription cannot shadow a newer card or different plan.
function candidates(now: Date, key?: string) {
  const instant = now.toISOString();
  return sql`
    with due as (
      select s.id, s.company_id, s.current_period_end, p.code,
             s.id::text || ':' || extract(epoch from s.current_period_end)::text as reserve_key
      from public.subscriptions s
      join public.plans p on p.id = s.plan_id
      where s.status = 'active' and p.active and p.code in ('essencial','profissional')
        and s.provider = 'mercadopago' and s.provider_subscription_id is null
        and s.current_period_end > ${instant}::timestamptz
        and (s.current_period_end at time zone ${zone})::date =
            (${instant}::timestamptz at time zone ${zone})::date + 3
        and exists (
          select 1 from public.payments pp where pp.subscription_id=s.id
            and pp.company_id=s.company_id and pp.provider='mercadopago'
            and pp.status='approved' and strpos(coalesce(pp.raw_status,''), '"pixQrCode"') > 0
        )
        and not exists (
          select 1 from public.subscriptions newer join public.plans np on np.id=newer.plan_id and np.active
          where newer.company_id=s.company_id and (newer.created_at,newer.id)>(s.created_at,s.id) and newer.status='active'
            and (newer.provider is distinct from 'mercadopago' or newer.current_period_end > ${instant}::timestamptz)
            and ((np.monthly_price_cents=0 and newer.provider='orbeedital') or exists (
              select 1 from public.payments npp where npp.subscription_id=newer.id and npp.status='approved'
            ))
        )
    )
    select d.reserve_key, d.company_id, d.current_period_end, d.code, o.id owner_id, o.email
    from due d cross join lateral (
      select u.id, u.email
      from public.company_members m join public.users u on u.id=m.user_id
      where m.company_id=d.company_id and m.member_role='owner' and u.email_verified_at is not null
        and u.suspended_at is null and u.email ~ '^[^[:space:],;@<>]+@[^[:space:],;@<>]+[.][^[:space:],;@<>]+$'
      order by m.created_at, u.id limit 1
    ) o
    where not exists (
      select 1 from public.audit_logs a
      where a.entity_type=${entityType} and a.entity_id=d.reserve_key and a.action=${action}
    )
    ${key ? sql`and d.reserve_key=${key}` : sql``}
    order by d.current_period_end, d.id limit 5
  `;
}

type Target = { reserve_key: string; company_id: string; current_period_end: Date | string; code: PlanCode; owner_id: string; email: string };

export async function dispatchRenewalEmails(now = new Date()) {
  if (!renewalReminderEnabled(process.env, now)) return { status: "disabled_or_outside_hours" };
  const db = getDb();
  const { rows } = await db.execute<Target>(candidates(now));
  let accepted = 0, unconfirmed = 0;
  for (const row of rows) {
    // One concurrent winner per subscription and period; the rule is checked
    // again after the lock so a newly renewed/cancelled term cannot be reserved.
    const claim = await db.transaction(async tx => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${entityType}),hashtext(${row.reserve_key}))`);
      const [target] = (await tx.execute<Target>(candidates(new Date(), row.reserve_key))).rows;
      if (!target) return null;
      const [reserved] = await tx.insert(auditLogs).values({
        action, entityType, entityId: target.reserve_key, actorUserId: target.owner_id, companyId: target.company_id,
        details: { state: "reserved" },
      }).returning({ id: auditLogs.id });
      return { target, id: reserved.id };
    });
    if (!claim) continue;
    const { target, id } = claim;
    let details: { state: string; reason?: string };
    try {
      await sendTransactionalEmail({
        ...renewalEmailContents(target.code, new Date(target.current_period_end)),
        to: target.email,
        idempotencyKey: "orbe-renewal-" + createHash("sha256").update(target.reserve_key).digest("hex"),
      });
      details = { state: "accepted" };
      accepted++;
    } catch (error) {
      // If SMTP times out after accepting the message, a retry could duplicate it.
      // Preserve the reservation and record the outcome without any address or content.
      details = { state: "unconfirmed", reason: error instanceof EmailDeliveryError ? error.code : "transport_failed" };
      unconfirmed++;
    }
    await db.update(auditLogs).set({ details }).where(eq(auditLogs.id, id));
  }
  return { status: "checked", selected: rows.length, accepted, unconfirmed };
}
