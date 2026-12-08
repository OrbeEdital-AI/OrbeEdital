import { isRadarChangeTitle } from "../connectors/orberadar-deadline";
import { findPublishedProposalDeadline } from "../connectors/orberadar-deadline";
import type { RadarNotice } from "../connectors/orberadar-notice";
import { trackedPncpUrls, parseTrackedSnapshot } from "./trackedPncp";

type Official = { status: "open"|"not_open"; url: string; checkedAt: string; deadline: string|null };

export async function verifyRadarPncp(notice: RadarNotice, request: typeof fetch, now = new Date()): Promise<Official|null> {
  const control = notice.pncpControl;
  const urls = control ? trackedPncpUrls(control) : null;
  if (!control || !urls || !notice.procurementNumber) return null;
  const identity = /^(\d+)\s*\/\s*(20\d{2})$/.exec(notice.procurementNumber);
  if (!identity || !control.endsWith("/"+identity[2])) return null;
  try {
    const response = await request(urls.detail,{ signal: AbortSignal.timeout(20_000), headers: { Accept:"application/json" },redirect:"error",cache:"no-store" });
    if (!response.ok || !response.headers.get("content-type")?.includes("json")) return null;
    const reader = response.body?.getReader();
    if (!reader) return null;
    const decoder = new TextDecoder();
    let json = "", bytes = 0;
    try {
      for (;;) {
        const part = await reader.read();
        if (part.done) break;
        bytes += part.value.byteLength;
        if (bytes > 256_000) return null;
        json += decoder.decode(part.value,{stream:true});
      }
    } finally {
      void reader.cancel().catch(()=>undefined);
    }
    const raw = JSON.parse(json+decoder.decode()) as Record<string,unknown>|null;
    const snap = parseTrackedSnapshot(raw,control);
    const numerator = String(raw?.numeroCompra??"").trim();
    const rawNumber = /^(\d+)(?:\s*\/\s*(20\d{2}))?$/.exec(numerator);
    if (!snap?.status || !rawNumber || Number(identity[1])!==Number(rawNumber[1]) ||
        (rawNumber[2] && rawNumber[2]!==identity[2]) || String(raw?.anoCompra)!==identity[2]) return null;
    if (["closed","suspended","revoked","annulled","homologated","awarded"].includes(snap.status)) {
      return {status:"not_open",url:urls.publicUrl,checkedAt:now.toISOString(),deadline:snap.deadline?.toISOString()??null};
    }
    const openingRaw = typeof raw?.dataAberturaProposta==="string" ? raw.dataAberturaProposta : "";
    if (!/^20\d{2}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})?$/.test(openingRaw)) return null;
    const opening = new Date(openingRaw+(/(?:Z|[+-]\d{2}:\d{2})$/.test(openingRaw)?"":"-03:00"));
    const explicitState=typeof raw?.situacaoCompraNome==="string"
      ? raw.situacaoCompraNome.normalize("NFD").replace(/[\u0300-\u036f]/g,"").trim().toLowerCase() : "";
    if (!snap.deadline || !Number.isFinite(+opening) || opening>=snap.deadline ||
        !["recebendo propostas","recebimento de propostas","aberta para recebimento de propostas"].includes(explicitState)) return null;
    return {status:opening<=now && now<snap.deadline ? "open":"not_open",url:urls.publicUrl,checkedAt:now.toISOString(),deadline:snap.deadline.toISOString()};
  } catch { return null; }
}

export type RadarClassification = "published_to_catalog"|"already_in_catalog"|"published_deadline"|"expired_deadline"|"possible_duplicate"|"needs_evidence"|"changed_notice"|"manual_verified"|"rejected"|"source_closed";
const rec = (value:unknown): Record<string,unknown> => value && typeof value==="object" && !Array.isArray(value) ? value as Record<string,unknown> : {};
export function classifyRadarRecord(payload:unknown, reviewStatus:string, now:Date, manualDeadline:Date|null, catalogOpportunityId:string|null = null) {
  const p=rec(payload);
  const verification=rec(p.officialVerification);
  const officialTime=typeof verification.checkedAt==="string" ? Date.parse(verification.checkedAt) : NaN;
  const officialDeadline=typeof verification.deadline==="string" ? Date.parse(verification.deadline) : NaN;
  const fresh=Number.isFinite(officialTime) && officialTime<=+now && +now-officialTime<=8*3_600_000;
  const officialValue=verification.status;
  const officialStatus=(fresh && (officialValue==="not_open" || officialValue==="open" && Number.isFinite(officialDeadline) && +now<officialDeadline))
    ? officialValue as "open"|"not_open" : undefined;
  const officialUrl=officialStatus && typeof verification.url==="string" && /^https:\/\/pncp\.gov\.br\/app\/editais\/\d{14}\/20\d{2}\/\d+$/.test(verification.url) ? verification.url : null;
  const legacyEvidence=typeof p.deadlineEvidence==="string" ? p.deadlineEvidence : "";
  const published = findPublishedProposalDeadline(legacyEvidence)?.deadline ?? null;
  const result=(automaticStatus:RadarClassification,automaticReason:string,publishedDeadline=published)=>({
    automaticStatus,automaticReason,publishedDeadline,officialStatus:officialUrl?officialStatus:undefined,officialUrl,
    officialCheckedAt:officialUrl?new Date(officialTime).toISOString():null,
  });
  const publication=rec(p.radarPublication);
  if(catalogOpportunityId && publication.opportunityId===catalogOpportunityId) {
    if(publication.status==="published") return result("published_to_catalog","Publicado pelo OrbeRadar em Oportunidades.");
    if(publication.status==="already_present") return result("already_in_catalog","Já constava em Oportunidades; o Radar não criou outro registro.");
  }
  if(reviewStatus==="rejected") return {...result("rejected","Candidato descartado na revisão."),officialStatus:undefined,officialUrl:null,officialCheckedAt:null};
  if(reviewStatus==="verified" && manualDeadline && manualDeadline>now) return result("manual_verified","Prazo confirmado em revisão manual.",manualDeadline.toISOString());
  if(reviewStatus==="verified" && manualDeadline && manualDeadline<=now) return result("expired_deadline","O prazo que havia sido registrado em revisão manual já passou.",manualDeadline.toISOString());
  if(typeof p.sourceStatus==="string" && /^(?:homologad[oa]|adjudicad[oa]|encerrad[oa]|suspens[oa]|revogad[oa]|anulad[oa]|cancelad[oa]|desert[oa]|fracassad[oa])$/iu.test(p.sourceStatus)) {
    return result("source_closed","O catálogo de origem informa uma situação que não confirma recebimento de propostas.");
  }
  if(typeof p.title==="string" && isRadarChangeTitle(p.title)) return result("changed_notice","O diário publicou um ato de alteração. A situação de outro registro não é inferida por semelhança.");
  if(Array.isArray(p.matches) && p.matches.length) return result("possible_duplicate","Há correspondências possíveis no catálogo, sem fusão automática.");
  const licitaCheck=rec(p.licitaValidation);
  if(licitaCheck.status==="unavailable") return result("needs_evidence","A verificação no PNCP não foi concluída. O aviso não foi publicado.");
  if(licitaCheck.status==="not_confirmed") return result("needs_evidence","Não houve confirmação inequívoca de proposta aberta no PNCP. O aviso não foi publicado.");
  if(!published) return result("needs_evidence","O aviso não traz um prazo de propostas inequívoco. A data da sessão não é usada como prazo.");
  if(Date.parse(published)<=+now) return result("expired_deadline","O prazo publicado no diário passou. Uma eventual prorrogação deve ser confirmada na origem.");
  return result("published_deadline","O diário informa este prazo. Isso, sozinho, não comprova que o certame esteja recebendo propostas.");
}
