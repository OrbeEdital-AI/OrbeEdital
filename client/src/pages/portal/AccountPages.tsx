import type { SavedOpportunityCursor } from "../../../../server/services/opportunities";
import { useEffect, useRef, useState } from "react";
import { LoaderCircle, Search, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { date, Loading, ErrorState } from "./common";
import { OpportunityList } from "./OpportunityPages";
import type { AnyOpportunity } from "./common";

function savedFilters(criteria: Record<string, unknown>, name: string) {
  const state = typeof criteria.state === "string" ? criteria.state : Array.isArray(criteria.states) ? criteria.states[0] : undefined;
  return { query: typeof criteria.query === "string" && criteria.query.trim() ? criteria.query.trim() : name.trim(), state: typeof state === "string" ? state : "", source: criteria.source === "pncp" ? "pncp" as const : criteria.source === "compras.gov.br" ? "compras.gov.br" as const : undefined };
}

export function SavedSearches() {
  type Selection = { id: string; name: string; filters: ReturnType<typeof savedFilters> };
  const [active, setActive] = useState<Selection | null>(null);
  const [opening, setOpening] = useState<Selection | null>(null);
  type Scan = { items: AnyOpportunity[]; cursor: SavedOpportunityCursor | null; scanned: number; done: boolean; paused: boolean; target: number; small: boolean };
  const emptyScan = (): Scan => ({ items: [], cursor: null, scanned: 0, done: false, paused: false, target: 25, small: false });
  const [scan, setScan] = useState<Scan>(emptyScan);
  const resultsRegion = useRef<HTMLElement>(null);
  const record = trpc.opportunities.recordSearch.useMutation();
  const input = {
    query: active?.filters.query || undefined,
    states: active?.filters.state ? [active.filters.state] : undefined,
    source: active?.filters.source,
    onlyOpen: true, page: 1, pageSize: 25,
  };
  const canRead = Boolean(active && !opening && !scan.done && !scan.paused);
  const results = trpc.opportunities.searchSaved.useQuery({ ...input, cursor: scan.cursor ?? undefined, smallerBatch: scan.small || undefined }, {
    enabled: canRead, staleTime: 20_000, refetchOnWindowFocus: false, retry: false, trpc: { abortOnUnmount: true },
  });
  useEffect(() => {
    const slice = results.data;
    if (!canRead || !slice || !results.isSuccess || results.isFetching) return;
    setScan(old => {
      if (old.done || old.paused) return old;
      // Never reuse the same cursor after a completed batch.
      if (old.cursor && slice.nextCursor && old.cursor.id === slice.nextCursor.id) return { ...old, paused: true };
      const seen = new Set(old.items.map(item => item.id));
      const items = [...old.items, ...slice.items.filter(item => !seen.has(item.id)) as AnyOpportunity[]];
      return { ...old, items, cursor: slice.nextCursor, scanned: old.scanned + slice.scanned,
        done: !slice.nextCursor, paused: !!slice.nextCursor && items.length >= old.target };
    });
  }, [canRead, results.data, results.isSuccess, results.isFetching]);
  const query = trpc.savedSearches.list.useQuery();
  const utils = trpc.useUtils();
  const remove = trpc.savedSearches.delete.useMutation({
    onSuccess: async (_, input) => {
      setActive(current => current?.id === input.id ? null : current);
      await utils.savedSearches.list.invalidate();
    },
    onError: e => toast.error(e.message),
  });
  const selected = opening ?? active;
  const visibleItems = scan.items;
  const fetching = Boolean(opening || (canRead && !results.isError));
  const failureCause = results.error && "cause" in results.error ? results.error.cause : undefined;
  const timedOut = results.error?.data?.code === "TIMEOUT" || (failureCause instanceof Error && failureCause.name === "TimeoutError");
  const searchError = timedOut ? "Este lote demorou além do esperado. A busca pode continuar do mesmo ponto." : results.error?.message;
  const retry = () => {
    if (timedOut && !scan.small) setScan(old => ({ ...old, small: true }));
    else void results.refetch();
  };
  const resultCount = scan.items.length;
  const open = async (selection: Selection) => {
    if (opening || record.isPending || (active?.id === selection.id && canRead && !results.isError)) return;
    setOpening(selection);
    if (window.matchMedia("(max-width: 1023px)").matches) {
      resultsRegion.current?.scrollIntoView({ block: "start", behavior: "instant" });
    }
    try {
      await record.mutateAsync();
      setScan(emptyScan());
      setActive(selection);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Não foi possível abrir a pesquisa.");
    } finally {
      setOpening(null);
    }
  };
  if (query.isLoading) return <Loading label="Carregando pesquisas salvas…" />;
  if (query.error) return <ErrorState message={query.error.message} />;
  return (
    <div className="grid min-w-0 gap-4 lg:grid-cols-[minmax(15rem,17rem)_minmax(0,1fr)] xl:gap-5">
      <aside aria-label="Minhas pesquisas salvas" className="self-start rounded-xl border border-slate-200 bg-white p-3 sm:p-4">
        <div className="flex items-center justify-between gap-2 px-1">
          <h2 className="font-bold text-[#102B4E]">Minhas pesquisas</h2>
          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-700">{query.data?.length ?? 0}</span>
        </div>
        {query.data?.length ? <ul className="mt-3 space-y-1.5 lg:max-h-[65vh] lg:overflow-y-auto">
          {query.data.map(s => {
            const filters = savedFilters((s.criteria ?? {}) as Record<string, unknown>, s.name);
            const current = selected?.id === s.id;
            return <li key={s.id} className={`flex min-w-0 items-start gap-1 rounded-lg border ${current ? "border-cyan-200 bg-cyan-50" : "border-transparent hover:border-slate-200 hover:bg-slate-50"}`}>
              <button type="button" aria-current={current ? "true" : undefined} aria-label={`Abrir pesquisa: ${s.name}`}
                disabled={record.isPending} onClick={() => void open({ id: s.id, name: s.name, filters })}
                className="min-h-11 min-w-0 flex-1 rounded-lg px-2.5 py-2 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-800">
                <span className="block break-words text-sm font-semibold text-[#102B4E]">{s.name}</span>
                {filters.query !== s.name && <span className="mt-0.5 block break-words text-xs text-slate-600">Termo: {filters.query}</span>}
                <span className="mt-0.5 block text-xs font-medium text-cyan-800">{opening?.id === s.id ? "Abrindo…" : current ? "Selecionada" : "Abrir pesquisa"}</span>
              </button>
              <button type="button" aria-label={`Excluir pesquisa: ${s.name}`} title="Excluir pesquisa" disabled={remove.isPending || record.isPending}
                onClick={() => { if (window.confirm(`Excluir a pesquisa salva “${s.name}”?`)) remove.mutate({ id: s.id }); }}
                className="mr-1 mt-1 grid h-9 w-9 shrink-0 place-items-center rounded-lg text-slate-500 hover:bg-rose-50 hover:text-rose-800 focus-visible:outline focus-visible:outline-2">
                <Trash2 size={16} aria-hidden="true"/>
              </button>
            </li>;
          })}
        </ul> : <p className="mt-3 px-1 text-sm text-slate-600">Você ainda não salvou pesquisas.</p>}
      </aside>
      <section ref={resultsRegion} aria-label="Resultados da pesquisa salva" aria-busy={fetching && !visibleItems.length}
        className="min-w-0 scroll-mt-24 rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
        {!selected ? <div className="flex min-h-40 flex-col items-center justify-center gap-2 text-center">
          <Search size={23} className="text-cyan-800" aria-hidden="true"/>
          <h2 className="font-bold text-[#102B4E]">Resultados da pesquisa</h2>
          <p className="text-sm text-slate-600">{query.data?.length ? "Selecione uma pesquisa salva para consultar as oportunidades abertas." : "Salve uma busca em Oportunidades para consultá-la novamente aqui."}</p>
        </div> : <>
          <div className="border-b border-slate-100 pb-3">
            <h2 className="break-words text-lg font-bold tracking-tight text-[#102B4E]">{selected.filters.query ? `Resultados para “${selected.filters.query}”` : "Resultados da pesquisa salva"}</h2>
            {selected.name !== selected.filters.query && <p className="mt-1 break-words text-xs text-slate-600">Pesquisa salva: {selected.name}</p>}
            <div className="mt-2 flex flex-wrap gap-1.5 text-xs">
              <span className="rounded-full bg-cyan-50 px-2.5 py-1 font-semibold text-cyan-900">Somente abertas</span>
              <span className="rounded-full bg-slate-100 px-2.5 py-1 text-slate-700">{selected.filters.state || "Todos os estados"}</span>
              <span className="rounded-full bg-slate-100 px-2.5 py-1 text-slate-700">{selected.filters.source === "pncp" ? "PNCP" : selected.filters.source === "compras.gov.br" ? "Compras.gov.br" : "Todas as fontes"}</span>
              {!opening && (scan.done || resultCount > 0) && <span className="rounded-full bg-slate-100 px-2.5 py-1 font-semibold text-slate-800">{resultCount.toLocaleString("pt-BR")} {resultCount === 1 ? "resultado" : "resultados"}{scan.done ? "" : " até aqui"}</span>}
            </div>
            <p className="mt-2 text-xs leading-relaxed text-slate-600">A busca aceita variações dos termos. Use <strong>material OR construção</strong> para encontrar um termo ou outro e <strong>“material de construção”</strong> entre aspas para a frase exata.</p>
          </div>
          {opening || (!visibleItems.length && fetching) ? <div role="status" className="mt-3 rounded-lg bg-slate-50 px-3 py-4 text-sm text-slate-700">
            <div className="flex items-center gap-2"><LoaderCircle size={16} aria-hidden="true" className="animate-spin text-cyan-800"/>
            {opening ? "Abrindo pesquisa…" : scan.scanned > 0 ? `${scan.scanned.toLocaleString("pt-BR")} editais verificados. Buscando nos próximos…` : "Buscando no objeto e nos itens dos editais…"}
            </div>
          </div> : <div className="mt-3">
            {scan.done && resultCount === 0 ? <div className="rounded-lg bg-slate-50 px-4 py-7 text-center">
              <p className="font-semibold text-[#102B4E]">Nenhuma oportunidade aberta encontrada</p>
              <p className="mt-1 text-sm text-slate-600">A consulta terminou com os filtros acima.</p>
            </div> : <OpportunityList items={visibleItems as AnyOpportunity[]} loading={false}
              error={resultCount ? undefined : searchError} empty="Nenhuma oportunidade aberta encontrada com estes filtros."
              onRetry={retry}/>}
            {resultCount > 0 && results.isError && <p className="mt-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-900" role="status">
              {searchError} <button type="button" onClick={retry} className="font-semibold underline">Continuar do mesmo ponto</button>
            </p>}
            {fetching && visibleItems.length > 0 && scan.scanned > 0 && <p className="mt-3 text-sm text-slate-600" role="status">{scan.scanned.toLocaleString("pt-BR")} editais verificados. A busca continua.</p>}
            {scan.paused && !scan.done && <button type="button" className="mt-4 rounded-lg border border-cyan-800 px-4 py-2 text-sm font-semibold text-cyan-900"
              onClick={() => setScan(old => ({ ...old, target: old.items.length + 25, paused: false }))}>Buscar mais resultados</button>}
          </div>}
        </>}
      </section>
    </div>
  );
}

const ALL_UFS = ["AC","AL","AP","AM","BA","CE","DF","ES","GO","MA","MT","MS","MG","PA","PB","PR","PE","PI","RJ","RN","RS","RO","RR","SC","SP","SE","TO"];
const isAllCoverage = (value: string) => /^(todos?|todas?|todo o brasil|brasil inteiro)$/i.test(value.trim());

export function ProfilePage() {
  const query = trpc.account.profile.useQuery();
  const utils = trpc.useUtils();
  const save = trpc.account.updateProfile.useMutation({
    onSuccess: async () => {
      await utils.account.profile.invalidate();
      toast.success("Perfil da empresa atualizado.");
    },
    onError: error => toast.error(error.message),
  });
  const [allStates, setAllStates] = useState(false);
  const [allMunicipalities, setAllMunicipalities] = useState(false);
  const [draft, setDraft] = useState({
    legalName: "",
    cnpj: "",
    state: "",
    municipality: "",
    primarySegment: "",
    segments: "",
    products: "",
    services: "",
    keywords: "",
    servedStates: "",
    servedMunicipalities: "",
    catmatCodes: "",
    catserCodes: "",
    minimumValue: "",
    maximumValue: "",
  });
  useEffect(() => {
    const company = query.data;
    if (!company) return;
    const profile = company.profile;
    const list = (value: unknown) =>
      Array.isArray(value) ? value.join(", ") : "";
    setAllStates(Array.isArray(profile?.servedStates) && profile.servedStates.length === ALL_UFS.length);
    setAllMunicipalities(Array.isArray(profile?.servedMunicipalities) && profile.servedMunicipalities.length === 0);
    setDraft({
      legalName: company.legalName ?? "",
      cnpj: company.cnpj ?? "",
      state: company.state ?? "",
      municipality: company.municipality ?? "",
      primarySegment: company.primarySegment ?? "",
      segments: list(profile?.segments),
      products: list(profile?.products),
      services: list(profile?.services),
      keywords: list(profile?.keywords),
      servedStates: list(profile?.servedStates),
      servedMunicipalities: list(profile?.servedMunicipalities),
      catmatCodes: list(profile?.catmatCodes),
      catserCodes: list(profile?.catserCodes),
      minimumValue: profile?.minimumValue ?? "",
      maximumValue: profile?.maximumValue ?? "",
    });
  }, [query.data]);
  if (query.isLoading)
    return <Loading label="Carregando perfil empresarial…" />;
  if (query.error)
    return (
      <ErrorState
        message={query.error.message}
        onRetry={() => query.refetch()}
      />
    );
  const change = (key: keyof typeof draft, value: string) =>
    setDraft(current => ({ ...current, [key]: value }));
  const csv = (value: string, upper = false) =>
    value
      .split(",")
      .map(item => item.trim())
      .filter(Boolean)
      .map(item => (upper ? item.toUpperCase() : item));
  const field = (
    key: keyof typeof draft,
    label: string,
    placeholder: string,
    type = "text"
  ) => (
    <label className="block text-sm font-medium text-slate-700">
      {label}
      <input
        className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2.5 font-normal outline-none focus:border-cyan-700 focus:ring-2 focus:ring-cyan-100"
        type={type}
        value={draft[key]}
        placeholder={placeholder}
        onChange={event => change(key, event.target.value)}
      />
    </label>
  );
  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    save.mutate({
      legalName: draft.legalName,
      cnpj: draft.cnpj,
      state: draft.state,
      municipality: draft.municipality,
      primarySegment: draft.primarySegment,
      segments: csv(draft.segments),
      products: csv(draft.products),
      services: csv(draft.services),
      keywords: csv(draft.keywords),
      servedStates: (allStates || isAllCoverage(draft.servedStates) ? ALL_UFS : csv(draft.servedStates, true)) as any,
      servedMunicipalities: allMunicipalities || isAllCoverage(draft.servedMunicipalities) ? [] : csv(draft.servedMunicipalities),
      catmatCodes: csv(draft.catmatCodes),
      catserCodes: csv(draft.catserCodes),
      minimumValue: draft.minimumValue ? Number(draft.minimumValue) : null,
      maximumValue: draft.maximumValue ? Number(draft.maximumValue) : null,
    });
  };
  const block = (title: string, description: string, children: React.ReactNode) => (
    <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
      <div className="mb-5">
        <h3 className="font-semibold text-[#102B4E]">{title}</h3>
        <p className="mt-1 text-sm text-slate-500">{description}</p>
      </div>
      <div className="grid gap-4 md:grid-cols-2">{children}</div>
    </section>
  );

  return (
    <form onSubmit={submit} className="space-y-5">
      <div className="rounded-xl border border-cyan-100 bg-cyan-50/70 p-5 sm:p-6">
        <h2 className="text-xl font-bold text-[#102B4E]">Perfil da empresa</h2>
        <p className="mt-1 text-sm text-slate-600">
          Estes dados são privados e ajudam a organizar futuras recomendações de compatibilidade. Listas podem ser separadas por vírgula.
        </p>
      </div>

      {block("Dados da empresa", "Informações cadastrais da sua organização.", <>
        {field("legalName", "Nome da empresa", "Razão social")}
        {field("cnpj", "CNPJ", "00.000.000/0000-00")}
        {field("state", "Estado", "UF")}
        {field("municipality", "Município", "Cidade")}
      </>)}

      {block("Atuação empresarial", "Descreva o que sua empresa vende e os termos associados.", <>
        {field("primarySegment", "Segmento principal", "Demonstração / teste")}
        {field("segments", "Outros segmentos", "Demonstração / teste")}
        {field("products", "Produtos comercializados", "Produto A, Produto B")}
        {field("services", "Serviços prestados", "Serviço A, Serviço B")}
        {field("keywords", "Palavras-chave", "termos relevantes")}
      </>)}

      {block("Cobertura de atendimento", "Informe onde sua empresa pode atender oportunidades.", <>
        <div className="space-y-2">
          <label className="flex items-center gap-2 text-sm font-semibold text-slate-700"><input type="checkbox" checked={allStates || isAllCoverage(draft.servedStates)} onChange={event => { setAllStates(event.target.checked); change("servedStates", event.target.checked ? "Todos" : ""); }} /> Todo o Brasil (27 UFs)</label>
          {!(allStates || isAllCoverage(draft.servedStates)) && field("servedStates", "Estados atendidos", "SP, RJ, MG ou Todos")}
          <p className="text-xs text-slate-500">Marcar todos envia as 27 UFs válidas ao cadastro, sem gerar erro de validação.</p>
        </div>
        <div className="space-y-2">
          <label className="flex items-center gap-2 text-sm font-semibold text-slate-700"><input type="checkbox" checked={allMunicipalities || isAllCoverage(draft.servedMunicipalities)} onChange={event => { setAllMunicipalities(event.target.checked); change("servedMunicipalities", event.target.checked ? "Todos" : ""); }} /> Todos os municípios</label>
          {!(allMunicipalities || isAllCoverage(draft.servedMunicipalities)) && field("servedMunicipalities", "Municípios atendidos", "Campinas, Niterói ou Todos")}
          <p className="text-xs text-slate-500">Todos os municípios = sem restrição municipal no perfil.</p>
        </div>
      </>)}

      {block("Códigos de catálogo", "Use códigos separados por vírgula quando forem conhecidos.", <>
        {field("catmatCodes", "Códigos CATMAT", "códigos separados por vírgula")}
        {field("catserCodes", "Códigos CATSER", "códigos separados por vírgula")}
      </>)}

      {block("Faixa de valores", "Faixa de valores das oportunidades que interessam à empresa.", <>
        {field("minimumValue", "Valor mínimo (R$)", "0", "number")}
        {field("maximumValue", "Valor máximo (R$)", "0", "number")}
      </>)}

      <div className="flex justify-end">
        <button
          disabled={save.isPending}
          className="rounded-lg bg-[#102B4E] px-5 py-2.5 text-sm font-semibold text-white disabled:opacity-60"
        >
          {save.isPending ? "Salvando…" : "Salvar perfil"}
        </button>
      </div>
    </form>
  );
}
