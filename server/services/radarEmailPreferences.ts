import { createHmac, timingSafeEqual } from "node:crypto";
import type { Express, Response } from "express";
import { eq, sql } from "drizzle-orm";
import { globalSettings, users } from "../../drizzle/schema";
import { getDb } from "../db";

export const radarEmailLock = "radar_email_pilot";
export const radarEmailUnsubscribePath = "/api/email/radar/cancelar";
const origin = "https://orbeedital.vercel.app";
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const preferenceKey = (userId: string) => `radar_email_optout:v1:${userId}`;
const signingKey = () => process.env.ORBE_RADAR_EMAIL_PREFERENCES_SECRET?.trim();
const scopedDigest = (userId: string, key: string) =>
  createHmac("sha256", key).update(`orbeedital:radar-email:unsubscribe:v1:${userId}`).digest();
export function makeRadarUnsubscribeToken(userId: string, key: string | undefined = signingKey()) {
  if (!key || key.length < 32 || !uuid.test(userId)) return null;
  return `v1.${userId}.${scopedDigest(userId, key).toString("base64url")}`;
}
export function radarUnsubscribeUrl(userId: string) {
  const token = makeRadarUnsubscribeToken(userId);
  return token ? `${origin}${radarEmailUnsubscribePath}?t=${token}` : null;
}
export function readRadarUnsubscribeToken(token: unknown, key: string | undefined = signingKey()) {
  if (typeof token !== "string" || !key || key.length < 32) return null;
  const match = /^v1\.([0-9a-f-]{36})\.([A-Za-z0-9_-]{43})$/i.exec(token);
  if (!match || !uuid.test(match[1])) return null;
  const provided = Buffer.from(match[2], "base64url");
  if (provided.length !== 32 || provided.toString("base64url") !== match[2]) return null;
  return timingSafeEqual(scopedDigest(match[1], key), provided) ? match[1] : null;
}

export async function radarEmailOptedOut(userId: string, db: Pick<ReturnType<typeof getDb>, "select"> = getDb()) {
  const [row] = await db.select({ key: globalSettings.key }).from(globalSettings)
    .where(eq(globalSettings.key,preferenceKey(userId))).limit(1);
  return Boolean(row);
}

export async function cancelRadarEmail(userId: string) {
  return getDb().transaction(async tx => {
    // Serialize a cancellation with the existing automatic send reservation.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${radarEmailLock}),hashtext(${userId}))`);
    const [user] = await tx.select({id:users.id}).from(users).where(eq(users.id,userId)).limit(1);
    if (!user) return false;
    await tx.insert(globalSettings).values({ key: preferenceKey(userId), value: { optedOut: true } }).onConflictDoNothing();
    return true;
  });
}

function page(res: Response, status: number, heading: string, description: string, form = "") {
  res.set({
    "Cache-Control": "no-store",
    "Referrer-Policy": "no-referrer",
    "X-Robots-Tag": "noindex, nofollow",
    "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  });
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.statusCode = status;
  res.end(`<!doctype html><html lang="pt-BR"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${heading} | OrbeEdital</title>
<style>body{background:#f5f7fb;color:#17304d;font:16px/1.55 Arial,sans-serif;margin:0;padding:24px}main{background:white;border:1px solid #dee7f0;border-radius:14px;margin:36px auto;padding:clamp(20px,5vw,32px);max-width:460px}h1{font-size:24px;line-height:1.2}button{background:#153b68;color:white;border:0;border-radius:7px;padding:12px 16px;font:600 15px Arial,sans-serif;cursor:pointer}button:focus-visible{outline:3px solid #0e7796;outline-offset:3px}</style></head>
<body><main><p><strong>OrbeEdital</strong></p><h1>${heading}</h1><p>${description}</p>${form}</main></body></html>`);
}

export function registerRadarEmailUnsubscribe(app: Express, dependencies = {
  verify: readRadarUnsubscribeToken,
  save: cancelRadarEmail,
}) {
  app.get(radarEmailUnsubscribePath, (req, res) => {
    const token = req.query.t;
    if (typeof token !== "string" || !dependencies.verify(token)) {
      return page(res, 400, "Link inválido", "Abra o link de cancelamento que está no seu e-mail do Radar.");
    }
    // The verified alphabet is safe to embed. GET never changes preferences.
    const safeToken = /^v1\.[0-9a-f-]{36}\.[A-Za-z0-9_-]{43}$/i.test(token) ? token : "";
    return page(res, 200, "Parar de receber e-mails do Radar?",
      "Isso desativa apenas os e-mails de oportunidades do Radar. Seu plano, sua conta e os alertas de editais acompanhados continuam como estão.",
      `<form method="post" action="${radarEmailUnsubscribePath}"><input type="hidden" name="token" value="${safeToken}"><input type="hidden" name="confirm" value="1"><button type="submit">Cancelar inscrição</button></form>`);
  });
  app.post(radarEmailUnsubscribePath, async (req, res) => {
    const userId = req.body?.confirm === "1" ? dependencies.verify(req.body?.token) : null;
    if (!userId) return page(res, 400, "Não foi possível cancelar", "Abra o link no seu e-mail do Radar e confirme o cancelamento.");
    try {
      if (!await dependencies.save(userId)) return page(res, 400, "Link inválido", "Não foi possível localizar a inscrição desse aviso.");
      return page(res, 200, "Inscrição cancelada", "Você não receberá novos e-mails de oportunidades do Radar. Seu plano e os outros avisos não mudaram.");
    } catch {
      return page(res, 503, "Não foi possível salvar agora", "Nenhuma confirmação foi registrada. Volte ao e-mail e tente novamente.");
    }
  });
}
