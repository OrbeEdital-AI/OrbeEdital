type JsonRecord = Record<string, unknown>;

export type PncpHistoryEvent = {
  id: string;
  event: string;
  name: string;
  happenedAt: string;
  justification: string;
};

export type PncpHistoryInput = {
  agencyCnpj: string | null;
  year: number | null;
  controlNumber: string | null;
  rawData: JsonRecord | null;
};

const PAGE_SIZE = 100;
const MAX_HISTORY_PAGES = 4;
const HISTORY_BUDGET_MS = 22_000;
const HISTORY_PAGE_TIMEOUT_MS = 14_000;

export type PncpHistoryResult = {
  status: "available" | "partial" | "unavailable";
  events: PncpHistoryEvent[];
};
const PNCP_API = "https://pncp.gov.br/api/pncp/v1";

function asRecord(value: unknown): JsonRecord {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as JsonRecord : {};
}

function text(value: unknown): string | null {
  if (typeof value === "string" && value.trim()) return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return null;
}

function positiveInteger(value: unknown): number | null {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

function procurementIdentity(input: PncpHistoryInput) {
  const raw = asRecord(asRecord(input.rawData).raw);
  const cnpjCandidate = input.agencyCnpj ?? text(raw.orgaoEntidadeCnpj) ?? text(asRecord(raw.orgaoEntidade).cnpj);
  const cnpj = cnpjCandidate?.replace(/\D/g, "") ?? "";
  const control = input.controlNumber ?? text(raw.numeroControlePNCP) ?? "";
  const controlMatch = control.match(/^(\d{14})-1-(\d+)\/(\d{4})$/);
  if (control && !controlMatch) return null;
  const year = positiveInteger(controlMatch?.[3]) ?? positiveInteger(raw.anoCompra) ?? positiveInteger(raw.anoCompraPncp) ?? positiveInteger(input.year);
  const sequence = positiveInteger(controlMatch?.[2]) ?? positiveInteger(raw.sequencialCompra) ?? positiveInteger(raw.sequencialCompraPncp);
  const resolvedCnpj = controlMatch?.[1] ?? cnpj;
  if (!/^\d{14}$/.test(resolvedCnpj) || !year || year < 2000 || year > 2100 || !sequence) return null;
  return { cnpj: resolvedCnpj, year, sequence };
}

export function buildPncpHistoryUrl(input: PncpHistoryInput) {
  const identity = procurementIdentity(input);
  if (!identity) return null;
  return `${PNCP_API}/orgaos/${identity.cnpj}/compras/${identity.year}/${identity.sequence}/historico`;
}

export function mapPncpHistoryRecords(records: unknown[]): PncpHistoryEvent[] {
  return records.flatMap((value, index) => {
    const record = asRecord(value);
    const type = text(record.tipoLogManutencaoNome);
    const category = text(record.categoriaLogManutencaoNome);
    const event = [type, category].filter((part): part is string => part !== null).join(" - ");
    const happenedAt = text(record.logManutencaoDataInclusao);
    if (!event || !happenedAt) return [];
    const name = text(record.documentoTitulo) ?? text(record.documentoAtaTitulo) ?? text(record.tituloDocumentoContrato) ?? "";
    const justification = text(record.justificativa) ?? "Não informada";
    const documentSequence = text(record.documentoSequencial) ?? "";
    const itemNumber = text(record.itemNumero) ?? "";
    return [{
      id: `${happenedAt}|${event}|${documentSequence}|${itemNumber}|${index}`,
      event,
      name,
      happenedAt,
      justification,
    }];
  });
}

export function buildPncpHistoryPublicUrl(input: PncpHistoryInput) {
  const identity = procurementIdentity(input);
  return identity ? `https://pncp.gov.br/app/editais/${identity.cnpj}/${identity.year}/${identity.sequence}` : null;
}

export async function fetchPncpHistory(input: PncpHistoryInput, fetcher: typeof fetch = fetch): Promise<PncpHistoryResult> {
  const baseUrl = buildPncpHistoryUrl(input);
  if (!baseUrl) return { status: "unavailable", events: [] };

  const allRecords: unknown[] = [];
  const started = performance.now();
  const partial = () : PncpHistoryResult => ({
    status: allRecords.length ? "partial" : "unavailable",
    events: mapPncpHistoryRecords(allRecords),
  });
  for (let page = 1; page <= MAX_HISTORY_PAGES; page++) {
    const remaining = Math.floor(HISTORY_BUDGET_MS - (performance.now() - started));
    if (remaining < 500) return partial();
    const url = new URL(baseUrl);
    url.searchParams.set("pagina", String(page));
    url.searchParams.set("tamanhoPagina", String(PAGE_SIZE));

    // Pages are usable without the separate quantity endpoint. A short valid
    // page (or a verified 204) is an end marker; errors are never empty history.
    let records: unknown[];
    try {
      const response = await fetcher(url.toString(), {
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(Math.min(remaining, HISTORY_PAGE_TIMEOUT_MS)),
      });
      if (!response.ok) return partial();
      if (response.status === 204) records = [];
      else {
        const payload = await response.json() as unknown;
        const pageRecords = Array.isArray(payload) ? payload
          : [asRecord(payload).data, asRecord(payload).items, asRecord(payload).content].find(Array.isArray) as unknown[] | undefined;
        if (!pageRecords || pageRecords.length > PAGE_SIZE) return partial();
        records = pageRecords;
      }
    } catch {
      return partial();
    }
    if (mapPncpHistoryRecords(records).length !== records.length) return partial();
    allRecords.push(...records);
    if (records.length < PAGE_SIZE) return { status: "available", events: mapPncpHistoryRecords(allRecords) };
  }
  return partial();
}
