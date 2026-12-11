import { useState } from "react";
import { RefreshCw } from "lucide-react";
import { trpc } from "@/lib/trpc";
import type { CollectionCoverage } from "../../../../server/services/collectionCoverage";

type Run = CollectionCoverage["runs"][number];
const layout = "rounded-xl border border-slate-200 bg-white p-4 sm:p-5";
const date = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: "America/Recife" });
const checkedTime = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "medium", timeZone: "America/Recife" });
const number = new Intl.NumberFormat("pt-BR");
export function collectionPollInterval(data: CollectionCoverage | undefined, failed: boolean, now = Date.now()) {
  if (failed) return 15_000;
  const replay = data?.publicationReplay;
  if (data?.pncpRecovery?.status === "running") return 5_000;
  if (replay?.processing || replay?.status === "queued" || (replay?.status === "retry" && replay.availableAt <= now + 15_000)) return 5_000;
  if (data?.runs.some(run => run.status === "running" && now - run.startedAt.getTime() <= 900_000)) return 5_000;
  return 15_000;
}
const timestamp = (v: Date | null) => v ? date.format(v) : "Sem registro";
const value = (v: number | null) => v === null ? "—" : number.format(v);
const calendar = (v: string | null) => v ? `${v.slice(6)}/${v.slice(4, 6)}/${v.slice(0, 4)}` : null;
const sourceName = (code: string) => code === "pncp" ? "PNCP" : "Compras.gov.br";
const modalityNames: Record<number, string> = {
  1: "Leilão eletrônico", 2: "Diálogo competitivo", 3: "Concurso",
  4: "Concorrência eletrônica", 5: "Concorrência presencial", 6: "Pregão eletrônico",
  7: "Pregão presencial", 8: "Dispensa", 9: "Inexigibilidade", 10: "Manifestação de interesse",
  11: "Pré-qualificação", 12: "Credenciamento", 13: "Leilão presencial",
};
const modalityName = (n: number) => modalityNames[n] ?? `Modalidade ${n}`;
const errorLabels: Record<string, string> = {
  network: "Falha de rede", timeout: "Tempo de consulta excedido",
  invalid_input: "Parâmetros rejeitados", invalid_response: "Resposta inesperada da fonte",
  other: "Erro registrado na execução",
};
const errorLabel = (code: string) => errorLabels[code] ?? (code.startsWith("http_") ? "Fonte respondeu HTTP " + code.slice(5) : errorLabels.other);
const stages = [
  { name: "Publicações recentes", label: "Editais divulgados na janela consultada." },
  { name: "Propostas abertas · urgente", label: "Prazo até 7 dias na abertura de cada varredura." },
  { name: "Propostas abertas · cobertura", label: "Prazo até 90 dias na abertura de cada varredura." },
] as const;
const stageIndex = (r: Run) => r.mode === "publication" ? 0 : r.lane === "urgent" ? 1 : r.lane === "coverage" ? 2 : -1;
const stageName = (r: Run) => stages[stageIndex(r) as 0 | 1 | 2]?.name ?? (r.mode === "open" ? "Propostas abertas" : "Etapa não informada");

function RunState({ run, checkedAt }: { run: Run; checkedAt: Date }) {
  const states: Record<string, [string, string]> = {
    completed: [run.publicationReplay ? "Página processada" : "Execução concluída", "bg-emerald-100 text-emerald-900"],
    failed: ["Falhou", "bg-rose-100 text-rose-900"],
    partial: ["Execução parcial", "bg-amber-100 text-amber-900"],
    running: ["Em execução", "bg-sky-100 text-sky-900"],
    pending: ["Aguardando execução", "bg-sky-100 text-sky-900"],
  };
  const state = run.status === "running" && checkedAt.getTime() - run.startedAt.getTime() > 900_000
    ? "Sem término registrado" : run.status;
  const [text, style] = states[state] ?? [state === "Sem término registrado" ? state : "Estado não identificado", "bg-slate-100 text-slate-800"];
  return <span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold ${style}`}>{text}</span>;
}
function PageState({ run }: { run: Run }) {
  const { firstPage, lastPage, totalPages, pagesFetched, coverage, recordsPerPage } = run;
  const pageLabel = run.source === "pncp" && firstPage ? `Página inicial solicitada: ${number.format(firstPage)}.` : null;
  const progress = totalPages && lastPage && pagesFetched && run.status === "completed"
    ? `Última página lida: ${number.format(lastPage)} de ${number.format(totalPages)}.` : null;
  return <div className="space-y-1 text-sm">
    {coverage === "partial" && <p className="font-semibold text-amber-900">{run.publicationReplay ? "Lote com páginas pendentes" : "Cobertura incompleta nesta consulta"}</p>}
    {coverage === "last-page" && <p className="font-semibold text-slate-800">Última página desta consulta alcançada</p>}
    <p>{pagesFetched === null ? "Total de páginas lidas não registrado." : `${number.format(pagesFetched)} ${pagesFetched === 1 ? "página lida" : "páginas lidas"} nesta execução.`}</p>
    {progress && <p>{progress}</p>}{pageLabel && <p>{pageLabel}</p>}
    {recordsPerPage !== null && <p>Até {number.format(recordsPerPage)} registros por página.</p>}
  </div>;
}
function RunDetails({ run, checkedAt }: { run: Run; checkedAt: Date }) {
  const window = run.deadline ? `Propostas até ${calendar(run.deadline)}` : run.from && run.to ? `De ${calendar(run.from)} a ${calendar(run.to)}` : "Janela não registrada";
  return <div className="grid gap-3 border-t border-slate-100 pt-3 text-sm text-slate-700 sm:grid-cols-2 lg:grid-cols-3">
    <div className="space-y-1">
      <RunState run={run} checkedAt={checkedAt}/>
      {run.publicationReplay && <p className="font-semibold text-cyan-900">Retomada de publicações</p>}
      {run.automaticRetry && <p className="font-semibold text-cyan-900">Nova tentativa automática</p>}
      <p>Início: {timestamp(run.startedAt)}</p><p>Fim: {timestamp(run.finishedAt)}</p>
      <p>{window}</p>
      {run.errorCode && <p className="font-semibold text-rose-800">{errorLabel(run.errorCode)}</p>}
    </div>
    <PageState run={run}/>
    <dl className="grid grid-cols-[1fr_auto] content-start gap-x-4 gap-y-1">
      <dt>Recebidos da fonte</dt><dd>{value(run.fetched)}</dd>
      <dt>Novos no catálogo</dt><dd>{value(run.inserted)}</dd>
      <dt>Atualizados</dt><dd>{value(run.updated)}</dd>
      {run.skipped !== null && <><dt>Ignorados na importação</dt><dd>{value(run.skipped)}</dd></>}
    </dl>
  </div>;
}

export function CollectionCoverageView({ data, refreshing, disconnected, onRefresh }: {
  data: CollectionCoverage; refreshing?: boolean; disconnected?: boolean; onRefresh: () => void;
}) {
  const [source, setSource] = useState("all");
  const [scope, setScope] = useState("all");
  const [page, setPage] = useState(0);
  const matchingSource = data.runs.filter(r => source === "all" || r.source === source);
  const history = matchingSource.filter(r => scope === "all" || (scope === "replay" ? r.publicationReplay : !r.publicationReplay));
  const size = 10;
  const pages = Math.max(1, Math.ceil(history.length / size));
  const visiblePage = Math.min(page, pages - 1);
  const pncpRuns = data.runs.filter(r => r.source === "pncp" && !r.publicationReplay);
  const checkpoints = data.cursors.filter(c => !c.expired);
  const expired = data.cursors.length - checkpoints.length;
  const replay = data.publicationReplay;
  const recovery = data.pncpRecovery;
  const replayTerminal = replay?.status === "complete" || replay?.status === "stopped";
  const statusLabel = replay?.status === "complete" ? "Concluída"
    : replay?.status === "stopped" ? "Interrompida"
      : replay?.processing ? "Processando"
        : replay?.status === "retry" ? "Aguardando nova tentativa" : "Em fila";
  return <div className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-sm">
      <p className="text-slate-600">Última leitura: {checkedTime.format(data.checkedAt)} · Brasília</p>
      <div className="flex flex-wrap items-center gap-2">
        <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${disconnected ? "bg-amber-100 text-amber-900" : "bg-emerald-100 text-emerald-900"}`}>{disconnected ? "Dados da última leitura" : "Atualização automática"}</span>
        <button type="button" onClick={onRefresh} disabled={refreshing} className="inline-flex min-h-9 items-center gap-2 rounded-md border bg-white px-3 text-sm font-semibold text-cyan-900 disabled:opacity-50"><RefreshCw size={15}/>{refreshing ? "Atualizando…" : "Atualizar dados"}</button>
      </div>
      {disconnected && <p role="status" className="w-full text-sm text-amber-900">Não foi possível atualizar agora. O painel mantém os últimos dados e tenta novamente sozinho.</p>}
    </div>

    <section aria-labelledby="pncp-failure-recovery" className={layout}>
      <h2 id="pncp-failure-recovery" className="text-base font-bold text-[#102B4E]">Retomada automática de falhas do PNCP</h2>
      <p className="mt-1 text-sm text-slate-600">Repete apenas os lotes que falharam na rodada de 6 horas. Páginas ainda não consultadas de lotes bem-sucedidos seguem a coleta regular.</p>
      {recovery ? <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm text-slate-800">
        <p className="font-semibold">{recovery.status === "recovered" ? "Lotes com falha recuperados"
          : recovery.status === "running" ? "Nova tentativa em andamento"
          : recovery.status === "unresolved" ? "Ainda há lote com falha"
          : "Aguardando nova tentativa"}</p>
        <p>Aberta em {timestamp(new Date(recovery.queuedAt))} · {recovery.attempts} {recovery.attempts === 1 ? "tentativa" : "tentativas"} · {recovery.remaining} {recovery.remaining === 1 ? "lote pendente" : "lotes pendentes"}.</p>
        {recovery.nextAttemptAt !== null && recovery.status === "waiting" &&
          <p>Nova tentativa a partir de {timestamp(new Date(recovery.nextAttemptAt))} (Brasília).</p>}
        {recovery.status === "unresolved" && <p>A retomada automática não confirmou todos os lotes. Confira o histórico abaixo.</p>}
      </div> : <p className="mt-2 text-sm text-slate-600">Sem retomada registrada.</p>}
    </section>

    {replay && <aside aria-label="Retomada do lote de dispensas" className="rounded-xl border border-cyan-200 bg-cyan-50 p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="text-lg font-bold text-[#102B4E]">Retomada extra do PNCP</h2>
          <p className="text-sm text-slate-700">Dispensas publicadas de {calendar(replay.from)} a {calendar(replay.to)}.</p>
        </div>
        <span className={`rounded-full px-3 py-1 text-xs font-semibold ${replayTerminal || replay.status === "retry" ? "bg-white text-slate-800" : "bg-cyan-100 text-cyan-950"}`}>{statusLabel}</span>
      </div>
      {!replayTerminal && <p className="mt-2 text-sm font-medium text-cyan-950">A cada 5 min, até 2 páginas. Não precisa esperar a coleta regular.</p>}
      <dl className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3">
        <div className="col-span-2 rounded-lg bg-white p-3 sm:col-span-1">
          <dt className="text-sm text-slate-600">{replay.status === "complete" ? "Última página confirmada" : replay.processing ? "Página em processamento" : replay.status === "stopped" ? "Página pendente" : "Próxima página"}</dt>
          <dd className="text-xl font-bold text-[#102B4E]">{replay.status === "complete" ? replay.total : replay.page} de {replay.total}</dd>
        </div>
        <div className="rounded-lg bg-white p-3">
          <dt className="text-sm text-slate-600">Novos no catálogo</dt>
          <dd className="text-xl font-bold text-[#102B4E]">{number.format(replay.inserted)}</dd>
        </div>
        <div className="rounded-lg bg-white p-3">
          <dt className="text-sm text-slate-600">Atualizados</dt>
          <dd className="text-xl font-bold text-[#102B4E]">{number.format(replay.updated)}</dd>
        </div>
      </dl>
      {replay.status === "retry" && !replay.processing && <p className="mt-2 text-sm text-amber-900">Nova tentativa a partir de {timestamp(new Date(replay.availableAt))} (Brasília).</p>}
      {replay.reason && !replay.processing && <p className="mt-1 text-sm text-amber-900">{replay.reason === "page_unconfirmed" ? "A última página não foi confirmada pela fonte." : replay.reason === "expired" ? "Prazo de retomada encerrado com páginas pendentes." : replay.reason === "too_many_attempts" ? "Limite de tentativas atingido; ficaram páginas pendentes." : errorLabel(replay.reason)}</p>}
      <p className="mt-3 text-sm text-slate-700">“Novos no catálogo” conta editais incluídos no Orbe, não só os que ainda aceitam propostas.</p>
      <details className="mt-2 text-sm text-slate-700"><summary className="cursor-pointer font-semibold text-cyan-950">Detalhes da retomada</summary>
        <p className="mt-2">{number.format(replay.fetched)} recebidos do PNCP · até {replay.pageSize} registros por página. O total de páginas pode mudar conforme a fonte é atualizada.</p>
      </details>
    </aside>}

    <section aria-labelledby="coverage-regular" className={layout}>
      <h2 id="coverage-regular" className="text-base font-bold text-[#102B4E]">Coleta regular · de 6 em 6 horas</h2>
      <p className="mt-1 text-sm text-slate-600">Rodadas às 03h, 09h, 15h e 21h (Brasília). Uma rodada pode terminar sem erro mesmo com páginas pendentes.</p>
      {!data.sources.length && <p className="mt-3 text-sm text-slate-600">Nenhuma das fontes principais está cadastrada.</p>}
      <div className="my-3 grid gap-2 sm:grid-cols-2">{data.sources.map(s =>
        <div key={s.code} className="rounded-lg border p-3 text-sm">
          <p className="font-bold text-slate-900">{sourceName(s.code)} <span className="font-normal text-slate-600">· {s.enabled ? "Habilitada" : "Desativada"}</span></p>
          <p className="mt-1 text-slate-700">{s.scheduled ? `Última rodada registrada: ${timestamp(s.scheduled.at)}. Resultado inicial: ${s.scheduled.action.endsWith(".completed") ? "concluído" : s.scheduled.action.endsWith(".partial") ? "parcial" : "falhou"}.` : "Sem rodada automática registrada nos últimos 14 dias."}</p>
        </div>
      )}</div>
      <details className="rounded-lg border px-3 py-2">
        <summary className="cursor-pointer py-1 text-sm font-semibold text-[#153454]">Ver etapas e páginas pendentes por modalidade</summary>
        <p className="mt-2 text-sm text-slate-600">Essas páginas são da coleta regular do PNCP. Cada modalidade avança quando é consultada; não faz parte da retomada extra.</p>
        <div className="mt-3 space-y-2">{stages.map((s, index) => {
          const run = pncpRuns.find(item => stageIndex(item) === index);
          const code = run?.modality ?? (run?.modalities.length === 1 ? run.modalities[0] : undefined);
          return <article key={s.name} className="rounded-lg border p-3">
            <h3 className="text-sm font-semibold text-slate-900">{s.name}{code ? ` · ${modalityName(code)}` : ""}</h3>
            <p className="mb-2 text-sm text-slate-600">{s.label}</p>
            {run ? <RunDetails run={run} checkedAt={data.checkedAt}/> : <p className="text-sm text-slate-600">Sem execução registrada no histórico recente.</p>}
          </article>;
        })}</div>
        <h3 className="mt-4 text-sm font-semibold text-[#102B4E]">Páginas salvas para continuar</h3>
        {expired > 0 && <p className="mt-2 text-sm text-amber-900">{expired} {expired === 1 ? "ponto salvo com janela vencida" : "pontos salvos com janela vencida"}, fora da lista abaixo.</p>}
        {checkpoints.length ? <ul className="mt-2 grid gap-2 sm:grid-cols-2">{checkpoints.map(c =>
          <li className="rounded-lg border px-3 py-2 text-sm text-slate-700" key={`${c.lane}-${c.modality}`}><strong>{modalityName(c.modality)}</strong> · {c.lane === "urgent" ? "Urgente" : "Cobertura"}<br/>Próxima página: {c.page} · janela até {calendar(c.deadline)} · {c.recordsPerPage} por página</li>
        )}</ul> : <p className="mt-2 text-sm text-slate-600">Nenhuma página pendente registrada. Isso não comprova cobertura completa.</p>}
      </details>
    </section>

    <details className={layout}>
      <summary className="cursor-pointer font-bold text-[#102B4E]">Histórico das execuções</summary>
      <div className="mt-3 flex flex-wrap items-end justify-between gap-3">
        <p className="text-sm text-slate-600">Detalhe por página ou tentativa. Não some execuções de janelas sobrepostas.</p>
        <div className="flex flex-wrap gap-2">
          <label className="text-sm font-medium text-slate-700" htmlFor="coverage-history-kind">Mostrar <select id="coverage-history-kind" className="ml-2 rounded-md border bg-white p-2" value={scope} onChange={e => { setScope(e.target.value); setPage(0); }}><option value="all">Todas as execuções</option><option value="replay">Só a retomada extra</option><option value="other">Outras coletas</option></select></label>
          <label className="text-sm font-medium text-slate-700" htmlFor="coverage-history-source">Fonte <select id="coverage-history-source" className="ml-2 rounded-md border bg-white p-2" value={source} onChange={e => { setSource(e.target.value); setPage(0); }}><option value="all">Todas</option>{data.sources.map(s => <option key={s.code} value={s.code}>{sourceName(s.code)}</option>)}</select></label>
        </div>
      </div>
      {!history.length ? <p className="mt-4 text-sm text-slate-600">Nenhuma execução para esse filtro.</p> : <ul className="mt-3 space-y-2">{history.slice(visiblePage * size, (visiblePage + 1) * size).map(r => <li className="rounded-lg border px-3 py-2" key={r.id}>
        <details><summary className="cursor-pointer py-1 text-sm font-semibold text-slate-900">
          {timestamp(r.startedAt)} · {sourceName(r.source)} · {r.publicationReplay ? `Retomada${r.firstPage ? ` · página ${r.firstPage}` : ""}` : stageName(r)}{r.automaticRetry ? " · Nova tentativa" : ""}{r.status === "completed" && r.inserted !== null ? ` · ${number.format(r.inserted)} novos` : ""} <RunState run={r} checkedAt={data.checkedAt}/>
        </summary><RunDetails run={r} checkedAt={data.checkedAt}/></details>
      </li>)}</ul>}
      {pages > 1 && <nav aria-label="Páginas do histórico" className="mt-3 flex flex-wrap items-center gap-3 text-sm">
        <button className="rounded-md border px-3 py-2 disabled:opacity-40" type="button" disabled={!visiblePage} onClick={() => setPage(visiblePage - 1)}>Anterior</button>
        <span>Página {visiblePage + 1} de {pages}</span>
        <button className="rounded-md border px-3 py-2 disabled:opacity-40" type="button" disabled={visiblePage >= pages - 1} onClick={() => setPage(visiblePage + 1)}>Próxima</button>
      </nav>}
    </details>
  </div>;
}

export function CollectionCoveragePage() {
  const query = trpc.admin.collectionCoverage.useQuery(undefined, {
    staleTime: 2_000, retry: false,
    refetchInterval: current => {
      const code = current.state.error?.data?.code;
      if (code === "UNAUTHORIZED" || code === "FORBIDDEN") return false;
      return collectionPollInterval(current.state.data, current.state.status === "error");
    },
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: "always",
    refetchOnReconnect: "always",
  });
  const code = query.error?.data?.code;
  if (code === "UNAUTHORIZED" || code === "FORBIDDEN") return <p className={layout} role="alert">Não foi possível confirmar a permissão para ver a cobertura. Entre novamente no Admin.</p>;
  if (query.isLoading) return <p className={layout} role="status">Carregando cobertura das coletas…</p>;
  if (!query.data) return <div className={layout} role="alert">
    <p className="text-sm text-rose-800">Não foi possível consultar a cobertura agora. Isso não indica falha da coleta.</p>
    <button className="mt-3 min-h-10 rounded-md border px-3 text-sm" type="button" onClick={() => void query.refetch()}>Tentar novamente</button>
  </div>;
  return <CollectionCoverageView data={query.data} refreshing={query.isFetching}
    disconnected={query.isRefetchError || query.fetchStatus === "paused"} onRefresh={() => void query.refetch({ cancelRefetch: false })}/>;
}
