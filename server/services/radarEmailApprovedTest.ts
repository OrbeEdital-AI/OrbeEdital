import { createHash, timingSafeEqual } from "node:crypto";
import { and, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { auditLogs, users } from "../../drizzle/schema";
import { getDb } from "../db";
import { EmailDeliveryError, sendTransactionalEmail } from "./email";
import { messageFor, officialLink, proposalWindow } from "./radarEmailPilot";

const APPROVAL_HASH = "cb7805d3efcef0886d27a098ea89deda414e2fccebec219e6efbb122b8a55033";
const APPROVAL_END = Date.parse("2026-12-11T14:15:00Z");
const ACTION = "orbe_ai.radar_email.test_related_20261211";
const RESERVED = "orbe_ai.radar_email.reserved";
const ENTITY = "radar_email_pilot";
const TO = "bussinessstore20@gmail.com";
const approved = {"control_number":"02391654000119-1-000619/2026","title":"SOLICITAÇÃO DE AQUISIÇÃO DE 01 (UM) APARELHO DE TELEFONE CELULAR E 01 (UM) MICROFONE DE LAPELA SEM FIO.\nDESTINADO AO DEPARTAMENTO DE COMUNICAÇÃO.","agency_name":"MUNICIPIO DE SAO MIGUEL DO ARAGUAIA","municipality":"São Miguel do Araguaia","state":"GO","opening":"2026-12-10T09:16:20","deadline":"2026-12-16T09:00:00","item_number":"2","description":"MICROFONE DE LAPELA SEM FIO"};

export function isApprovedRelatedEmailRequest(method: string, authorization: string | undefined, now: Date, production: boolean) {
  if (!production || method !== "POST" || +now >= APPROVAL_END || !/^Bearer [a-f0-9]{64}$/.test(authorization ?? "")) return false;
  const digest = createHash("sha256").update(authorization!.slice(7)).digest();
  return timingSafeEqual(digest, Buffer.from(APPROVAL_HASH, "hex"));
}

export async function deliverApprovedRelatedEmail() {
  const now = new Date();
  const url = officialLink(approved.control_number);
  const deadline = proposalWindow(approved.opening, approved.deadline, now, true);
  if (+now >= APPROVAL_END || !url || !deadline) return { status: "expired" };
  const configuredRecipient = process.env.ORBE_RADAR_EMAIL_PILOT_USER_ID;
  if (!configuredRecipient || !/^[a-f0-9-]{36}$/i.test(configuredRecipient)) return { status: "recipient_unavailable" };
  const db = getDb();
  const [owner] = await db.select({ id: users.id }).from(users).where(and(
    eq(users.id, configuredRecipient), eq(users.email, TO), isNotNull(users.emailVerifiedAt), isNull(users.suspendedAt),
  )).limit(1);
  if (!owner) return { status: "recipient_unavailable" };
  const claimed = await db.transaction(async tx => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${ENTITY}),hashtext(${owner.id}))`);
    const [prior] = await tx.select({ id: auditLogs.id }).from(auditLogs).where(and(
      inArray(auditLogs.action, [ACTION, RESERVED]), eq(auditLogs.entityType, ENTITY),
      eq(auditLogs.entityId, approved.control_number), eq(auditLogs.actorUserId, owner.id),
    )).limit(1);
    if (prior) return false;
    await tx.insert(auditLogs).values([ACTION, RESERVED].map(action => ({
      action, actorUserId: owner.id, entityType: ENTITY, entityId: approved.control_number,
    })));
    return true;
  });
  if (!claimed) return { status: "already_reserved" };
  const record = (outcome: string, reason?: string) => db.insert(auditLogs).values({
    action: `${ACTION}.${outcome}`, actorUserId: owner.id, entityType: ENTITY, entityId: approved.control_number,
    details: reason ? { reason } : { count: 1, related: 1 },
  }).catch(() => undefined);
  const content = messageFor([{
    control: approved.control_number, url, title: approved.title, agency: approved.agency_name,
    municipality: approved.municipality, state: approved.state, deadline,
    evidence: { itemNumber: approved.item_number, description: approved.description, term: "microfone lapela sem fio" },
    related: { label: "Áudio portátil e amplificação", basis: "Área do perfil: amplificador de voz" },
  }], new Date("2026-12-11T13:15:00Z"), true);
  try {
    await sendTransactionalEmail({ ...content, to: TO, idempotencyKey: "orbe-radar-related-approved-test-20261211-01" });
  } catch (error) {
    await record("unconfirmed", error instanceof EmailDeliveryError ? error.code : "transport_failed");
    return { status: "unconfirmed" };
  }
  await record("accepted");
  return { status: "accepted" };
}
