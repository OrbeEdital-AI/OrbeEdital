import { describe, expect, it } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { opportunityTextMatch, parseOpportunityText, SEARCH_ACCENTED, SEARCH_PLAIN } from "./opportunitySearch";

const compiled = (q: string) => new PgDialect().sqlToQuery(opportunityTextMatch(sql`name`, parseOpportunityText(q)!));
describe("opportunity search", () => {
  it("maps accents without shifting Portuguese letters", () => {
    expect(SEARCH_ACCENTED).toHaveLength(SEARCH_PLAIN.length);
    expect(SEARCH_PLAIN[SEARCH_ACCENTED.indexOf("ç")]).toBe("c");
    expect(SEARCH_PLAIN[SEARCH_ACCENTED.indexOf("ú")]).toBe("u");
  });
  it("keeps every accent position in SQL aligned with user-input normalization", () => {
    const folded = (value: string) => [...value.toLowerCase()].map(letter => {
      const index = SEARCH_ACCENTED.indexOf(letter);
      return index < 0 ? letter : SEARCH_PLAIN[index] ?? "";
    }).join("");
    for (const example of ["iluminação pública", "manutenção", "açúcar", "veículo", "aquisições", "pingüim", "mañana", "vôo", "elétricos"]) {
      const phrase = parseOpportunityText(`"${example}"`)?.phrase;
      expect(folded(example)).toBe(phrase);
    }
    const title = "Registro de preços para futuras e eventuais aquisições de materiais elétricos e materiais de iluminação pública";
    const phrase = "materiais elétricos e de iluminação pública";
    expect(parseOpportunityText(phrase)?.branches?.[0].lexical).toEqual(["materiais","eletricos","iluminacao","publica"]);
    expect(parseOpportunityText(phrase)?.branches?.[0].lexical.every(term => folded(title).includes(term))).toBe(true);
    expect(folded(title)).not.toContain("hidraulicos");
  });
  it("requires correct technical values and supports unit and decimal spelling", () => {
    const result = compiled("Lixeira retangular 50L e dieta 1,5 kcal/ml");
    expect(result.sql).toContain("case when");
    expect(result.params).toContain("(?<![a-z0-9.,])50\\s*(?:l|lt|lts|litros?)\\M");
    expect(result.params).toContain("(?<![a-z0-9.,])1[.,]5(?![0-9]|[.,][0-9])");
  });
  it("keeps dimensions together and allows explicit operators", () => {
    expect(compiled("bobina 30 x 40").params).toContain("(?<![a-z0-9.,])30\\s*x\\s*40\\M");
    expect(parseOpportunityText("motoniveladora OR escavadeira")?.branches).toHaveLength(2);
    expect(parseOpportunityText("motoniveladora AND nacional")?.branches?.[0].lexical).toEqual(["motoniveladora", "nacional"]);
  });
  it("keeps a quoted phrase literal, including SQL wildcard characters", () => {
    const result = compiled('"100% algodão_a"');
    expect(result.params).toContain("%100\\% algodao\\_a%");
    expect(result.sql).not.toContain("100%");
    expect(parseOpportunityText('""')).toBeNull();
  });
  it("bounds alternative branches for large requests", () => {
    expect(parseOpportunityText(Array.from({length: 25}, (_, i) => "produto" + i).join(" OR "))?.branches?.length).toBeLessThanOrEqual(6);
  });
});

