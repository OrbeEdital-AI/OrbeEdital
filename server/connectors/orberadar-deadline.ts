/**
 * Extract only an explicit proposal cutoff, not an opening date or dispute time.
 * The public gazette attests the published deadline, not the current bidding status.
 */
const dateFirst = /^(?:dia\s+)?(\d{2})\/(\d{2})\/(20\d{2})\s*(?:,?\s*(?:às|as|[aà]s))\s*(\d{1,2})[:h](\d{2})(?:min)?(?:\s*(?:horas|h))?[. ]*\(?hor[aá]rio\s+de\s+Bras[ií]lia(?:\s*[-–]\s*DF)?\)?/iu;
const timeFirst = /^(?:às|as|[aà]s)\s*(\d{1,2})[:h](\d{2})(?:min)?\s*(?:do\s+)?dia\s+(\d{2})\/(\d{2})\/(20\d{2})\s*\(?hor[aá]rio\s+de\s+Bras[ií]lia(?:\s*[-–]\s*DF)?\)?/iu;
const deadlineMarker = /\b(?:(?:encerramento|prazo final|limite|t[eé]rmino|fim)\s+(?:(?:do |de |para )?(?:recebimento|envio|entrega)\s+)?(?:das |de |da )?propostas?|(?:recebimento|envio|entrega|acolhimento)\s+(?:de |das )?propostas\s+(?:at[eé]|se encerra)|(?:data|hor[aá]rio)\s+limite\s+(?:para\s+)?(?:recebimento|envio)\s+(?:das |de )?propostas)\s*[:–-]?\s*/giu;

const labelledInterval = /\b(?:recebimento|envio|entrega)\s+(?:das |de )?propostas(?:\s+de\s+pre[çc]os)?\s*[:–-]\s*(?:das?|a partir das?)\s+(\d{1,2})[:h](\d{2})(?:min)?\s*(?:horas|h)?\s+do\s+dia\s+(\d{2})\/(\d{2})\/(20\d{2})\s+(?:at[eé]\s+)?(?:às|as|[aà]s)\s+(\d{1,2})[:h](\d{2})(?:min)?\s*(?:horas|h)?\s+do\s+dia\s+(\d{2})\/(\d{2})\/(20\d{2})/giu;

function localInstant(day:string, month:string, year:string, hour:string, minute:string): Date|null {
  const local=`${year}-${month}-${day}T${hour.padStart(2,"0")}:${minute}`;
  const instant=new Date(local+":00-03:00");
  return Number.isFinite(+instant) && new Date(+instant-10_800_000).toISOString().slice(0,16)===local ? instant : null;
}

export function findPublishedProposalDeadline(text: string): { deadline: string; evidence: string } | null {
  const normalized = text.normalize("NFKC").replace(/\s+/g," ");
  const matches = [...normalized.matchAll(deadlineMarker)];
  const found = new Map<string, {deadline:string;evidence:string}>();
  for(const marker of matches) {
    const offset = marker.index! + marker[0].length;
    const tail = normalized.slice(offset, offset + 125);
    const date = dateFirst.exec(tail);
    const reversed = date ? null : timeFirst.exec(tail);
    if (!date && !reversed) continue;
    const [,day,month,year,hour,minute] = date ?? ["",reversed![3],reversed![4],reversed![5],reversed![1],reversed![2]];
    const instant=localInstant(day,month,year,hour,minute);
    if(!instant) continue;
    const match = (date ?? reversed)![0].trim();
    // Alternatives immediately after a stated deadline are not a unique cutoff.
    if (/^\s*(?:,\s*)?(?:ou|e\/ou|ou ainda)\b/iu.test(tail.slice((date ?? reversed)![0].length))) return null;
    const deadline=instant.toISOString();
    found.set(deadline,{deadline,evidence:marker[0]+match});
  }
  const zone = /\brefer[êe]ncia de hor[aá]rio\s*[:–-]\s*hor[aá]rio de Bras[ií]lia(?:\s*[/–-]\s*DF)?/iu.exec(normalized);
  if(zone && !/hor[aá]rio\s+(?:local|d[eo] Mato Grosso|de Cuiab[aá])/iu.test(normalized)) {
    for(const range of normalized.matchAll(labelledInterval)) {
      const start=localInstant(range[3],range[4],range[5],range[1],range[2]);
      const end=localInstant(range[8],range[9],range[10],range[6],range[7]);
      if(!start||!end||start>=end) continue;
      if(/^\s*(?:,\s*)?(?:ou|e\/ou)\b/iu.test(normalized.slice(range.index!+range[0].length))) return null;
      const deadline=end.toISOString();
      found.set(deadline,{deadline,evidence:range[0]+" · "+zone[0]});
    }
  }
  return found.size===1 ? found.values().next().value ?? null : null;
}

export const isRadarChangeTitle = (value:string) => /\b(?:retifica[çc][ãa]o|reabertura|suspens[ãa]o|revoga[çc][ãa]o|anula[çc][ãa]o|prorroga[çc][ãa]o|adiamento)\b/iu.test(value);

export function noticePncpControl(html: string, text: string) {
  const controls = new Set<string>();
  for (const match of text.matchAll(/(?:controle\s+(?:da contratação\s+)?PNCP|ID\s+(?:da contratação\s+)?PNCP)\s*[:–-]?\s*(\d{14}-1-\d{6,12}\/20\d{2})\b/giu)) controls.add(match[1]);
  const body = /<div\b[^>]*\bid=["']publication-text["'][^>]*>([\s\S]+)/iu.exec(html)?.[1] ?? "";
  for (const match of body.matchAll(/\bhref\s*=\s*["']https:\/\/pncp\.gov\.br\/app\/editais\/(\d{14})\/(20\d{2})\/([1-9]\d{0,11})\/?(?:[?#][^"']*)?["']/giu)) {
    controls.add(`${match[1]}-1-${match[3].padStart(6,"0")}/${match[2]}`);
  }
  return controls.size === 1 ? controls.values().next().value ?? null : null;
}

