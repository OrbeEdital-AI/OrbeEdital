import { CSRF_REJECTION_HEADER, CSRF_REJECTION_MESSAGE, CSRF_REJECTION_VALUE } from "@shared/csrf-transport";

export function createCsrfFetch(request: typeof fetch, readToken: () => string | undefined) {
  let refreshing: Promise<string | undefined> | undefined;

  function refresh() {
    if (!refreshing) {
      refreshing = (async () => {
        try {
          const response = await request("/api/auth/csrf", { credentials: "include", cache: "no-store" });
          return response.ok ? readToken() : undefined;
        } catch {
          return undefined;
        }
      })().finally(() => { refreshing = undefined; });
    }
    return refreshing;
  }

  async function rejectedBeforeExecution(response: Response) {
    if (response.status !== 403) return false;
    if (response.headers.get(CSRF_REJECTION_HEADER) === CSRF_REJECTION_VALUE) return true;
    // An already open client may still talk to the prior release during a rollout.
    // Only its dedicated non-tRPC rejection shape authorizes a retry.
    if (!response.headers.get("content-type")?.includes("application/json")) return false;
    try {
      const body = await response.clone().json() as { error?: { message?: unknown } } | null;
      return body?.error?.message === CSRF_REJECTION_MESSAGE;
    } catch { return false; }
  }

  const fetchWithCsrf: typeof fetch = async (input, init) => {
    const baseInit = { ...init, credentials: "include" as const };
    if (typeof input !== "string" || !input.startsWith("/api/trpc/") || init?.method?.toUpperCase() !== "POST") {
      return request(input, baseInit);
    }
    const send = (token: string | undefined) => {
      const headers = new Headers(init?.headers);
      if (token) headers.set("x-csrf-token", token);
      else headers.delete("x-csrf-token");
      return request(input, { ...baseInit, headers });
    };
    const oldToken = readToken();
    const response = await send(oldToken);
    if (init?.signal?.aborted || !(await rejectedBeforeExecution(response))) return response;
    const current = readToken();
    const fresh = current && current !== oldToken ? current : await refresh();
    if (!fresh || init?.signal?.aborted) return response;
    void response.body?.cancel().catch(() => undefined);
    return send(fresh);
  };

  return { fetch: fetchWithCsrf, refresh };
}
