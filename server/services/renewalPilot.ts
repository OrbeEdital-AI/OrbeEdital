import { createHash } from "node:crypto";
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { companyMembers, payments, plans, subscriptions, users } from "../../drizzle/schema";
import { eligibleReminder, labelForRenewalDate, reminderUrl, simulateRenewal, type ManualRenewal } from "../../shared/renewalPilot";
import { getDb } from "../db";

export type PilotAccount = { id: string; email: string; emailVerifiedAt: Date | null; suspendedAt?: Date | null };

export function isPilotAccount(user: PilotAccount, env = process.env) {
  return env.VERCEL_ENV !== "production" && env.ORBE_RENEWAL_PILOT === "simulation"
    && env.ORBE_RENEWAL_PILOT_USER_ID === user.id && !!user.emailVerifiedAt && !user.suspendedAt
    && createHash("sha256").update(user.email.trim().toLowerCase()).digest("hex") === env.ORBE_RENEWAL_PILOT_EMAIL_HASH;
}

async function findManualPix(userId: string): Promise<ManualRenewal | null> {
  // Read the same newest active paid subscription used by the portal, not an older Pix plan.
  const [s] = await getDb().select({
    subscriptionId: subscriptions.id, planName: plans.name, planCode: plans.code, interval: subscriptions.billingInterval,
    currentPeriodEnd: subscriptions.currentPeriodEnd, provider: subscriptions.provider, recurringId: subscriptions.providerSubscriptionId,
    monthly: plans.monthlyPriceCents, annual: plans.annualPriceCents, role: companyMembers.memberRole,
  }).from(companyMembers)
    .innerJoin(subscriptions, eq(subscriptions.companyId, companyMembers.companyId))
    .innerJoin(plans, eq(plans.id, subscriptions.planId))
    .where(and(eq(companyMembers.userId, userId), eq(subscriptions.status, "active"), eq(plans.active, true), sql`exists (
      select 1 from ${payments} where ${payments.subscriptionId} = ${subscriptions.id} and ${payments.status} = 'approved'
    )`)).orderBy(desc(subscriptions.createdAt)).limit(1);
  if (!s || s.role !== "owner" || s.provider !== "mercadopago" || s.recurringId || !s.currentPeriodEnd ||
      !Number.isFinite(+s.currentPeriodEnd) || (s.planCode !== "essencial" && s.planCode !== "profissional")) return null;
  const [payment] = await getDb().select({ rawStatus: payments.rawStatus }).from(payments)
    .where(and(eq(payments.subscriptionId, s.subscriptionId), eq(payments.status, "approved"), eq(payments.provider, "mercadopago")))
    .orderBy(desc(payments.createdAt)).limit(1);
  try {
    const raw = JSON.parse(payment?.rawStatus ?? "null");
    if (typeof raw?.pixQrCode !== "string" || !raw.pixQrCode.trim()) return null;
  } catch { return null; }
  const amountCents = s.interval === "annual" ? s.annual : s.monthly;
  if (!Number.isSafeInteger(amountCents) || amountCents <= 0) return null;
  return { subscriptionId: s.subscriptionId, planName: s.planName, planCode: s.planCode,
    interval: s.interval, currentPeriodEnd: s.currentPeriodEnd, amountCents };
}

export async function getRenewalPreview(user: PilotAccount, now = new Date()) {
  if (!isPilotAccount(user)) return null;
  const plan = await findManualPix(user.id);
  return plan ? simulateRenewal(plan, now) : null;
}

const escape = (s: string) => s.replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[c] ?? c);

export function renewalMessage(plan: ManualRenewal) {
  const date = labelForRenewalDate(plan.currentPeriodEnd);
  const subject = `Seu plano ${plan.planName} vence em breve`;
  const intro = `Seu plano ${plan.planName} está vigente até ${date} (horário de Brasília). Para continuar usando o OrbeEdital sem interrupção, confira sua assinatura no portal.`;
  const benefits = plan.planCode === "profissional" ? ["Radar de licitações pelo perfil da sua empresa", "Busca assistida e análise de editais com IA", "Suporte prioritário pelo portal"] : ["Busca de licitações no PNCP e no Compras.gov.br", "Favoritos e pesquisas salvas", "Acompanhamento de editais pelo portal"];
  const footer = "Precisa de ajuda? Fale com a gente pelo suporte do OrbeEdital.";
  return { subject,
    text: ["OrbeEdital", subject, intro, "Ver minha assinatura: " + reminderUrl, "O que seu plano inclui", ...benefits.map(x => "• " + x), footer].join("\n\n"),
    html: `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0;background:#f4f8fb;font-family:Arial,sans-serif;color:#1e293b"><table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr><td align="center" style="padding:20px 12px"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background:#fff;border:1px solid #e2e8f0;border-radius:14px"><tr><td style="padding:28px"><p style="font-weight:bold;color:#087eaa">OrbeEdital</p><h1 style="font-size:25px;color:#102b4e">${escape(subject)}</h1><p style="font-size:15px;line-height:1.6">${escape(intro).replace(date, "<strong>" + date + "</strong>")}</p><p style="margin:22px 0"><a href="${reminderUrl}" style="display:inline-block;background:#102b4e;color:#fff;text-decoration:none;padding:13px 19px;font-weight:bold;border-radius:8px">Ver minha assinatura</a></p><h2 style="font-size:16px;color:#102b4e">O que seu plano inclui</h2><ul style="padding-left:20px;font-size:14px;line-height:1.65">${benefits.map(x => "<li>" + escape(x) + "</li>").join("")}</ul><p style="border-top:1px solid #e2e8f0;padding-top:16px;font-size:12px;color:#475569">${footer}</p></td></tr></table></td></tr></table></body></html>`,
  };
}

export function evaluateReminder(plan: ManualRenewal | null, now: Date, seen: Set<string>) {
  if (!plan || !eligibleReminder(plan.currentPeriodEnd, now)) return { status: "not_due" as const };
  const key = `renewal:${plan.subscriptionId}:${plan.currentPeriodEnd.toISOString()}:3`;
  if (seen.has(key)) return { status: "already_simulated" as const };
  seen.add(key);
  return { status: "simulated" as const, key, message: renewalMessage(plan) };
}

// This runner has no email transport, checkout, or writes. The scheduler simulation calls it repeatedly.
export async function dryRunRenewalReminder(now: Date, seen: Set<string>) {
  const userId = process.env.ORBE_RENEWAL_PILOT_USER_ID;
  if (!userId || process.env.VERCEL_ENV === "production" || process.env.ORBE_RENEWAL_PILOT !== "simulation") return { status: "disabled" as const };
  const [user] = await getDb().select({ id: users.id, email: users.email, emailVerifiedAt: users.emailVerifiedAt })
    .from(users).where(and(eq(users.id, userId), isNull(users.suspendedAt))).limit(1);
  if (!user || !isPilotAccount(user)) return { status: "disabled" as const };
  return evaluateReminder(await findManualPix(user.id), now, seen);
}
