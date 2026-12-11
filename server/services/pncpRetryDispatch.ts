import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import type { Request } from "express";
import { auditLogs, connectors } from "../../drizzle/schema";
import { getDb } from "../db";
import { syncConnector } from "./ingestion";
import { isTransientPncpError, runPncpRetryPlan, type PncpRetryPlan } from "./pncpScheduled";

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

const minute = 60_000;
const roundMs = 6 * 60 * minute;
const leaseMs = 3 * minute;
export const pncpRetryLimit = 5;
const summaryKey = "pncpRecoverySummary";

type PendingRetry = { token: string; plan: PncpRetryPlan; expiresAt: number; availableAt: number; attempts: number; queuedAt: number };

export function recoveryWindow(now: number) {
  return (Math.floor(now / roundMs) + 1) * roundMs - 10 * minute;
}

export function nextPncpRecovery(plan: PncpRetryPlan, errors: PncpRetryPlan["errors"], attempts: number, now: number, expiry: number) {
  const batches = plan.batches.filter(batch => !!errors[batch.lane] && isTransientPncpError(errors[batch.lane]!));
  const availableAt = now + (5 * 2 ** Math.max(0, attempts - 1)) * minute;
  return { plan: { batches, errors }, availableAt,
    shouldRetry: batches.length > 0 && attempts < pncpRetryLimit && availableAt < expiry };
}

export async function stagePncpRetry(plan: PncpRetryPlan) {
  if (!production() || !secret() || !plan.batches.length) return null;
  const now = Date.now();
  const token = randomUUID();
  const work = { version: 2, token, plan, expiresAt: recoveryWindow(now), availableAt: now, attempts: 0, queuedAt: now };
  const rows = await getDb().update(connectors).set({
    configuration: sql`coalesce(${connectors.configuration}, '{}'::jsonb) || jsonb_build_object(${pending}::text, ${JSON.stringify(work)}::jsonb,
      ${summaryKey}::text, ${JSON.stringify({ status: "queued", availableAt: now, queuedAt: now, expiresAt: work.expiresAt, attempts: 0, remaining: Object.keys(plan.errors).length })}::jsonb)`,
  }).where(and(eq(connectors.code, "pncp"), eq(connectors.enabled, true))).returning({ id: connectors.id });
  return rows.length === 1 ? token : null;
}

export async function dispatchPncpRetry(token: string) {
  const key = secret();
  if (!production() || !key) return false;
  // The independent five-minute dispatch remains available if this fast path fails.
  return deliverPncpRetry(token, hmac(token, key));
}

export async function claimPncpRetry(token: string) {
  const started = performance.now();
  const now = Date.now();
  if (now >= recoveryWindow(now)) return null; // Protect the upcoming regular round.
  const db = getDb();
  const leaseId = randomUUID();
  const marker = sql`(${connectors.configuration}->${pending}::text)`;
  const match = and(eq(connectors.code, "pncp"), eq(connectors.enabled, true), sql`(${marker}->>'token') = ${token}`);
  const eligible = sql`${marker}->>'version' = '2' AND (${marker}->>'availableAt')::bigint <= ${now}
    AND (${marker}->>'expiresAt')::bigint > ${now} AND (${marker}->>'attempts')::int < ${pncpRetryLimit}
    AND coalesce((${marker}->>'leaseUntil')::bigint, 0) <= ${now}`;
  // Atomic per-source lease. Claiming counts as an attempt even if the worker is interrupted.
  const [claimed] = await db.update(connectors).set({
    configuration: sql`${connectors.configuration} || jsonb_build_object(
      ${pending}::text, ${marker} || jsonb_build_object('leaseUntil', ${now + leaseMs}::bigint, 'leaseId', ${leaseId}::text,
        'attempts', (${marker}->>'attempts')::int + 1),
      ${summaryKey}::text, coalesce(${connectors.configuration}->${summaryKey}::text, '{}'::jsonb) ||
        jsonb_build_object('status', 'running', 'attempts', (${marker}->>'attempts')::int + 1,
          'leaseUntil', ${now + leaseMs}::bigint, 'checkedAt', ${now}::bigint))`,
  }).where(and(match, eligible)).returning({ configuration: connectors.configuration });
  if (!claimed) return null;
  return async () => {
    const configuration = claimed.configuration as Record<string, unknown>;
    const work = configuration[pending] as PendingRetry;
    const result = await runPncpRetryPlan(work.plan, configuration, syncConnector, () => 148_000 - (performance.now() - started));
    const errors = Object.values(result.errors);
    const finished = Date.now();
    const next = nextPncpRecovery(work.plan, result.errors, work.attempts, finished, work.expiresAt);
    const status = errors.length ? (errors.length === 3 ? "failed" : "partial") : "completed";
    const summary = { queuedAt: work.queuedAt, checkedAt: finished, expiresAt: work.expiresAt, attempts: work.attempts,
      status: next.shouldRetry ? "waiting" : errors.length ? "unresolved" : "recovered",
      remaining: Object.keys(result.errors).length,
      ...(next.shouldRetry ? { availableAt: next.availableAt } : {}),
    };
    const patch = Object.fromEntries(["publicationModalityIndex", "pncpPublicationRetry", "pncpOpenBatches", "pncpScheduledHealth"]
      .map(key => [key, result.configuration[key]]));
    const pendingPatch = next.shouldRetry ? { [pending]: {
      version: 2, token, queuedAt: work.queuedAt, attempts: work.attempts, expiresAt: work.expiresAt,
      plan: next.plan, availableAt: next.availableAt,
    } } : {};
    await db.transaction(async tx => {
      const rows = await tx.update(connectors).set({
        configuration: sql`(${connectors.configuration} - ${pending}::text) || ${JSON.stringify({
          ...patch, ...pendingPatch, [summaryKey]: summary,
        })}::jsonb`,
        status: errors.length ? "error" : "active",
        lastError: errors.length ? `PNCP: ${errors.join("; ")}`.slice(0, 240) : null,
        updatedAt: new Date(),
      }).where(and(match, sql`${marker}->>'leaseId' = ${leaseId} AND (${marker}->>'leaseUntil')::bigint > ${finished}`))
        .returning({ id: connectors.id });
      if (rows.length === 1) {
        await tx.insert(auditLogs).values({
          action: "source.schedule.pncp.retry", entityType: "connector", entityId: "pncp",
          details: { status, errors: result.errors, attempt: work.attempts,
            ...(next.shouldRetry ? { nextAttemptAt: new Date(next.availableAt).toISOString() } : {}),
            attempts: result.runs.map(run => run.status === "completed"
              ? { lane: run.lane, status: run.status, runId: run.result.runId, fetched: run.result.fetched,
                  inserted: run.result.inserted, updated: run.result.updated }
              : { lane: run.lane, status: run.status, error: run.error }) },
        });
      }
    });
    return { status };
  };
}
