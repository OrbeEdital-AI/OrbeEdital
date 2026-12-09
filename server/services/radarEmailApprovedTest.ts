import { timingSafeEqual, createHash } from "node:crypto";
import { and, eq, isNotNull, isNull, sql } from "drizzle-orm";
import { auditLogs, users } from "../../drizzle/schema";
import { messageFor, officialLink } from "./radarEmailPilot";
import { getDb } from "../db";
import { EmailDeliveryError, sendTransactionalEmail } from "./email";

const APPROVAL_HASH = "07edc58a4c3a3d527978d2e7740cbb7bda7ccf17be68901ea8d8c65301a08874";
const APPROVAL_END = Date.parse("2026-12-09T21:00:00Z");
const ACTION = "orbe_ai.radar_email.test_professional_layout";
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
    const message=messageFor([{
      control:CONTROL, url:officialLink(CONTROL)!,
      title:"Aquisição de equipamentos técnicos e sistemas tecnológicos para auditório",
      agency:"Secretaria da Segurança Pública de São Paulo", municipality:"São Paulo", state:"SP",
      deadline:new Date("2026-12-21T12:00:00Z"),
      evidence:{itemNumber:"1",description:"Cabine acústica em MDF laminado, com absorvente acústico e LED, para locução, gravação e tradução.",term:"cabine acustica"},
    }],new Date("2026-12-09T18:32:00Z"),true);
    await sendTransactionalEmail({...message,to:TO,idempotencyKey:"orbe-radar-email-layout-test-20261209"});
  } catch(error) {
    const code=error instanceof EmailDeliveryError ? error.code : "transport_failed";
    await audit("unconfirmed",code).catch(()=>undefined);
    return {status:"unconfirmed",code};
  }
  await audit("accepted").catch(()=>undefined);
  return {status:"accepted"};
}
