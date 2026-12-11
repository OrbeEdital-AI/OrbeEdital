// Conservative product-family expansion. A proposal must still have a real
// indexed item, and match the same location, value, freshness and deadline rules.
type Family = {
  label: string;
  signals: string[];
  items: string[];
  excluded?: string[];
  combinedSegments?: string[];
};

const relatedFamilies: Family[] = [
  { label: "Áudio portátil e amplificação", signals: ["amplificador de voz", "sistema de sonorização", "áudio profissional", "equipamento de sonorização"],
    items: ["caixa de som portátil", "caixas de som portáteis", "caixa de som amplificada", "microfone de lapela sem fio", "megafone portátil"],
    excluded: ["automotivo", "som automotivo", "alarme", "viatura"] },
  { label: "Estrutura e tratamento acústico", signals: ["cabine acústica", "tratamento acústico", "isolamento acústico"],
    items: ["painel acústico", "revestimento acústico para parede", "cabine de gravação acústica", "divisória acústica"],
    excluded: ["proteção auditiva", "audiometria"] },
  { label: "Armazenamento e recarga de dispositivos", signals: ["carro de recarga", "carrinho de recarga", "armário de recarga", "gabinete de recarga"],
    items: ["armário para recarga de tablets", "armário para carregamento de notebooks", "estação de recarga para tablets", "gabinete para armazenamento e recarga de dispositivos", "carrinho de carregamento de notebooks"],
    excluded: ["veículo elétrico", "carregador veicular", "estação veicular"] },
  { label: "Tecnologia para sala de aula", signals: ["tecnologia educacional", "equipamento pedagógico digital"], combinedSegments: ["educação", "tecnologia"],
    items: ["lousa digital interativa", "painel interativo para sala de aula", "projetor interativo para sala de aula", "kit de robótica educacional"] },
  { label: "Climatização", signals: ["climatização", "ar condicionado", "manutenção de ar condicionado"],
    items: ["climatizador evaporativo", "cortina de ar", "filtro para ar condicionado"] },
  { label: "Rede e conectividade", signals: ["infraestrutura de rede", "rede de computadores", "cabeamento estruturado", "roteador de rede"],
    items: ["switch de rede gerenciável", "ponto de acesso sem fio", "patch panel categoria 6", "rack para rede de dados"] },
  { label: "Mobiliário escolar", signals: ["mobiliário escolar", "carteira escolar", "conjunto escolar"],
    items: ["mesa escolar acessível", "estante para biblioteca escolar", "armário para sala de aula"] },
];

export const normalize = (value: string) => value.toLowerCase().normalize("NFD").replace(/\p{M}/gu,"").replace(/[^a-z0-9]+/g," ").trim();
const stops = new Set(["a","o","e","de","da","do","das","dos","para","com","em"]);
export const phrase = (value: string) => normalize(value).split(" ").filter(token=>token && !stops.has(token)).map(token=>token.length>4 && /[aeo]s$/.test(token) ? token.slice(0,-1):token).join(" ");
const has = (text: string, term: string) => text.includes(` ${term} `);
const familyRules = relatedFamilies.map(rule => ({
  ...rule,
  conditions: rule.signals.map(label => ({ label, term: phrase(label) })),
  evidence: rule.items.map(phrase),
  exclusions: (rule.excluded ?? []).map(phrase),
}));

export function relatedFamiliesFor(segments: string[], capabilities: string[]) {
  const segmentsOnly = new Set(segments.map(phrase));
  const phrases = [...segments, ...capabilities].map(value => ` ${phrase(value)} `);
  return familyRules.flatMap(rule => {
    const signal = rule.conditions.find(condition => phrases.some(value => has(value, condition.term)));
    if (signal) return [{ ...rule, basis: `Área do perfil: ${signal.label}` }];
    if (rule.combinedSegments?.every(segment => segmentsOnly.has(phrase(segment)))) {
      return [{ ...rule, basis: `Setores do perfil: ${rule.combinedSegments.join(" e ")}` }];
    }
    return [];
  });
}

export function relatedItemEvidence(
  item: { itemNumber: string | null; description: string },
  families: ReturnType<typeof relatedFamiliesFor>,
  directTerms: string[],
) {
  if (!families.length) return null;
  const description = item.description.replace(/\s+/g, " ").trim();
  if (!description || description.length > 480) return null;
  const text = ` ${phrase(description)} `;
  // An exact hit belongs in the existing direct section, not in suggestions.
  if (directTerms.some(term => has(text, term))) return null;
  for (const family of families) {
    if (family.exclusions.some(term => has(text, term))) continue;
    const term = family.evidence.find(term => has(text, term));
    if (term) return { term, itemNumber: item.itemNumber, description,
      related: { label: family.label, basis: family.basis } };
  }
  return null;
}
