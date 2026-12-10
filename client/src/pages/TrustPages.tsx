import type { ReactNode } from "react";

export const trustLinks = [
  { href: "/terms", label: "Termos de Uso" },
  { href: "/privacy", label: "Política de Privacidade" },
  { href: "/cancelamento", label: "Cancelamento e Reembolso" },
  { href: "/transparencia", label: "Transparência das Fontes" },
  { href: "/seguranca", label: "Segurança da Informação" },
] as const;

const linkStyle = "break-words font-semibold text-cyan-800 underline underline-offset-2 hover:text-cyan-950";
const contact = "orbeedital@gmail.com";

function Contact({ subject }: { subject: string }) {
  return <a className={linkStyle} href={`mailto:${contact}?subject=${encodeURIComponent(subject)}`}>{contact}</a>;
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return <section className="space-y-2">
    <h2 className="border-l-4 border-cyan-600 pl-3 text-lg font-bold text-[#153454]">{title}</h2>
    {children}
  </section>;
}

const pages = {
  cancelamento: {
    title: "Cancelamento, renovação e reembolso",
    intro: "Como solicitar o cancelamento da assinatura e o que acontece com as próximas cobranças e com seu acesso.",
    content: <>
      <Section title="Como solicitar o cancelamento">
        <p>Abra um chamado em <a className={linkStyle} href="/app/support">Suporte</a> ou escreva para <Contact subject="Cancelamento de assinatura OrbeEdital" /> usando o e-mail da conta. Se possível, inclua o plano e o identificador da cobrança. Não envie senhas, códigos de verificação nem dados completos do cartão.</p>
        <p>Guarde a confirmação do atendimento. Ela informa a data efetiva do cancelamento e quando o acesso termina, conforme o plano e a situação da assinatura. Cancelar a assinatura não é o mesmo que solicitar estorno ou exclusão da conta.</p>
      </Section>
      <Section title="Cartão recorrente e Pix manual">
        <p><strong>Cartão:</strong> a assinatura contratada como recorrente pode gerar novas cobranças no Mercado Pago enquanto estiver ativa. Para interromper futuras renovações, solicite o cancelamento antes da próxima cobrança.</p>
        <p><strong>Pix manual:</strong> a renovação exige um novo pagamento. Sem renovar, o acesso termina ao fim do período pago, salvo se houver outra assinatura ativa. O Pix manual não encerra por si só uma assinatura recorrente contratada separadamente.</p>
      </Section>
      <Section title="Arrependimento e estorno">
        <p>Nas contratações online a que se aplica o Código de Defesa do Consumidor, o direito de arrependimento pode ser exercido no prazo legal de sete dias, conforme o <a className={linkStyle} href="https://www.planalto.gov.br/ccivil_03/leis/l8078compilado.htm#art49">art. 49 do CDC</a>. Use o canal de atendimento acima para registrar o pedido.</p>
        <p>Para contestar uma cobrança ou pedir reembolso, informe a data, o valor e, se tiver, o identificador da transação. O cancelamento de futuras cobranças não devolve automaticamente valores já pagos. Quando houver estorno, o prazo para o crédito ficar visível depende do meio de pagamento. Isso não limita os direitos previstos em lei.</p>
      </Section>
    </>,
  },
  transparencia: {
    title: "Transparência das fontes",
    intro: "De onde vêm as oportunidades, o que uma falha de coleta significa e como confirmar a informação antes de participar.",
    content: <>
      <Section title="Fontes principais">
        <ul className="list-disc space-y-2 pl-5 marker:text-cyan-700">
          <li><a className={linkStyle} href="https://pncp.gov.br/">Portal Nacional de Contratações Públicas (PNCP)</a>: publicações e consultas de propostas abertas.</li>
          <li><a className={linkStyle} href="https://www.gov.br/compras/pt-br/cidadao/portal-de-dados-abertos/portal-de-dados-abertos">Compras.gov.br – Dados Abertos</a>: publicações da base oficial de compras do governo.</li>
        </ul>
        <p>O OrbeRadar complementa a busca. Um aviso em análise ainda não é uma oportunidade publicada. Antes da publicação automática pelo Radar, o sistema verifica a situação, o prazo de propostas e se o processo já consta no catálogo, conforme a evidência disponível na fonte oficial.</p>
      </Section>
      <Section title="Atualização e cobertura">
        <p>As coletas principais têm rodadas previstas às 03h, 09h, 15h e 21h, no horário de Brasília. Esse é o horário programado, não uma confirmação de sucesso. No detalhe da oportunidade, confira a data de extração, quando exibida, para saber quando aquele registro foi coletado.</p>
        <p><strong>Coleta parcial</strong> significa que uma parte das consultas terminou, mas outra não pôde ser concluída. Uma falha não significa que não há novas licitações. As consultas avançam em lotes e não garantem cobertura completa ou atualização em tempo real.</p>
      </Section>
      <Section title="Como conferir ou reportar uma divergência">
        <p>Abra o link oficial no detalhe do edital e confira o órgão, o número do processo, o prazo para propostas e as retificações. A data da sessão de disputa não é, por si só, o prazo de envio. Se houver divergência, vale a informação publicada pelo órgão responsável.</p>
        <p>Para avisar sobre um edital ausente, desatualizado ou duplicado, use o <a className={linkStyle} href="/app/support">Suporte</a> ou escreva para <Contact subject="Divergência em edital no OrbeEdital" />. Inclua o link oficial e, se houver, o link da oportunidade no OrbeEdital.</p>
      </Section>
    </>,
  },
  seguranca: {
    title: "Segurança da informação",
    intro: "Como protegemos o acesso ao OrbeEdital e como comunicar um problema de segurança.",
    content: <>
      <Section title="Proteção da conta">
        <p>A senha da conta não é armazenada em texto puro. O OrbeEdital protege a sessão com cookies seguros e exige autenticação para acessar áreas restritas. Os links de recuperação de senha são temporários e de uso único.</p>
        <p>Use uma senha exclusiva, entre pelo endereço oficial e nunca compartilhe sua senha ou seus códigos de verificação. Em um dispositivo compartilhado, saia da conta ao terminar.</p>
      </Section>
      <Section title="Como reportar um problema">
        <p>Se suspeitar de acesso indevido ou encontrar uma falha, escreva para <Contact subject="Segurança da informação OrbeEdital" />. Envie uma descrição breve, o endereço da página e o horário aproximado. Não envie senhas, tokens ou dados pessoais de terceiros. Em caso de suspeita de acesso à sua conta, use a <a className={linkStyle} href="/forgot-password">recuperação de senha</a>.</p>
        <p>Para saber como tratamos dados pessoais e como exercer seus direitos, consulte a <a className={linkStyle} href="/privacy">Política de Privacidade</a>.</p>
      </Section>
    </>,
  },
};

export function TrustPage({ kind }: { kind: keyof typeof pages }) {
  const page = pages[kind];
  return <main className="min-h-screen bg-slate-50 px-4 py-8 sm:px-6 sm:py-12">
    <article className="mx-auto max-w-4xl rounded-2xl border border-slate-200 bg-white px-5 py-7 shadow-sm sm:px-10 sm:py-10 lg:px-14">
      <a className={linkStyle} href="/">← Voltar ao OrbeEdital</a>
      <p className="mt-8 text-xs font-bold uppercase tracking-[.16em] text-cyan-800">Transparência e políticas</p>
      <h1 className="mt-3 text-2xl font-bold leading-tight tracking-tight text-[#102B4E] sm:text-3xl">{page.title}</h1>
      <p className="mt-3 border-b border-slate-200 pb-6 text-base leading-7 text-slate-700">{page.intro}</p>
      <div className="mt-7 space-y-8 text-[15px] leading-7 text-slate-700">{page.content}</div>
      <nav aria-label="Outras páginas institucionais" className="mt-8 flex flex-wrap gap-x-5 gap-y-3 border-t border-slate-200 pt-5 text-sm">
        {trustLinks.filter(item => item.href !== `/${kind}`).map(item =>
          <a key={item.href} className={linkStyle} href={item.href}>{item.label}</a>
        )}
      </nav>
    </article>
  </main>;
}
