import { isRadarChangeTitle, noticePncpControl } from "./orberadar-deadline";
import { buildAmmMtSearch, discoverRadarLinks, type RadarCandidate } from "./orberadar";
import { parseRadarNotice, type RadarNotice } from "./orberadar-notice";

const allowed = new Set(["https://amm.diariomunicipal.org","https://www.diariomunicipal.com.br"]);
export async function fetchRadarHtml(url: URL, request: typeof fetch = fetch): Promise<string> {
  if (!allowed.has(url.origin) || url.username || url.password) throw new Error("Unsupported radar origin");
  const response = await request(url, { redirect: "error", signal: AbortSignal.timeout(15000), headers: { "User-Agent": "OrbeRadar/1.0 (public notice pilot)", Accept: "text/html" } });
  if (!response.ok) throw new Error("Radar HTTP " + response.status);
  if (!response.headers.get("content-type")?.includes("text/html")) throw new Error("Unexpected radar content type");
  const reader = response.body?.getReader();
  if (!reader) throw new Error("Missing radar response");
  const decoder = new TextDecoder();
  let size = 0, html = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 2_000_000) throw new Error("Radar response exceeds limit");
      html += decoder.decode(value, { stream: true });
    }
    return html + decoder.decode();
  } finally { await reader.cancel().catch(() => undefined); reader.releaseLock(); }
}
export function radarPlainText(html: string): string {
  const region = /<main\b[^>]*>([\s\S]*?)<\/main>/i.exec(html)?.[1] ?? /<article\b[^>]*>([\s\S]*?)<\/article>/i.exec(html)?.[1] ?? html;
  const entities: Record<string,string> = {nbsp:" ",amp:"&",lt:"<",gt:">",quot:'"',apos:"'",ordm:"º",ordf:"ª",ccedil:"ç",atilde:"ã",otilde:"õ",aacute:"á",eacute:"é",iacute:"í",oacute:"ó",uacute:"ú",acirc:"â",ecirc:"ê",ocirc:"ô",agrave:"à"};
  return region.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi," ").replace(/<[^>]*>/g," ").replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi,(entity,key:string)=>{ if(key.startsWith("#")) { const value=key[1]?.toLowerCase()==="x"?parseInt(key.slice(2),16):Number(key.slice(1)); return value>0&&value<=0x10ffff&&!(value>=0xd800&&value<=0xdfff)?String.fromCodePoint(value):entity; } const decoded=entities[key.toLowerCase()]; return decoded ? (key[0]===key[0].toUpperCase()?decoded.toUpperCase():decoded) : entity; }).replace(/\s+/g," ").trim();
}
/** Extract only the gazette issuer label, not a city mentioned in the notice. */
export function ammMtMunicipality(html: string): string | null {
  const beforeBody = html.split(/<div\b[^>]*\bid=["']publication-text["']/iu);
  if (beforeBody.length < 2) return null;
  const match = /\bPref\.\s+([^<>]{2,100})<\/[^>]+>\s*$/iu.exec(beforeBody[0]);
  return match ? radarPlainText(match[1]).trim() || null : null;
}
/** Public notices only. A bounded historical revisit shares the same 12-request budget. */
export async function runAmmMtPilot(now = new Date(), request: typeof fetch = fetch, options: {
  recentRechecks?: RadarCandidate[]; signal?: AbortSignal;
} = {}): Promise<{ notices: RadarNotice[]; failures: string[] }> {
  const from = new Date(+now - 7 * 86400000);
  const candidates = new Map<string,RadarCandidate>();
  const failures: string[] = [];
  const notices: RadarNotice[] = [];
  const signal = options.signal;
  const boundedRequest: typeof fetch = (url,init) => request(url,{...init,signal:signal && init?.signal ? AbortSignal.any([signal,init.signal]) : signal ?? init?.signal});
  const pause = () => import("node:timers/promises").then(t => t.setTimeout(1_100, undefined, {signal}).catch(()=>undefined));
  for (let page=1;page<=2&&!signal?.aborted;page++) {
    try {
      const links = discoverRadarLinks(await fetchRadarHtml(buildAmmMtSearch(from,now,page),boundedRequest),"amm-mt");
      if(!links.length) break;
      for(const link of links) candidates.set(link.publicationId,link);
    } catch (error) {
      failures.push(`Busca AMM-MT, página ${page}: ${signal?.aborted ? "limite de tempo da rodada" : error instanceof Error ? error.message : "falha de leitura"}`);
      break;
    }
    await pause();
  }
  const recentRechecks = (options.recentRechecks ?? []).filter(item=>!candidates.has(item.publicationId)).slice(0,2);
  const selected = [...candidates.values()].slice(0,12-recentRechecks.length);
  // Process the first few fresh publications before revisiting known addresses.
  selected.splice(Math.min(selected.length,4),0,...recentRechecks);
  for (const candidate of selected) {
    if(signal?.aborted) { failures.push("Rodada AMM-MT atingiu o limite de tempo; parte dos avisos não foi relida."); break; }
    try {
      const html = await fetchRadarHtml(new URL(candidate.url),boundedRequest);
      const plain = radarPlainText(html);
      const isNotice = /aviso\s+(?:de\s+)?(?:abertura\s+de\s+)?licita|aviso\s+de\s+dispensa/iu.test(plain);
      const isChange = isRadarChangeTitle(candidate.title) && /licita[çc][ãa]o|preg[ãa]o|concorr[êe]ncia|dispensa/iu.test(candidate.title+" "+plain.slice(0,550));
      if(isNotice || isChange) notices.push({...parseRadarNotice(candidate,plain),pncpControl:noticePncpControl(html,plain), municipality: ammMtMunicipality(html)});
    } catch(error) {
      failures.push(candidate.publicationId + ": " + (signal?.aborted ? "limite de tempo da rodada" : error instanceof Error ? error.message : "falha de leitura"));
    }
    await pause();
  }
  return {notices,failures};
}

/** Manual public matter validation; not an automated MG discovery feed. */
export async function runAmmMgPilot(ids: string[], request: typeof fetch = fetch): Promise<{notices: RadarNotice[]; failures: string[]}> {
 const unique = [...new Set(ids.map(id=>id.toUpperCase()))];
 if (!unique.length || unique.length>5 || unique.some(id=>!/^[A-F0-9]{8}$/.test(id))) throw new Error("Informe até cinco identificadores AMM-MG válidos.");
 const notices: RadarNotice[] = [], failures: string[] = [];
 for (const id of unique) {
  const url = new URL("/amm-mg/materia/"+id,"https://www.diariomunicipal.com.br");
  try {
   const plain = radarPlainText(await fetchRadarHtml(url,request));
   if (!/\b(?:licita[çc][ãa]o|preg[ãa]o|concorr[êe]ncia|dispensa)\b/iu.test(plain)) throw new Error("Matéria sem evidência de licitação");
   notices.push(parseRadarNotice({source:"amm-mg",url:url.href,title:"Matéria AMM-MG "+id,publicationId:id,state:"review"},plain));
  } catch(error) { failures.push(id+": "+(error instanceof Error?error.message:"unknown")); }
  finally { await new Promise<void>(resolve=>setTimeout(resolve,1100)); }
 }
 return {notices,failures};
}

/** Discover AMM-MG matter links from the public daily index. Fail closed if the
 * index exposes no matter links; do not fabricate identifiers or guess APIs. */
export function buildAmmMgSearch(from: Date, to: Date, title: string, page = 1): URL {
  if (!Number.isFinite(+from) || !Number.isFinite(+to) || from > to || !Number.isInteger(page) || page < 1 || page > 2 || !["pregão", "licitação", "dispensa"].includes(title)) throw new Error("Invalid AMM-MG search");
  const url = new URL("/amm-mg/pesquisar", "https://www.diariomunicipal.com.br");
  const date = (d: Date) => d.toISOString().slice(0, 10);
  url.searchParams.set("busca_avancada[dataInicio]", date(from));
  url.searchParams.set("busca_avancada[dataFim]", date(to));
  url.searchParams.set("busca_avancada[titulo]", title);
  url.searchParams.set("busca_avancada[ordenacao]", "recente");
  url.searchParams.set("busca_avancada[pagina]", String(page));
  return url;
}
/** Uses the public search form's documented query fields; never circumvents a challenge. */
export async function runAmmMgDiscovery(now = new Date(), request: typeof fetch = fetch): Promise<{notices: RadarNotice[]; failures: string[]}> {
  const from = new Date(+now - 7 * 86400000);
  const candidates = new Map<string, RadarCandidate>();
  const failures: string[] = [];
  for (const term of ["pregão", "licitação", "dispensa"]) {
    for (let page = 1; page <= 2; page++) {
      try {
        const html = await fetchRadarHtml(buildAmmMgSearch(from, now, term, page), request);
        if (/captcha|acesso automatizado bloqueado|verifique que voc[eê] [eé] humano/iu.test(radarPlainText(html))) throw new Error("Portal exige verificação humana");
        const links = discoverRadarLinks(html, "amm-mg");
        for (const link of links) candidates.set(link.publicationId, link);
        if (!links.length) break;
      } catch (error) {
        failures.push("Busca " + term + " página " + page + ": " + (error instanceof Error ? error.message : "unknown"));
        break;
      }
      await new Promise<void>(resolve => setTimeout(resolve, 1100));
    }
  }
  if (!candidates.size) throw new Error("AMM-MG: pesquisa pública não retornou links de matérias; " + failures.join("; "));
  const notices: RadarNotice[] = [];
  for (const link of [...candidates.values()].slice(0, 12)) {
    try {
      const plain = radarPlainText(await fetchRadarHtml(new URL(link.url), request));
      if (/\\b(?:aviso de licita[çc][ãa]o|preg[ãa]o eletr[ôo]nico|concorr[êe]ncia eletr[ôo]nica|aviso de dispensa|credenciamento)\\b/iu.test(plain)) notices.push(parseRadarNotice(link, plain));
    } catch (error) {
      failures.push(link.publicationId + ": " + (error instanceof Error ? error.message : "unknown"));
    }
    await new Promise<void>(resolve => setTimeout(resolve, 1100));
  }
  return { notices, failures };
}
