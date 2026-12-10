import { sql } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";
import { opportunityTextMatch, parseOpportunityText, SEARCH_ACCENTED, SEARCH_PLAIN, shortAccentVariants } from "./opportunitySearch";

describe("Prefiltro leve dos termos curtos nas buscas salvas", () => {
  it("expande exatamente os acentos que a busca anterior normalizava", () => {
    expect(shortAccentVariants("som")).toEqual(["som", "sóm", "sòm", "sôm", "sõm", "söm"]);
    expect(shortAccentVariants("tv")).toEqual(["tv"]);
    expect(shortAccentVariants("ou")).toBeNull();
    expect(shortAccentVariants("2026")).toBeNull();
    expect(shortAccentVariants("amplificador")).toBeNull();
    const fold = (text: string) => Array.from(text.toLowerCase(), char => {
      const index = SEARCH_ACCENTED.indexOf(char);
      return index === -1 ? char : SEARCH_PLAIN[index];
    }).join("");
    for (const word of ["som", "tv", "br"]) {
      const variants = shortAccentVariants(word)!;
      for (const value of [...variants, ...variants.map(s => s.toUpperCase()), "caixa de som", "computador", "porta vermelha", "TV 43", "amplificação"]) {
        expect(variants.some(v => value.toLowerCase().includes(v))).toBe(fold(value).includes(word));
      }
    }
  });
  it("usa o prefiltro nos itens e mantém a verificação lexical e as frases exatas", () => {
    const dialect = new PgDialect();
    const normal = dialect.sqlToQuery(opportunityTextMatch(sql.raw("item_text"), parseOpportunityText("caixas de som portáteis")!));
    expect(normal.sql).toContain("like any");
    expect(normal.sql).toContain("to_tsvector");
    expect(normal.params).toContain("%sóm%");
    expect(normal.params).toContain("caixas portateis");
    const phrase = dialect.sqlToQuery(opportunityTextMatch(sql.raw("item_text"), parseOpportunityText('"caixas de som portáteis"')!));
    expect(phrase.sql).not.toContain("like any");
    expect(phrase.params).toContain("%caixas de som portateis%");
  });
});
