import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ChatMessageContent } from "./ChatMessageContent";

const id = "ebb87567-171a-455d-a9a5-02f418460dc3";
const official = "https://orbeedital.vercel.app/app/opportunities/" + id;
const render = (content: string, role: "user" | "assistant" = "assistant") =>
  renderToStaticMarkup(<ChatMessageContent content={content} role={role}/>);

describe("Orbe IA chat formatting", () => {
  it("renders a saved Radar response as a real list with bold labels and a clean button", () => {
    const markdown = `Encontrei **4 oportunidades compatíveis**.

1. **Órgão de exemplo**

   * **Objeto:** Equipamentos audiovisuais.
   * **Aderência:** 25%.
   * [**svgVer no OrbeEdital**](${official} "${official}")
2. **Outro órgão**
   * **Prazo:** 17/12/2026.

### Próximo passo
Confira o Termo de Referência.`;
    const html = render(markdown);
    expect(html).toContain("<strong>4 oportunidades compatíveis</strong>");
    expect(html).toContain("<strong>Objeto:</strong>");
    expect(html).toContain("<strong>Aderência:</strong>");
    expect(html).toContain("<ol>");
    expect(html).toContain("<ul>");
    expect(html).toContain("<h3>Próximo passo</h3>");
    expect(html).toContain(`href="${official}"`);
    expect(html).toContain(">Ver no OrbeEdital</a>");
    expect(html).not.toContain("svgVer");
    expect(html).not.toContain("**");
  });

  it("keeps bare legacy links and preserves the source label for external URLs", () => {
    const html = render(`${official}\n\n[Fonte oficial](https://pncp.gov.br/app/editais)`);
    expect(html).toContain(">Ver no OrbeEdital</a>");
    expect(html).toContain(">Fonte oficial</a>");
    expect(html).toContain('rel="noopener noreferrer"');
  });

  it("does not badge an external URL that only looks like an Orbe opportunity link", () => {
    const html = render(`[Página externa](https://example.org/app/opportunities/${id})`);
    expect(html).toContain(">Página externa</a>");
    expect(html).not.toContain("Ver no OrbeEdital");
  });

  it("skips raw HTML and remote images and does not link unsupported schemes", () => {
    const html = render('<mark>HTML</mark>\n\n![Ilustração](https://example.org/recurso.png)\n\n[Contato](mailto:teste@example.org)');
    expect(html).not.toContain("<mark>");
    expect(html).not.toContain("<img");
    expect(html).not.toContain("href=");
    expect(html).toContain("Contato");
  });

  it("keeps messages sent by the customer as literal text", () => {
    const html = render(`**teste** ${official}`,"user");
    expect(html).toContain("**teste**");
    expect(html).not.toContain("<strong>");
    expect(html).not.toContain("<a ");
  });
});
