type SearchResult = {
  id: string;
  title: string;
  municipality?: string | null;
  state?: string | null;
  agencyName?: string | null;
  estimatedValue?: string | number | null;
  proposalDeadline?: Date | string | null;
};

const number = new Intl.NumberFormat("pt-BR");
const currency = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const date = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: "America/Sao_Paulo" });
const opportunityId = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

// Source titles and organization names are text, not Markdown instructions.
const plain = (value: string) => value.replace(/\s+/g, " ").trim().replace(/[\\`*_[\]<>~]/g, char => "\\" + char);

export function formatOrbeAiSearchReply(query: string, total: number, items: SearchResult[]) {
  if (!total) return `Não encontrei oportunidades abertas com **${plain(query)}** na base sincronizada. Tente uma expressão mais curta.`;
  if (!items.length) return `Encontrei **${number.format(total)}** na base, mas esta página não tem resultados. Volte à primeira página.`;
  const heading = total === 1 ? "**1 oportunidade encontrada**" : `**${number.format(total)} oportunidades encontradas**`;
  const intro = `${heading} para “${plain(query)}”. ${total > items.length ? `Mostrando ${number.format(items.length)}.` : ""}`.trim();
  const blocks = items.map((item, index) => {
    const location = [item.municipality, item.state].filter(Boolean).map(value => plain(value!)).join("/");
    const organization = item.agencyName ? plain(item.agencyName) : "Oportunidade";
    const details = [];
    const deadline = item.proposalDeadline ? new Date(item.proposalDeadline) : null;
    if (deadline && Number.isFinite(deadline.getTime())) details.push(`**Prazo:** ${date.format(deadline)} (Brasília)`);
    const value = item.estimatedValue;
    if (value !== null && value !== undefined && value !== "" && Number.isFinite(Number(value))) details.push(`**Valor estimado:** ${currency.format(Number(value))}`);
    const indent = " ".repeat(String(index + 1).length + 2);
    const link = opportunityId.test(item.id) ? `${indent}[Ver no OrbeEdital](https://orbeedital.vercel.app/app/opportunities/${item.id})` : "";
    return [
      `${index + 1}. **${organization}${location ? " · " + location : ""}**`,
      "",
      `${indent}**Objeto:** ${plain(item.title) || "Não informado no catálogo."}`,
      `\n${indent}**Aderência:** Compatível com o termo pesquisado.`,
      details.length ? `\n${indent}${details.join(" · ")}` : "",
      link ? "\n" + link : "",
    ].filter((line, i) => line || i === 1).join("\n");
  });
  return [intro, blocks.join("\n\n"), "A aderência indica correspondência com a busca, não uma pontuação do perfil. Confirme o prazo e os itens na fonte oficial."].join("\n\n");
}
