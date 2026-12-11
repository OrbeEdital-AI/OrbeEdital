-- Activate only after the matching application release is live.
-- Rollback: SELECT cron.unschedule('orbeedital-pncp-recover-failed-lots');
-- The job does not read PNCP or call Vercel when there is no eligible work.
SELECT cron.schedule('orbeedital-pncp-recover-failed-lots', '*/5 * * * *', $job$
  WITH clock AS (SELECT floor(extract(epoch FROM statement_timestamp()) * 1000)::bigint AS ms),
  pending AS MATERIALIZED (
    SELECT c.configuration->'pncpFastRetry' AS marker, clock.ms
    FROM public.connectors c CROSS JOIN clock WHERE c.code = 'pncp' AND c.enabled IS TRUE
  ),
  ready AS MATERIALIZED (
    SELECT marker->>'token' AS token FROM pending
    WHERE marker->>'version' = '2'
      AND (marker->>'availableAt')::bigint <= ms
      AND (marker->>'expiresAt')::bigint > ms
      AND (marker->>'attempts')::int < 5
      AND coalesce((marker->>'leaseUntil')::bigint, 0) <= ms
      AND marker->>'token' ~ '^[a-f0-9-]{36}$'
  )
  SELECT net.http_post(
    url := 'https://orbeedital.vercel.app/api/scheduled/sync?task=pncp-retry',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-orbe-pncp-retry',
      encode(extensions.hmac('orbeedital:pncp-fast-retry:v1:' || ready.token, btrim(v.decrypted_secret), 'sha256'), 'hex')),
    body := jsonb_build_object('token', ready.token), timeout_milliseconds := 12000
  )
  FROM ready JOIN vault.decrypted_secrets v ON v.name = 'ORBEEDITAL_SUPABASE_CRON_SECRET'
  WHERE nullif(btrim(v.decrypted_secret), '') IS NOT NULL;
$job$);
