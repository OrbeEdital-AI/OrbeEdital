import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SupportConversation } from "./SupportConversation";

const createdAt = new Date("2026-12-09T14:00:00Z");
const messages = [
  { id: "a", senderUserId: "customer", body: "Oi, preciso de ajuda", createdAt, isInternal: false },
  { id: "b", senderUserId: "agent", senderName: "Ana", body: "Olá, posso ajudar", createdAt, isInternal: false },
  { id: "c", senderUserId: "other-agent", body: "Estamos verificando", createdAt, isInternal: false },
  { id: "d", senderUserId: "agent", senderName: "Ana", body: "Detalhe reservado", createdAt, isInternal: true },
];
const sides = (html: string) => [...html.matchAll(/data-message-side="([^"]+)"/g)].map(match => match[1]);

describe("SupportConversation", () => {
  it("shows customer messages on the right and hides internal notes on the client", () => {
    const html = renderToStaticMarkup(<SupportConversation audience="customer" customerId="customer" messages={messages}/>);
    expect(sides(html)).toEqual(["outgoing", "incoming", "incoming"]);
    expect(html).toContain("Você");
    expect(html).toContain("Suporte OrbeEdital");
    expect(html).not.toContain("Detalhe reservado");
  });

  it("uses the ticket owner to place all support replies on the right in the admin", () => {
    const html = renderToStaticMarkup(<SupportConversation audience="admin" customerId="customer" customerName="Lucas" messages={messages}/>);
    expect(sides(html)).toEqual(["incoming", "outgoing", "outgoing", "internal"]);
    for (const label of ["Lucas", "Ana", "Equipe OrbeEdital", "Nota interna", "Detalhe reservado"]) expect(html).toContain(label);
    expect(html).toContain('dateTime="2026-12-09T14:00:00.000Z"');
  });
});
