import { createHash, timingSafeEqual } from "node:crypto";
import { and, eq, isNotNull, isNull, sql } from "drizzle-orm";
import { auditLogs, users } from "../../drizzle/schema";
import { getDb } from "../db";
import { EmailDeliveryError, sendTransactionalEmail } from "./email";

const action = "subscription.renewal_email.approved_test_20261215";
const entity = "subscription_email_pilot";
const deadline = Date.parse("2026-12-15T15:00:00Z");
const hash = (input: string) => createHash("sha256").update(input).digest();

export function isApprovedRenewalTest(method: string, authorization: string | undefined, now: Date, production: boolean) {
  if (!production || method !== "POST" || +now >= deadline || !/^Bearer [a-f0-9]{64}$/.test(authorization ?? "")) return false;
  return timingSafeEqual(hash(authorization!.slice(7)), Buffer.from("9cc1d47c895bdc155b4822b5a669109723ed9fd7bc73a3372649d83a10123736", "hex"));
}

export function renewalTestMessage() {
  const subject = "[Teste] Seu plano Profissional vence em breve";
  const url = "https://orbeedital.vercel.app/app/billing";
  const intro = "Seu plano Profissional está vigente até 18/12/2026 (horário de Brasília). Para continuar usando o OrbeEdital sem interrupção, confira sua assinatura no portal.";
  const benefits = ["Radar de licitações pelo perfil da sua empresa", "Busca assistida e análise de editais com IA", "Suporte prioritário pelo portal"];
  const footer = "Precisa de ajuda? Fale com a gente pelo suporte do OrbeEdital.";
  const example = "Prévia de teste: a data é ilustrativa. Nenhuma cobrança foi gerada.";
  return { subject,
    text: ["OrbeEdital", "Seu plano Profissional vence em breve", example, intro, "Ver minha assinatura: " + url, "O que seu plano inclui", ...benefits.map(x => "• " + x), footer].join("\n\n"),
    html: `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0;background:#f4f8fb;font-family:Arial,sans-serif;color:#1e293b"><table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr><td align="center" style="padding:20px 12px"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background:#fff;border:1px solid #e2e8f0;border-radius:14px"><tr><td style="padding:28px"><p style="font-weight:bold;letter-spacing:.05em;color:#087eaa">OrbeEdital</p><p style="font-size:12px;color:#475569">${example}</p><h1 style="font-size:25px;line-height:1.25;color:#102b4e;margin:16px 0">Seu plano Profissional vence em breve</h1><p style="font-size:15px;line-height:1.6">${intro.replace("18/12/2026", "<strong>18/12/2026</strong>")}</p><p style="margin:22px 0"><a href="${url}" style="display:inline-block;background:#102b4e;color:#fff;text-decoration:none;padding:13px 19px;font-weight:bold;border-radius:8px">Ver minha assinatura</a></p><h2 style="font-size:16px;color:#102b4e;margin:24px 0 8px">O que seu plano inclui</h2><ul style="padding-left:20px;font-size:14px;line-height:1.65">${benefits.map(x => `<li>${x}</li>`).join("")}</ul><p style="border-top:1px solid #e2e8f0;padding-top:16px;margin-top:22px;font-size:12px;color:#475569">${footer}</p></td></tr></table></td></tr></table></body></html>`,
  };
}

export async function deliverApprovedRenewalTest() {
  if (Date.now() >= deadline) return { status: "expired" };
  const userId = process.env.ORBE_RADAR_EMAIL_PILOT_USER_ID;
  if (!userId || !/^[a-f0-9-]{36}$/i.test(userId)) return { status: "recipient_unavailable" };
  const db = getDb();
  const [owner] = await db.select({ id: users.id, email: users.email }).from(users).where(and(
    eq(users.id, userId), isNotNull(users.emailVerifiedAt), isNull(users.suspendedAt),
  )).limit(1);
  if (!owner || hash(owner.email.trim().toLowerCase()).toString("hex") !== "1e961293f90b2bdf7658c2e075b7cea0093f2ae8d3b38d78c65f3b0287959ae0") return { status: "recipient_unavailable" };
  const reserved = await db.transaction(async tx => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${action}),hashtext(${owner.id}))`);
    const [prior] = await tx.select({ id: auditLogs.id }).from(auditLogs).where(and(eq(auditLogs.action, action), eq(auditLogs.actorUserId, owner.id))).limit(1);
    if (prior) return false;
    await tx.insert(auditLogs).values({ action, actorUserId: owner.id, entityType: entity, entityId: owner.id });
    return true;
  });
  if (!reserved) return { status: "already_reserved" };
  try {
    await sendTransactionalEmail({ ...renewalTestMessage(), to: owner.email, idempotencyKey: "orbe-approved-renewal-email-test-20261215" });
  } catch (error) {
    await db.insert(auditLogs).values({ action: action + ".unconfirmed", actorUserId: owner.id, entityType: entity, entityId: owner.id, details: { reason: error instanceof EmailDeliveryError ? error.code : "transport_failed" } }).catch(() => undefined);
    return { status: "unconfirmed" };
  }
  await db.insert(auditLogs).values({ action: action + ".accepted", actorUserId: owner.id, entityType: entity, entityId: owner.id }).catch(() => undefined);
  return { status: "accepted" };
}
