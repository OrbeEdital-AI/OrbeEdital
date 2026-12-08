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

