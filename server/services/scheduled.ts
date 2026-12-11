import { runPublicationReplay } from "./pncpPublicationReplay";
import { waitUntil } from "@vercel/functions";
import { runRadarLicitaSystem } from "./orberadar-licitasystem";
import { indexPncpItems } from "./pncpItemIndex";
import { runRadarAutomatic } from "./orberadar-automatic";
import { jwtVerify } from "jose";
import { parse as parseCookieHeader } from "cookie";
import { eq, inArray } from "drizzle-orm";
import type { Request } from "express";
import { auditLogs, connectors } from "../../drizzle/schema";
import { getDb } from "../db";
import { syncConnector } from "./ingestion";
import { buildPncpRetryPlan, collectScheduledPncp, type PncpRetryPlan } from "./pncpScheduled";
import { authenticatedPncpRetry, claimPncpRetry, dispatchPncpRetry, stagePncpRetry } from "./pncpRetryDispatch";
import { refreshTrackedPncp } from "./trackedPncp";
import { runTrackedEmailPilot, trackedEmailConfig, TRACKED_EMAIL_ENTITY } from "./trackedEmailPilot";
import { deliverApprovedRelatedEmail, isApprovedRelatedEmailRequest } from "./radarEmailApprovedTest";
import { runRadarEmailPilot } from "./radarEmailPilot";
import { dispatchDeadlineNotifications } from "./deadlineNotifications";

const COOKIE_NAME = "app_session_id";
const CONNECTORS = ["pncp", "compras.gov.br"] as const;

export class ScheduledAuthError extends Error {}

function requiredEnvironment(name: string): string {
  const value = process.env[name]?.trim();
  if (!value)
    throw new Error(`Required platform setting is unavailable: ${name}`);
  return value;
}

async function resolveScheduledTask(req: Request): Promise<string> {
  const request = req as unknown as { headers: { cookie?: string; authorization?: string } };
  const supabaseCronSecret = process.env.SUPABASE_CRON_SECRET?.trim();
  if (supabaseCronSecret && request.headers.authorization === `Bearer ${supabaseCronSecret}`) {
    return "supabase-cron:all-sources";
  }
  const cronSecret = process.env.CRON_SECRET?.trim();
  if (cronSecret && request.headers.authorization === `Bearer ${cronSecret}`) {
    return "vercel-cron:compras.gov.br";
  }
  const token = parseCookieHeader(request.headers.cookie ?? "")[COOKIE_NAME];
  if (!token)
    throw new ScheduledAuthError("Scheduled task credential is missing.");
  const projectId = requiredEnvironment("MANUS_PROJECT_ID");
  const signingSecret = requiredEnvironment("MANUS_JWT_SECRET");
  const oauthApi = requiredEnvironment("MANUS_OAUTH_API_URL").replace(
    /\/+$/,
    ""
  );
  let verifiedOpenId = "";
  try {
    const { payload } = await jwtVerify(
      token,
      new TextEncoder().encode(signingSecret),
      { algorithms: ["HS256"], currentDate: new Date() }
    );
    if (
      payload.appId !== projectId ||
      typeof payload.openId !== "string" ||
      !payload.openId.startsWith("cron_") ||
      typeof payload.exp !== "number" ||
      payload.exp <= Math.floor(Date.now() / 1000)
    ) {
      throw new ScheduledAuthError(
        "Scheduled task credential is not valid for this project."
      );
    }
    verifiedOpenId = payload.openId;
  } catch (error) {
    if (error instanceof ScheduledAuthError) throw error;
    throw new ScheduledAuthError(
      "Scheduled task credential is invalid or expired."
    );
  }

  const response = await fetch(
    `${oauthApi}/webdev.v1.WebDevAuthPublicService/GetUserInfoWithJwt`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jwt_token: token, project_id: projectId }),
      signal: AbortSignal.timeout(10_000),
    }
  );
  if (!response.ok)
    throw new Error("Platform could not resolve scheduled task identity.");
  const identity = (await response.json()) as {
    openId?: unknown;
    projectId?: unknown;
    taskUid?: unknown;
  };
  if (
    identity.projectId !== projectId ||
    identity.openId !== verifiedOpenId ||
    typeof identity.taskUid !== "string" ||
    !identity.taskUid.trim()
  ) {
    throw new ScheduledAuthError(
      "Platform scheduled task identity did not match the credential."
    );
  }
  return identity.taskUid;
}

async function syncScheduledSource(source: typeof connectors.$inferSelect, collectRetry?: (plan: PncpRetryPlan) => void) {
  if (source.code === "pncp") {
    const configuration = source.configuration && typeof source.configuration === "object"
      ? source.configuration
      : {};
    const round = await collectScheduledPncp(configuration, syncConnector);
    const { open, openBatches, publication, updatedConfiguration, successful } = round;
    const errors = [...openBatches, publication].flatMap(value => value.status === "failed" ? [value.error] : []);
    await getDb().update(connectors).set({
      configuration: updatedConfiguration,
      ...(errors.length && successful.length ? {
        status: "error",
        lastError: `Coleta parcial do PNCP: ${errors.join("; ")}`.slice(0, 240),
      } : {}),
      updatedAt: new Date(),
    }).where(eq(connectors.id, source.id));
    collectRetry?.(buildPncpRetryPlan(round));
    const [primary] = successful;
    if (!primary) throw new Error(`PNCP indisponível nos três lotes: ${errors.join("; ")}`);
    return {
      ...primary,
      fetched: successful.reduce((sum, run) => sum + run.fetched, 0),
      inserted: successful.reduce((sum, run) => sum + run.inserted, 0),
      updated: successful.reduce((sum, run) => sum + run.updated, 0),
      durationMs: successful.reduce((sum, run) => sum + run.durationMs, 0),
      open, openBatches, publication, partial: errors.length > 0,
    };
  }
  return syncConnector("compras.gov.br", {
    daysBack: 7,
    modalityCodes: [3, 5, 8, 9, 11, 12, 14, 15, 20],
    allPages: true,
    pageSize: 500,
  });
}

export async function handleScheduledSync(req: Request) {
  if (req.query?.task === "radar-compact-approved-resend") {
    if (!isApprovedRelatedEmailRequest(req.method, req.get("authorization"), new Date(), process.env.VERCEL_ENV === "production")) {
      throw new ScheduledAuthError("Radar email test rejected.");
    }
    return deliverApprovedRelatedEmail();
  }
  if (req.query?.task === "pncp-retry") {
    const token = authenticatedPncpRetry(req);
    if (!token) throw new ScheduledAuthError("Retry callback rejected.");
    const work = await claimPncpRetry(token);
    if (!work) return { status: "retry_ignored" as const };
    waitUntil(work().catch(async () => {
      await getDb().insert(auditLogs).values({
        action: "source.schedule.pncp.retry_worker_failed", entityType: "connector", entityId: "pncp",
      }).catch(() => undefined);
    }));
    return { status: "retry_accepted" as const };
  }
  const taskUid = await resolveScheduledTask(req);
  if (req.query?.task === "pncp-publication-replay") {
    if (taskUid !== "supabase-cron:all-sources" || req.method !== "POST" || process.env.VERCEL_ENV !== "production") {
      throw new ScheduledAuthError("Publication replay callback rejected.");
    }
    return runPublicationReplay();
  }
  if (taskUid === "supabase-cron:all-sources" && req.query?.task === "items") {
    const [result, tracked] = await Promise.all([
      indexPncpItems(80),
      refreshTrackedPncp().catch(() => ({ unavailable: true })),
    ]);
    await getDb().insert(auditLogs).values({
      action: "source.follow.checked", entityType: "connector", entityId: "pncp", details: tracked,
    }).catch(() => undefined);
    const email = trackedEmailConfig();
    if (email) waitUntil((async () => {
      const details = await runTrackedEmailPilot().catch(() => ({ status: "failed", count: 0 }));
      await getDb().insert(auditLogs).values({
        action: "source.follow.email.checked", actorUserId: email.userId, entityType: TRACKED_EMAIL_ENTITY, details,
      }).catch(() => undefined);
    })());
    await getDb().insert(auditLogs).values({ action: "source.items.indexed", entityType: "connector", entityId: "pncp", details: result }).catch(() => undefined);
    return { status: "indexed" as const, ...result };
  }
  const enabledSources = await getDb()
    .select()
    .from(connectors)
    .where(inArray(connectors.code, [...CONNECTORS]));

  if (taskUid === "supabase-cron:all-sources") {
    const runs: Array<Record<string, unknown>> = [];
    const mainStarted = performance.now();
    const pncpRetries: PncpRetryPlan[] = [];
    if (process.env.ORBERADAR_AMM_MG_DISCOVERY === "true") {
      try { runs.push({ source: "amm-mg", ...await runRadarAutomatic("amm-mg") }); }
      catch (error) { runs.push({ source: "amm-mg", status: "failed", error: error instanceof Error ? error.message.slice(0, 180) : "Unknown error" }); }
    }
    for (const source of enabledSources.filter(item => item.enabled)) {
      try {
        const result = await syncScheduledSource(source, plan => pncpRetries.push(plan));
        const partial = "partial" in result && result.partial;
        runs.push({ source: source.code, status: partial ? "partial" : "completed", ...result });
        await getDb().insert(auditLogs).values({
          action: partial ? "source.schedule.partial" : "source.schedule.completed",
          entityType: "connector",
          entityId: source.code,
          details: { status: partial ? "partial" : "synchronized", runId: result.runId, fetched: result.fetched, inserted: result.inserted, updated: result.updated, durationMs: result.durationMs, scheduler: "supabase_cron", ...("openBatches" in result ? { openBatches: result.openBatches, publicationStatus: result.publication.status } : {}) },
        });
      } catch (error) {
        const message = error instanceof Error ? error.message.slice(0, 240) : "Unknown error";
        runs.push({ source: source.code, status: "failed", error: message });
        await getDb().insert(auditLogs).values({
          action: "source.schedule.failed",
          entityType: "connector",
          entityId: source.code,
          details: { status: "failed", message, scheduler: "supabase_cron" },
        }).catch(() => undefined);
      }
    }
    // Persist before the optional jobs consume the round's execution budget.
    const retryPlan = pncpRetries[0];
    const retryToken = retryPlan?.batches.length ? await stagePncpRetry(retryPlan).catch(() => null) : null;
    if (retryPlan?.batches.length && !retryToken) {
      await getDb().insert(auditLogs).values({
        action: "source.schedule.pncp.retry_enqueue_failed", entityType: "connector", entityId: "pncp",
      }).catch(() => undefined);
    }
    // Preserve the primary sources: AMM-MT is after their audit records, and
    // uses only spare time while the independent indexing runs.
    const spareRadarMs = Math.min(42_000, Math.floor(165_000-(performance.now()-mainStarted)));
    const [itemIndex, radar, licitaSystem] = await Promise.all([
      indexPncpItems(160).catch(error => ({ scanned: 0, indexed: 0, failures: 1, error: error instanceof Error ? error.message.slice(0, 150) : "unknown" })),
      process.env.ORBERADAR_AUTOCOLLECT === "true"
        ? (spareRadarMs >= 10_000
          ? runRadarAutomatic("amm-mt",spareRadarMs).catch(()=>({status:"failed" as const}))
          : Promise.resolve({status:"deferred" as const, reason:"tempo reservado para as coletas principais"}))
        : Promise.resolve(null),
      process.env.ORBERADAR_AUTOCOLLECT === "true" && spareRadarMs >= 18_000
        ? runRadarLicitaSystem(Math.min(22_000,spareRadarMs-2200)).catch(()=>({status:"failed" as const}))
        : Promise.resolve(null),
    ]);
    if(licitaSystem) runs.push({source:"licitasystem",...licitaSystem});
    if(radar) runs.push({source:"amm-mt",...radar});
    runs.push({ source: "pncp-items", ...itemIndex });
    const notificationSummary = await dispatchDeadlineNotifications().catch(() => ({
      scannedEvents: 0, createdReminders: 0, createdSummaries: 0, failed: true,
    }));
    if (retryToken) await dispatchPncpRetry(retryToken);
    if (["send","dry-run"].includes(process.env.ORBE_RADAR_EMAIL_PILOT_MODE ?? "")) {
      const timeAvailable = performance.now()-mainStarted < 120_000;
      const roundAt = new Date().toISOString();
      const work = timeAvailable ? runRadarEmailPilot(runs).catch(() => ({status:"failed"}))
        : Promise.resolve({status:"deferred_time_budget"});
      waitUntil(work.then(async result => {
        await getDb().insert(auditLogs).values({
          action:"orbe_ai.radar_email.round",entityType:"radar_email_pilot",
          details:{...result,roundAt},
        }).catch(() => console.error("[radar-email-pilot] audit failed"));
        console.info("[radar-email-pilot]", result.status);
      }));
    }
    return { status: "synchronized" as const, scheduler: "supabase_cron", runs, notifications: notificationSummary };
  }
  const matched = enabledSources.find(source => {
    const configuration =
      source.configuration && typeof source.configuration === "object"
        ? source.configuration
        : {};
    return source.enabled && (taskUid === "vercel-cron:compras.gov.br"
      ? source.code === "compras.gov.br"
      : configuration.scheduledTaskUid === taskUid);
  });
  if (!matched) {
    await getDb().insert(auditLogs).values({
      action: "source.schedule.unmatched",
      entityType: "scheduled_task",
      details: { callbackReceived: true, matched: false },
    });
    return { status: "no_source_registered_for_task" as const };
  }
  try {
    const result = await syncScheduledSource(matched);
    const notificationSummary = await dispatchDeadlineNotifications().catch(async error => {
      await getDb().insert(auditLogs).values({
        action: "notification.schedule.failed",
        entityType: "notification_job",
        details: { message: error instanceof Error ? error.message.slice(0, 240) : "Unknown error" },
      }).catch(() => undefined);
      return { scannedEvents: 0, createdReminders: 0, createdSummaries: 0, failed: true };
    });
    await getDb().insert(auditLogs).values({
      action: "source.schedule.completed",
      entityType: "connector",
      entityId: matched.code,
      details: {
        status: "synchronized",
        runId: result.runId,
        fetched: result.fetched,
        inserted: result.inserted,
        updated: result.updated,
        durationMs: result.durationMs,
        notifications: notificationSummary,
      },
    });
    const coverage = matched.code === "pncp"
      ? { scope: "open_proposals_all_modalities", allPages: true }
      : {
          scope: "supplemental_recent_publications",
          windowDays: 7,
          modalityCodes: [3, 5, 8, 9, 11, 12, 14, 15, 20],
          allPages: true,
          historicalCoverage: false,
        };
    return { status: "synchronized" as const, coverage, ...result };
  } catch (error) {
    await getDb().insert(auditLogs).values({
      action: "source.schedule.failed",
      entityType: "connector",
      entityId: matched.code,
      details: {
        status: "failed",
        message: error instanceof Error ? error.message.slice(0, 240) : "Unknown error",
      },
    }).catch(logError => console.error("[scheduled-audit] failed to persist callback error", logError instanceof Error ? logError.message : "unknown"));
    throw error;
  }
}