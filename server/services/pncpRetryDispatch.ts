import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import type { Request } from "express";
import { auditLogs, connectors } from "../../drizzle/schema";
import { getDb } from "../db";
import { syncConnector } from "./ingestion";
import { runPncpRetryPlan, type PncpRetryPlan } from "./pncpScheduled";

const retryUrl = "https://orbeedital.vercel.app/api/scheduled/sync?task=pncp-retry";
const pending = "pncpFastRetry";
const secret = () => process.env.SUPABASE_CRON_SECRET?.trim();
const production = () => process.env.VERCEL_ENV === "production";
const hmac = (token: string, key: string) =>
  createHmac("sha256", key).update(`orbeedital:pncp-fast-retry:v1:${token}`).digest("hex");

export function verifyPncpRetryCallback(token: unknown, signature: unknown, key: string | undefined): token is string {
  return Boolean(key && typeof token === "string" && /^[a-f0-9-]{36}$/.test(token) &&
    typeof signature === "string" && /^[a-f0-9]{64}$/.test(signature) &&
    timingSafeEqual(Buffer.from(signature, "hex"), Buffer.from(hmac(token, key), "hex")));
}

export function authenticatedPncpRetry(req: Request) {
  const token = req.body?.token;
  return production() && req.method === "POST" && verifyPncpRetryCallback(token, req.headers["x-orbe-pncp-retry"], secret())
    ? token as string : null;
}

export async function deliverPncpRetry(
  token: string,
  signature: string,
  send: typeof fetch = fetch,
) {
  try {
    const response = await send(retryUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-orbe-pncp-retry": signature },
      body: JSON.stringify({ token }), signal: AbortSignal.timeout(5_000), redirect: "error",
    });
    if (!response.ok) return false;
    const body = await response.json() as { status?: string };
    return body.status === "retry_accepted" || body.status === "retry_ignored";
  } catch {
    return false;
  }
}

export async function queuePncpRetry(plan: PncpRetryPlan) {
  const key = secret();
  if (!production() || !key || !plan.batches.length) return false;
  const token = randomUUID();
  const signature = hmac(token, key);
  const db = getDb();
  const rows = await db.update(connectors).set({
    configuration: sql`coalesce(${connectors.configuration}, '{}'::jsonb) || jsonb_build_object(${pending}::text, ${JSON.stringify({
      token, plan, expiresAt: Date.now() + 300_000,
    })}::jsonb)`,
  }).where(and(eq(connectors.code, "pncp"), eq(connectors.enabled, true))).returning({ id: connectors.id });
  if (rows.length !== 1) return false;
  // The marker is committed before dispatch. Prefer a short app-to-app request;
  // pg_net remains a fallback if the receiver cannot acknowledge it.
  if (!await deliverPncpRetry(token, signature)) {
    await db.execute(sql`select net.http_post(
      url := ${retryUrl},
      headers := ${JSON.stringify({ "Content-Type": "application/json", "x-orbe-pncp-retry": signature })}::jsonb,
      body := ${JSON.stringify({ token })}::jsonb, timeout_milliseconds := 170000)`);
  }
  return true;
}

export async function claimPncpRetry(token: string) {
  const started = performance.now();
  const db = getDb();
  const marker = sql`(${connectors.configuration}->${pending}::text)`;
  const match = and(eq(connectors.code, "pncp"), eq(connectors.enabled, true), sql`(${marker}->>'token') = ${token}`);
  // Duplicate callbacks cannot acquire the same work, even across isolates.
  const [claimed] = await db.update(connectors).set({
    configuration: sql`jsonb_set(${connectors.configuration}, ARRAY[${pending}::text, 'claimed'], 'true'::jsonb)`,
  }).where(and(match, sql`${marker}->>'claimed' IS NULL AND (${marker}->>'expiresAt')::bigint > ${Date.now()}`))
    .returning({ configuration: connectors.configuration });
  if (!claimed) return null;
  return async () => {
    const configuration = claimed.configuration as Record<string, unknown>;
    const plan = (configuration[pending] as { plan: PncpRetryPlan }).plan;
    const result = await runPncpRetryPlan(plan, configuration, syncConnector, () => 148_000 - (performance.now() - started));
    const errors = Object.values(result.errors);
    // Merge only the scheduler fields so concurrent admin settings are never overwritten.
    const patch = Object.fromEntries(["publicationModalityIndex", "pncpPublicationRetry", "pncpOpenBatches", "pncpScheduledHealth"]
      .map(key => [key, result.configuration[key]]));
    const status = errors.length ? (errors.length === 3 ? "failed" : "partial") : "completed";
    await db.transaction(async tx => {
      const rows = await tx.update(connectors).set({
        configuration: sql`(${connectors.configuration} - ${pending}::text) || ${JSON.stringify(patch)}::jsonb`,
        status: errors.length ? "error" : "active",
        lastError: errors.length ? `PNCP: ${errors.join("; ")}`.slice(0, 240) : null,
        updatedAt: new Date(),
      }).where(match).returning({ id: connectors.id });
      if (rows.length === 1) {
        await tx.insert(auditLogs).values({
          action: "source.schedule.pncp.retry", entityType: "connector", entityId: "pncp",
          details: { status, errors: result.errors, attempts: result.runs.map(run => run.status === "completed"
            ? { lane: run.lane, status: run.status, runId: run.result.runId, fetched: run.result.fetched,
                inserted: run.result.inserted, updated: run.result.updated }
            : { lane: run.lane, status: run.status, error: run.error }) },
        });
      }
    });
    return { status };
  };
}
