import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { globalSettings } from "../../drizzle/schema";
import { getDb } from "../db";
import { syncConnector, type SyncInput } from "./ingestion";

// Deliberately limited to the one production publication run approved for replay.
export const publicationReplayKey = "pncp_publication_replay_20261210_0900";
const seedIdPattern = "^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$";
const seedId = new RegExp(seedIdPattern, "i");
const window = { from: "20261208", to: "20261210" };
const expiry = Date.parse("2026-12-13T12:00:00Z");
const leaseMs = 160_000;
const maxPagesPerExecution = 2;

type Counts = { fetched: number; inserted: number; updated: number };
type Progress = Counts & {
  seedRun: string; page: number; total: number; pageSize: 25 | 50; attempts: number;
  status: "queued" | "retry" | "complete" | "stopped"; availableAt: number;
  reason?: string;
};
type PageResult = Counts & { pagesFetched: number; lastPage: number; reportedTotalPages: number | null };

function numeric(v: unknown, min = 0, max = 10_000_000): v is number {
  return typeof v === "number" && Number.isSafeInteger(v) && v >= min && v <= max;
}
function parseProgress(raw: Record<string, unknown>): Progress | null {
  const { seedRun, page, total, pageSize, attempts, status, availableAt, fetched, inserted, updated, reason } = raw;
  if (typeof seedRun !== "string" || !seedId.test(seedRun) || !numeric(page, 2, 501) || !numeric(total, 1, 500) ||
    (pageSize !== 25 && pageSize !== 50) || (pageSize === 25 && page < 3) ||
    !numeric(attempts, 0, 20) || !numeric(availableAt, 0, 9_000_000_000_000) ||
    !numeric(fetched) || !numeric(inserted) || !numeric(updated) ||
    (status !== "queued" && status !== "retry" && status !== "complete" && status !== "stopped")) return null;
  return { seedRun, page, total, pageSize, attempts, status, availableAt, fetched, inserted, updated,
    ...(typeof reason === "string" && ["timeout", "network", "http_429", "upstream", "page_unconfirmed", "expired", "too_many_attempts"].includes(reason) ? { reason } : {}) };
}

export function replayPageInput(page: number, pageSize: 25 | 50): SyncInput {
  return { mode: "publication", daysBack: 2, modalityCodes: [8], startPage: page, maxPages: 1, pageSize,
    timeoutMs: 40_000, maxRetries: 0, supplementalOpenProposals: false,
    scheduledPublicationWindow: window, isolatedPublicationReplay: true };
}

export function advanceReplay(progress: Progress, result: PageResult, now: number): Progress | null {
  const total = result.reportedTotalPages;
  // A timeout, absent total, unexpected empty page or mismatched page must not advance the saved point.
  if (result.pagesFetched !== 1 || result.lastPage !== progress.page || !numeric(total, progress.page, 500) ||
    !numeric(result.fetched, 1, progress.pageSize) || !numeric(result.inserted) || !numeric(result.updated)) return null;
  return { ...progress, page: progress.page + 1, total, pageSize: progress.pageSize, attempts: 0,
    status: progress.page === total ? "complete" : "queued", availableAt: now, reason: undefined,
    fetched: progress.fetched + result.fetched, inserted: progress.inserted + result.inserted, updated: progress.updated + result.updated };
}

export function retryReplay(progress: Progress, reason: string, now: number): Progress {
  const attempts = progress.attempts + 1;
  if (attempts >= 20 || now >= expiry) return {
    ...progress, attempts: Math.min(20, attempts), status: "stopped", reason: now >= expiry ? "expired" : "too_many_attempts",
  };
  const split = progress.pageSize === 50 && attempts >= 2 && (reason === "timeout" || reason === "network") && progress.total <= 250;
  return { ...progress, attempts, reason, status: "retry",
    page: split ? (progress.page - 1) * 2 + 1 : progress.page, total: split ? progress.total * 2 : progress.total,
    pageSize: split ? 25 : progress.pageSize, availableAt: now + Math.min(60, 5 * 2 ** (attempts - 1)) * 60_000 };
}

export function replayMayRunAt(date: Date) {
  // Leave the normal nationwide run and its retry window alone.
  const minute = date.getUTCHours() * 60 + date.getUTCMinutes();
  const withinRound = minute % 360;
  return withinRound >= 8 && withinRound < 357;
}

function failReason(error: unknown) {
  const message = error instanceof Error ? error.message : "";
  if (/\btimeout\b/i.test(message)) return "timeout";
  if (/\bnetwork\b/i.test(message)) return "network";
  if (/\bhttp_429\b/i.test(message)) return "http_429";
  if (/\binvalid_response\b/i.test(message)) return "page_unconfirmed";
  return "upstream";
}

export async function readPublicationReplay() {
  const [row] = await getDb().select({ value: globalSettings.value, updatedAt: globalSettings.updatedAt })
    .from(globalSettings).where(eq(globalSettings.key, publicationReplayKey)).limit(1);
  const status = row && parseProgress(row.value);
  if (!status) return null;
  const { seedRun: _seedRun, ...safe } = status;
  const leaseUntil = row.value.leaseUntil;
  const processing = (status.status === "queued" || status.status === "retry") &&
    numeric(leaseUntil, 0, 9_000_000_000_000) && leaseUntil > Date.now();
  return { ...safe, processing, updatedAt: row.updatedAt, from: window.from, to: window.to };
}

export async function runPublicationReplay() {
  const started = Date.now();
  if (!replayMayRunAt(new Date(started))) return { status: "main_round_reserved" };
  const db = getDb();
  const lease = randomUUID();
  const key = eq(globalSettings.key, publicationReplayKey);
  const available = sql`${globalSettings.value}->>'status' IN ('queued','retry')
    AND coalesce((${globalSettings.value}->>'leaseUntil')::bigint, 0) <= ${started}
    AND coalesce((${globalSettings.value}->>'availableAt')::bigint, 0) <= ${started}
    AND (${globalSettings.value}->>'seedRun') ~* ${seedIdPattern}`;
  const [claim] = await db.update(globalSettings).set({
    value: sql`${globalSettings.value} || ${JSON.stringify({ lease, leaseUntil: started + leaseMs })}::jsonb`,
    updatedAt: new Date(started),
  }).where(and(key, available)).returning({ value: globalSettings.value });
  if (!claim) return { status: "idle" };
  const matched = and(key, sql`${globalSettings.value}->>'lease' = ${lease}`);
  const write = async (progress: Progress, retain: boolean) => (await db.update(globalSettings).set({
    value: retain ? { ...progress, lease, leaseUntil: started + leaseMs } : progress,
    updatedAt: new Date(),
  }).where(matched).returning({ key: globalSettings.key })).length === 1;
  let progress = parseProgress(claim.value);
  if (!progress) return { status: "invalid_state" };
  if (started >= expiry) {
    await write({ ...progress, status: "stopped", reason: "expired" }, false);
    return { status: "expired" };
  }
  let advanced = 0;
  for (let n = 0; n < maxPagesPerExecution; n++) {
    if (Date.now() - started > 90_000 || !replayMayRunAt(new Date())) break;
    try {
      const result = await syncConnector("pncp", replayPageInput(progress.page, progress.pageSize));
      const next = advanceReplay(progress, result, Date.now());
      if (!next) {
        progress = retryReplay(progress, "page_unconfirmed", Date.now());
        break;
      }
      progress = next;
    } catch (error) {
      progress = retryReplay(progress, failReason(error), Date.now());
      break;
    }
    // Persist every confirmed page before attempting another one.
    if (!await write(progress, true)) return { status: "lease_lost", advanced };
    advanced++;
    if (progress.status === "complete") break;
  }
  await write(progress, false);
  return { status: progress.status, advanced, nextPage: progress.page, totalPages: progress.total };
}
