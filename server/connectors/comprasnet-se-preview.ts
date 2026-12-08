import { parse, type DefaultTreeAdapterMap } from "parse5";

export const COMPRASNET_SE_DISPENSAS = "https://comprasnet.se.gov.br/v2/dispensas.aspx";
const GRID = "phContent_ucConsulta_Grid";
const MAX_BYTES = 500_000;
const months = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
type Node = DefaultTreeAdapterMap["node"];
type Element = DefaultTreeAdapterMap["element"];
const elements = (nodes: Node[]): Element[] => nodes.filter((node): node is Element => "tagName" in node);
const children = (node: Node): Node[] => "childNodes" in node ? node.childNodes : [];
const descendants = (node: Node): Element[] => elements(children(node)).flatMap(child => [child, ...descendants(child)]);
const id = (node: Element) => node.attrs.find(attr => attr.name === "id")?.value ?? "";
const text = (node: Node | undefined): string => !node ? "" : node.nodeName === "#text" && "value" in node ? node.value :
  node.nodeName === "br" ? " " : children(node).map(text).join("");
const clean = (s: string) => s.replace(/\s+/gu, " ").trim();

function parseLocalDate(raw: string, fallbackYear: number) {
  const match = /^(\d{1,2})\/([a-z]{3})(?:\s+de\s+(\d{4}))?\s+às\s+(\d{2}):(\d{2})$/iu.exec(clean(raw));
  if (!match) return null;
  const [, day, shortMonth, explicitYear, hour, minute] = match;
  const month = months.indexOf(shortMonth.toLowerCase()) + 1;
  const year = Number(explicitYear ?? fallbackYear);
  if (!month || Number(day) < 1 || Number(day) > new Date(Date.UTC(year, month, 0)).getUTCDate() || Number(hour) > 23 || Number(minute) > 59) return null;
  return new Date(`${year}-${String(month).padStart(2, "0")}-${day.padStart(2, "0")}T${hour}:${minute}:00-03:00`);
}

export function parseComprasnetSeDispensas(html: string, now = new Date()) {
  const grid = descendants(parse(html, { scriptingEnabled: false })).find(node => node.tagName === "table" && id(node) === GRID);
  if (!grid) throw new Error("O ComprasNet.SE respondeu, mas a tabela de dispensas não foi reconhecida.");
  const rows = descendants(grid).filter(node => node.tagName === "tr")
    .map(tr => elements(children(tr)).filter(cell => cell.tagName === "td"))
    .filter(cells => cells.length >= 3);
  const yearNow = new Date(now.getTime() - 3 * 3_600_000).getUTCFullYear();
  const results = new Map<string, { notice: string; agency: string; startsAt: string; deadline: string }>();
  const conflicts = new Set<string>();
  let recognized = 0;
  for (const [, process, situation] of rows) {
    const processLink = descendants(process).find(node => node.tagName === "a" && id(node).startsWith(GRID + "_lnk2_"));
    const processCode = descendants(processLink ?? process).find(node => node.tagName === "b");
    const match = /^([\p{L}0-9. -]{2,30})\s+-\s+((?:DV|DE)\d{1,12}\/(\d{4}))$/iu.exec(clean(text(processCode)));
    if (!match) continue;
    recognized++;
    const [, agency, notice, noticeYear] = match;
    const status = descendants(situation).find(node => node.tagName === "span");
    if (clean(text(status)).toLowerCase() !== "em disputa") continue;
    const datesBlock = descendants(situation).find(node => id(node).startsWith(GRID + "_div_disputa_1_"));
    if (!datesBlock || !/^De .+ até .+$/iu.test(clean(text(datesBlock)))) continue;
    const dates = descendants(datesBlock).filter(node => node.tagName === "b");
    if (dates.length !== 2) continue;
    const datesText = dates.map(node => clean(text(node)));
    if (Number(noticeYear) !== yearNow && datesText.some(value => !/\bde\s+\d{4}\b/iu.test(value))) continue;
    const start = parseLocalDate(datesText[0], Number(noticeYear));
    const end = parseLocalDate(datesText[1], Number(noticeYear));
    if (!start || !end || start >= end || start > now || end <= now) continue;
    // Only the date window and official identifiers are surfaced. Do not copy the free-text object.
    const candidate = { notice: notice.toUpperCase(), agency: agency.toUpperCase(), startsAt: start.toISOString(), deadline: end.toISOString() };
    const key = `${candidate.agency}:${candidate.notice}`;
    const previous = results.get(key);
    if (previous && (previous.deadline !== candidate.deadline || previous.startsAt !== candidate.startsAt)) conflicts.add(key);
    else results.set(key, candidate);
  }
  if (!recognized) throw new Error("O ComprasNet.SE respondeu, mas nenhum registro pôde ser interpretado com segurança.");
  return { recognized, records: [...results].filter(([key]) => !conflicts.has(key)).map(([, record]) => record).sort((a, b) => a.deadline.localeCompare(b.deadline)) };
}

export async function previewComprasnetSeDispensas(timeoutMs = 18_000) {
  const started = Date.now();
  let response: Response;
  try {
    response = await fetch(COMPRASNET_SE_DISPENSAS, {
      headers: { Accept: "text/html" }, redirect: "error", cache: "no-store", signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    throw new Error("Não foi possível acessar a consulta pública do ComprasNet.SE nesta tentativa.");
  }
  if (!response.ok) throw new Error(`ComprasNet.SE respondeu HTTP ${response.status}.`);
  if (!response.headers.get("content-type")?.toLowerCase().includes("text/html")) throw new Error("O ComprasNet.SE retornou um formato inesperado.");
  const reader = response.body?.getReader();
  if (!reader) throw new Error("O ComprasNet.SE respondeu sem conteúdo.");
  let bytes = 0;
  let html = "";
  const decoder = new TextDecoder("utf-8");
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      bytes += part.value.byteLength;
      if (bytes > MAX_BYTES) throw new Error("A página do ComprasNet.SE ultrapassou o limite da prévia.");
      html += decoder.decode(part.value, { stream: true });
    }
    html += decoder.decode();
  } finally {
    void reader.cancel().catch(() => undefined);
  }
  return { ...parseComprasnetSeDispensas(html), checkedAt: new Date().toISOString(), responseMs: Date.now() - started };
}
