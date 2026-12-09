import BrandMark from "@/components/BrandMark";

export const GUIDE_PATHS = {
  search: "/guias/como-encontrar-licitacoes-abertas",
  tracking: "/guias/como-acompanhar-editais-do-pncp",
} as const;

export function ProcurementGuide({ kind }: { kind: keyof typeof GUIDE_PATHS }) {
  const search = kind === "search";
  return <main className="min-h-screen bg-[#f4f8fb] text-slate-800">
    <header className="border-b border-slate-200 bg-white">
      <nav aria-label="Navegação principal" className="mx-auto flex max-w-5xl items-center justify-between gap-3 px-5 py-4">
        <a href="/" aria-label="OrbeEdital, início"><BrandMark /></a>
        <a href="/plans" className="rounded-full bg-[#0c3153] px-4 py-2 text-sm font-semibold text-white">Ver planos</a>
      </nav>
    </header>
    <article className="mx-auto max-w-3xl px-5 pb-16 pt-10 text-base leading-8">
      <p className="text-xs font-bold uppercase tracking-widest text-cyan-800">Guia para fornecedores</p>
      <h1 className="mt-3 text-3xl font-bold leading-tight tracking-tight text-[#102B4E] sm:text-5xl">
        {search ? "Como encontrar licitações abertas" : "Como acompanhar editais do PNCP"}
      </h1>
      {search ? <>
        <p className="mt-6">Uma boa pesquisa vai além de achar um edital recente. O objetivo é encontrar um processo que aceite propostas no momento, corresponda ao que sua empresa fornece e tenha prazo e condições viáveis.</p>
        <h2 className="mt-8 text-xl font-bold text-[#102B4E]">1. Comece pelo objeto e pela área que você atende</h2>
        <p>Pesquise o produto ou serviço como ele pode aparecer no edital. Se você vende luminárias, por exemplo, tente também “iluminação pública” ou “luminária LED”. Depois, use filtros de UF e de fonte para concentrar a busca nos locais onde consegue entregar.</p>
        <h2 className="mt-8 text-xl font-bold text-[#102B4E]">2. Confira se ainda dá tempo de enviar proposta</h2>
        <p>No <a className="font-semibold text-cyan-800 underline" href="https://www.gov.br/pncp/pt-br">PNCP</a> ou no <a className="font-semibold text-cyan-800 underline" href="https://www.gov.br/compras/pt-br">Compras.gov.br</a>, consulte a situação do processo e o encerramento do recebimento de propostas. A data de publicação e o início da sessão não substituem esse prazo. Se o aviso não trouxer um prazo claro, confira o edital e a plataforma de disputa indicados pelo órgão.</p>
        <h2 className="mt-8 text-xl font-bold text-[#102B4E]">3. Faça uma triagem antes de preparar o preço</h2>
        <p>Separe os itens ou lotes que pode atender. Leia o termo de referência e verifique quantidades, local de entrega, documentos de habilitação e eventual retificação. Guarde o link oficial e anote o prazo com o fuso indicado pelo órgão.</p>
      </> : <>
        <p className="mt-6">Salve o endereço oficial do edital assim que encontrar uma oportunidade. Isso facilita voltar ao mesmo processo e não confundir um aviso atualizado com um novo edital.</p>
        <h2 className="mt-8 text-xl font-bold text-[#102B4E]">Identifique o processo antes de acompanhar</h2>
        <p>Na consulta oficial do <a className="font-semibold text-cyan-800 underline" href="https://www.gov.br/pncp/pt-br">PNCP</a>, anote o número de controle, o órgão e o número do processo. Quando o mesmo aviso aparecer em outro portal, compare esses dados e o objeto antes de tratá-lo como uma oportunidade diferente.</p>
        <h2 className="mt-8 text-xl font-bold text-[#102B4E]">Veja o que mudou, além da data</h2>
        <p>Ao voltar ao edital, confira o aviso mais recente, o prazo de propostas e a versão dos anexos. Uma retificação pode alterar itens, exigências ou prazo. Em caso de divergência, consulte os documentos e comunicados do órgão e a plataforma de disputa indicada.</p>
        <h2 className="mt-8 text-xl font-bold text-[#102B4E]">O que conferir antes de enviar</h2>
        <ul className="ml-6 list-disc"><li>O processo está recebendo propostas, e não suspenso ou encerrado?</li><li>Qual é a data, o horário e o fuso do encerramento?</li><li>Você está usando o edital e os anexos mais recentes?</li></ul>
      </>}
      <aside className="mt-9 rounded-xl border border-slate-200 bg-white p-5">
        <p>O OrbeEdital reúne oportunidades de fontes oficiais para facilitar a pesquisa. Use o portal de origem para confirmar os detalhes antes de participar.</p>
        <a className="font-semibold text-cyan-800 underline" href={search ? GUIDE_PATHS.tracking : GUIDE_PATHS.search}>
          {search ? "Leia também: como acompanhar editais do PNCP" : "Leia também: como encontrar licitações abertas"}
        </a>
      </aside>
    </article>
    <footer className="border-t border-slate-200 bg-white py-5 text-center text-sm">
      <a className="mx-3 text-cyan-900 underline" href="/terms">Termos</a>
      <a className="mx-3 text-cyan-900 underline" href="/privacy">Privacidade</a>
    </footer>
  </main>;
}
