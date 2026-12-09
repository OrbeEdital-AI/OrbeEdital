export const SITE = "https://orbeedital.vercel.app";
export const PUBLIC_PAGES = {
  "/": {
    title: "Licitações públicas e editais do PNCP e Compras.gov.br | OrbeEdital",
    description: "Pesquise licitações públicas, pregões eletrônicos e avisos de contratação do PNCP e Compras.gov.br. Filtre por estado e confira os prazos na fonte oficial.",
    output: "index.html",
  },
  "/plans": {
    title: "Planos de pesquisa e acompanhamento de licitações | OrbeEdital",
    description: "Compare os planos do OrbeEdital para pesquisar editais, salvar oportunidades e acompanhar licitações públicas.",
    output: "seo-pages/plans.html",
  },
  "/terms": {
    title: "Termos e Condições de Uso | OrbeEdital",
    description: "Consulte as condições de uso do OrbeEdital, as regras da assinatura e os limites da plataforma.",
    output: "seo-pages/terms.html",
  },
  "/privacy": {
    title: "Política de Privacidade | OrbeEdital",
    description: "Saiba como o OrbeEdital trata dados pessoais e como entrar em contato para exercer seus direitos.",
    output: "seo-pages/privacy.html",
  },
  "/guias/como-encontrar-licitacoes-abertas": {
    title: "Como encontrar licitações abertas: guia para fornecedores | OrbeEdital",
    description: "Aprenda a localizar editais abertos, filtrar por produto e região e conferir o prazo de envio de propostas na fonte oficial.",
    output: "seo-pages/encontrar-licitacoes.html",
  },
  "/guias/como-acompanhar-editais-do-pncp": {
    title: "Como acompanhar editais do PNCP: prazos e retificações | OrbeEdital",
    description: "Veja como identificar um edital do PNCP, encontrar os anexos corretos e acompanhar alterações no prazo de propostas.",
    output: "seo-pages/acompanhar-pncp.html",
  },
} as const;

export type PublicPath = keyof typeof PUBLIC_PAGES;
export function publicMetadata(path: string) {
  return Object.hasOwn(PUBLIC_PAGES, path) ? PUBLIC_PAGES[path as PublicPath] : undefined;
}
