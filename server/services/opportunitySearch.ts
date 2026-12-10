import { and, or, sql, type SQL } from "drizzle-orm";

// Derive PostgreSQL's translation from the same normalization as the input.
// Include the complete Portuguese accent set, including õ.
const stripAccents = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
export const SEARCH_ACCENTED = "áàâãäåéèêëíìîïóòôõöúùûüçñ";
export const SEARCH_PLAIN = stripAccents(SEARCH_ACCENTED);
const STOP = new Set(["de", "da", "do", "das", "dos", "em", "para", "com", "um", "uma"]);
const NUM = "[0-9]+(?:[.,][0-9]+)?";
const NUM_LEFT = "(?<![a-z0-9.,])";
const NUM_RIGHT = "(?![0-9]|[.,][0-9])";
const UNITS: Readonly<Record<string, string>> = {
  l: "l|lt|lts|litros?", lt: "l|lt|lts|litros?", lts: "l|lt|lts|litros?", litro: "l|lt|lts|litros?", litros: "l|lt|lts|litros?",
  ml: "ml|mililitros?", mililitro: "ml|mililitros?", mililitros: "ml|mililitros?",
  kg: "kg|quilos?|quilogramas?", quilo: "kg|quilos?|quilogramas?", quilos: "kg|quilos?|quilogramas?",
  g: "g|gramas?", grama: "g|gramas?", gramas: "g|gramas?",
  w: "w|watts?", watt: "w|watts?", watts: "w|watts?",
  mm: "mm|milimetros?", cm: "cm|centimetros?", m: "m|metros?",
  v: "v|volts?",
};
const unitNames = Object.keys(UNITS).sort((a, b) => b.length - a.length).join("|");
const normalized = (text: string) => stripAccents(text.toLowerCase()).trim();
// For a short Latin qualifier, expanding only the characters changed by
// translate() is cheaper than normalizing every long item description.
export function shortAccentVariants(term: string): string[] | null {
  if (!/^[a-z]{2,3}$/.test(term)) return null;
  let variants = [""];
  for (const letter of term) {
    const equivalents = [letter, ...Array.from(SEARCH_ACCENTED).filter((_, index) => SEARCH_PLAIN[index] === letter)];
    if (variants.length * equivalents.length > 6) return null;
    variants = variants.flatMap(prefix => equivalents.map(value => prefix + value));
  }
  return variants;
}
const escapeLike = (term: string) => term.replace(/[\\%_]/g, "\\$&");
const numPattern = (term: string) => term.replace(/[.,]/g, "[.,]");
const numVariants = (term: string) => /[.,]/.test(term) ? [term.replace(",", "."), term.replace(".", ",")] : [term];
type Check = { coarse: string[]; expression?: string };
type Clause = { lexical: string[]; technical: Check[] };
export type OpportunityTextQuery = { phrase: string; branches?: never } | { phrase?: never; branches: Clause[] };

export function parseOpportunityText(input: string): OpportunityTextQuery | null {
  const text = input.trim().slice(0, 480);
  const quote = /^["“]([\s\S]*)["”]$/.exec(text);
  if (quote) {
    const phrase = normalized(quote[1]);
    return phrase ? { phrase } : null;
  }
  let budget = 24;
  const branches = text.split(/\s+OR\s+/).slice(0, 6).map(part => {
    let source = normalized(part.replace(/\s+AND\s+/g, " "));
    const technical: Check[] = [];
    const push = (check: Check) => { if (budget > 0) { technical.push(check); budget--; } };
    source = source.replace(new RegExp(`\\b(${NUM})\\s*x\\s*(${NUM})\\b`, "g"), (_, a: string, b: string) => {
      push({ coarse: numVariants(a), expression: `${NUM_LEFT}${numPattern(a)}\\s*x\\s*${numPattern(b)}\\M` });
      return " ";
    });
    source = source.replace(new RegExp(`\\b(${NUM})\\s*(${unitNames})\\b`, "g"), (_, n: string, unit: string) => {
      push({ coarse: numVariants(n), expression: `${NUM_LEFT}${numPattern(n)}\\s*(?:${UNITS[unit]})\\M` });
      return " ";
    });
    const lexical: string[] = [];
    const tokens = (source.match(/[a-z0-9]+(?:[.,][0-9]+)?/g) ?? []).filter(term => !STOP.has(term));
    for (const term of new Set(tokens)) {
      if (!budget) break;
      if (/^[a-z]{4,}$/.test(term)) { lexical.push(term); budget--; }
      else if (/^[0-9]+(?:[.,][0-9]+)?$/.test(term)) {
        push({ coarse: numVariants(term), expression: `${NUM_LEFT}${numPattern(term)}${NUM_RIGHT}` });
      } else if (/[a-z]/.test(term) && /[0-9]/.test(term)) {
        push({ coarse: [term], expression: `\\m${term.replace(/[.,]/g, "\\$&")}\\M` });
      } else { push({ coarse: [term] }); }
    }
    return { lexical, technical };
  }).filter(branch => branch.lexical.length || branch.technical.length);
  return branches.length ? { branches } : null;
}

export function opportunityTextMatch(field: SQL, query: OpportunityTextQuery): SQL {
  const value = sql`translate(lower(${field}), ${SEARCH_ACCENTED}, ${SEARCH_PLAIN})`;
  const like = (t: string) => sql`${value} like ${"%" + escapeLike(t) + "%"}`;
  const probe = (t: string) => {
    // Numeric fragments are unchanged by accent folding.
    const variants = shortAccentVariants(t);
    if (variants) {
      return sql`lower(${field}) like any (array[${sql.join(variants.map(form => sql`${"%" + form + "%"}`), sql`, `)}])`;
    }
    const cheapValue = /^[0-9.,]+$/.test(t) ? field : value;
    return sql`${cheapValue} like ${"%" + escapeLike(t) + "%"}`;
  };
  if (query.phrase !== undefined) return like(query.phrase);
  return or(...query.branches.map(branch => {
    const prefilter = and(...branch.technical.map(t => or(...t.coarse.map(probe))!));
    const lexical = branch.lexical.length ? or(
      and(...branch.lexical.map(like))!,
      sql`to_tsvector('portuguese', ${field}) @@ plainto_tsquery('portuguese', ${branch.lexical.join(" ")})`,
    ) : undefined;
    const exact = and(...branch.technical.flatMap(t => t.expression ? [sql`${value} ~ ${t.expression}`] : []));
    // Check cheap literal fragments before doing regex or stemming over a row.
    return prefilter ? sql`case when ${prefilter} then (${and(lexical, exact) ?? sql`true`}) else false end` : lexical!;
  }))!;
}

