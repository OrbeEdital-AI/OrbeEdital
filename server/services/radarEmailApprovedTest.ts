import { timingSafeEqual, createHash } from "node:crypto";
import { and, eq, isNotNull, isNull, sql } from "drizzle-orm";
import { auditLogs, users } from "../../drizzle/schema";
import { getDb } from "../db";
import { EmailDeliveryError, sendTransactionalEmail } from "./email";

const APPROVAL_HASH = "a6c97ba06d1aa455297a9fae8365b949253596c7b03094222b0d95e09c1447d2";
const APPROVAL_END = Date.parse("2026-12-09T21:00:00Z");
const ACTION = "orbe_ai.radar_email.test_once";
const ENTITY = "radar_email_pilot";
const CONTROL = "46377800000127-1-000035/2027";
const TO = "bussinessstore20@gmail.com";
export function isApprovedTestRequest(method:string, authorization:string|undefined, now:Date, production:boolean) {
  if (!production || method!=="POST" || +now>=APPROVAL_END || !/^Bearer [a-f0-9]{64}$/.test(authorization??"")) return false;
  const digest=createHash("sha256").update(authorization!.slice(7)).digest();
  return timingSafeEqual(digest,Buffer.from(APPROVAL_HASH,"hex"));
}

export async function deliverApprovedRadarEmail() {
  const db = getDb();
  const [owner] = await db.select({ id:users.id }).from(users).where(and(eq(users.email,TO),isNotNull(users.emailVerifiedAt),isNull(users.suspendedAt))).limit(1);
  if (!owner) return {status:"recipient_unavailable"};
  const claimed = await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${ACTION}),hashtext(${owner.id}))`);
    const [prior] = await tx.select({ id:auditLogs.id }).from(auditLogs).where(and(eq(auditLogs.action,ACTION),eq(auditLogs.entityType,ENTITY),eq(auditLogs.entityId,CONTROL),eq(auditLogs.actorUserId,owner.id))).limit(1);
    if (prior) return false;
    await tx.insert(auditLogs).values({action:ACTION,actorUserId:owner.id,entityType:ENTITY,entityId:CONTROL});
    return true;
  });
  if (!claimed) return {status:"already_reserved"};
  const audit = (outcome:string, reason?:string) => db.insert(auditLogs).values({action:`${ACTION}.${outcome}`,actorUserId:owner.id,entityType:ENTITY,entityId:CONTROL,details:reason ? {reason}:{}});
  try {
    await sendTransactionalEmail({
      to:TO,
      subject:"[Piloto OrbeEdital] Resumo do Radar Profissional",
      html:'<main lang="pt-BR"><p>Teste exclusivo do Radar Profissional.</p><p><strong>Cabine acústica · item 1</strong><br>Secretaria da Segurança Pública de São Paulo · São Paulo/SP<br>Prazo informado na base oficial: <strong>21/12/2026 às 09h, horário de Brasília</strong>.<br><a href="https://pncp.gov.br/app/editais/46377800000127/2027/35">Conferir o edital no PNCP</a></p><p>Confirme o prazo e as condições na fonte oficial antes de participar.</p></main>',
      text:"Teste exclusivo do Radar Profissional.\n\nCabine acústica · item 1\nSecretaria da Segurança Pública de São Paulo · São Paulo/SP\nPrazo informado na base oficial: 21/12/2026 às 09h, horário de Brasília.\nConferir o edital no PNCP: https://pncp.gov.br/app/editais/46377800000127/2027/35\n\nConfirme o prazo e as condições na fonte oficial antes de participar.",
      idempotencyKey:"orbe-radar-email-test-20261209",
    });
  } catch(error) {
    const code=error instanceof EmailDeliveryError ? error.code : "transport_failed";
    await audit("unconfirmed",code).catch(()=>undefined);
    return {status:"unconfirmed",code};
  }
  await audit("accepted").catch(()=>undefined);
  return {status:"accepted"};
}
