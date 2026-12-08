/** Admin-only diagnostics for candidate open-data feeds. Never imports into customer opportunities. */
const ALLOWED_HOSTS = new Set(["dados.tce.rs.gov.br", "dados.gov.br"]);
export async function probeCandidateSource(source: "tce-rs" | "dados-gov", timeoutMs = 12000) {
  const url = source === "tce-rs" ? "https://dados.tce.rs.gov.br/" : "https://dados.gov.br/";
  const started = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { method: "GET", signal: controller.signal, redirect: "manual", headers: { "Accept": "text/html,application/json" } });
    const contentType = response.headers.get("content-type") ?? "não informado";
    const location = response.headers.get("location");
    const redirectHost = location ? new URL(location, url).hostname : null;
    return {
      source, endpoint: url, httpStatus: response.status, contentType,
      elapsedMs: Date.now() - started,
      accessible: response.ok,
      redirectHost: redirectHost && ALLOWED_HOSTS.has(redirectHost) ? redirectHost : null,
      status: "diagnostic_only" as const,
      warning: "Acesso ao catálogo não confirma a existência de um arquivo de licitações, atualidade ou possibilidade de importação.",
    };
  } finally {
    clearTimeout(timer);
  }
}

/** Verifies the published annual LicitaCon archive without downloading it. */
export async function previewLicitaCon() {
  const year = new Date(Date.now() - 3 * 3_600_000).getUTCFullYear();
  const id = `licitacoes-consolidado-${year}`;
  const expectedArchive = `https://dados.tce.rs.gov.br/dados/licitacon/licitacao/ano/${year}.csv.zip`;
  const response = await fetch(`https://dados.tce.rs.gov.br/api/3/action/package_show?id=${id}`, {
    headers: { Accept: "application/json" }, redirect: "error", cache: "no-store", signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error(`Catálogo do TCE-RS respondeu HTTP ${response.status}.`);
  const reader = response.body?.getReader();
  if (!reader) throw new Error("O catálogo do TCE-RS respondeu sem conteúdo.");
  const decoder = new TextDecoder();
  let value = "", bytes = 0;
  try {
    for (;;) {
      const item = await reader.read();
      if (item.done) break;
      bytes += item.value.byteLength;
      if (bytes > 256_000) throw new Error("O catálogo do TCE-RS excedeu o limite da consulta.");
      value += decoder.decode(item.value, { stream: true });
    }
    value += decoder.decode();
  } finally {
    void reader.cancel().catch(() => undefined);
  }
  const data = JSON.parse(value) as {
    success?: boolean; result?: { name?: string; metadata_modified?: string; resources?: Array<{ url?: string; format?: string }> };
  };
  const result = data?.result;
  if (data?.success !== true || result?.name !== id || !Array.isArray(result.resources) ||
      !result.resources.some(resource => resource?.format === "ZIP" && resource.url === expectedArchive)) {
    throw new Error("Não foi possível confirmar o arquivo anual de licitações no catálogo do TCE-RS.");
  }
  // CKAN reports this metadata field in UTC, sometimes without an explicit suffix.
  const reported = result.metadata_modified;
  const parsed = reported && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z?$/u.test(reported)
    ? new Date(reported.endsWith("Z") ? reported : reported + "Z") : null;
  return { year, archiveUrl: expectedArchive, metadataUpdatedAt: parsed && Number.isFinite(parsed.getTime()) ? parsed.toISOString() : null };
}
