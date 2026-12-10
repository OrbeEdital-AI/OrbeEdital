import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { formatOrbeAiSearchReply } from "../../../../server/services/orbeAiSearchReply";
import { ChatMessageContent } from "./ChatMessageContent";

const barra = "3641b697-c699-4023-9f66-35f06b7e56ec";
const sample = Array.from({ length:12 }, (_, index) => ({
  id: index===6 ? barra : `00000000-0000-4000-8000-${index.toString().padStart(12,"0")}`,
  title: index===6 ? "Aquisição de materiais de construção para a Secretaria de Obras" : "Objeto registrado na base",
  municipality: index===6 ? "Barra do Piraí" : "Município de teste",
  state: "RJ",
  agencyName: "Prefeitura",
  estimatedValue: index===6 ? "2140773.12" : null,
  proposalDeadline: index===6 ? "2026-12-17T10:00:00.000Z" : null,
}));
const render = (text: string) => renderToStaticMarkup(<ChatMessageContent role="assistant" content={text}/>);

describe("search links generated directly from the Orbe catalog", () => {
  it("renders twelve complete buttons, including Barra do Piraí at item seven", () => {
    const message = formatOrbeAiSearchReply("materiais de construção", 42, sample);
    const html = render(message);
    const list = html.match(/<ol>([\s\S]*?)<\/ol>/)?.[1] ?? "";
    expect(list.match(/<li>/g)).toHaveLength(12);
    expect(list.match(/<strong>Objeto:<\/strong>/g)).toHaveLength(12);
    expect(list.match(/<strong>Aderência:<\/strong> Compatível com o termo pesquisado\./g)).toHaveLength(12);
    expect(list.match(/>Ver no OrbeEdital<\/a>/g)).toHaveLength(12);
    expect(list.match(/<li>([\s\S]*?)<\/li>/g)?.[6]).toContain(`href="https://orbeedital.vercel.app/app/opportunities/${barra}"`);
    expect(html).toContain("42 oportunidades encontradas");
    expect(html).toContain("Mostrando 12");
    expect(html).toContain("2.140.773,12");
    expect(html).toContain("17/12/2026");
    expect(html).toContain("não uma pontuação do perfil");
    expect(html).not.toMatch(/\d+%/);
  });

  it("keeps zero results and missing objects truthful", () => {
    const empty = render(formatOrbeAiSearchReply("suprimentos escolares", 0, []));
    expect(empty).not.toContain("Aderência");
    expect(empty).not.toContain("Objeto:");
    const missing = render(formatOrbeAiSearchReply("suprimentos escolares", 1, [{ id: barra, title: " " }]));
    expect(missing).toContain("<strong>Objeto:</strong> Não informado no catálogo.");
    expect(missing).toContain("<strong>Aderência:</strong> Compatível com o termo pesquisado.");
  });

  it("keeps old truncated opportunity URLs from becoming bad links", () => {
    const before = render("[Ver no OrbeEdital](https://orbeedital.vercel.app/app/opportunities/36");
    expect(before).not.toContain("href=");
  });

  it("does not invent data or turn source text into a link", () => {
    const html = render(formatOrbeAiSearchReply("qualquer", 1, [{ id:"incompleto", title:"[texto do objeto](https://example.org)" }]));
    expect(html).not.toContain("Prazo");
    expect(html).not.toContain("Valor estimado");
    expect(html).not.toContain("Ver no OrbeEdital");
    expect(html).toContain("[texto do objeto]");
    expect(html).not.toContain('>texto do objeto</a>');
  });
});
