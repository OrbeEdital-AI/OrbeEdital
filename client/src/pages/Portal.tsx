import { useEffect, useMemo, useState } from "react";
import { Link, Route, Switch, useLocation, useSearch } from "wouter";
import {
  Bell,
  Building2,
  CalendarRange,
  CheckCircle2,
  Database,
  FileSearch,
  Heart,
  Headphones,
  LayoutDashboard,
  LogOut,
  Menu,
  Shield,
  Sparkles,
  X,
  Wallet,
} from "lucide-react";
import { trpc } from "@/lib/trpc";
import { toast } from "sonner";
import { useAuth } from "@/_core/hooks/useAuth";
import BrandMark from "@/components/BrandMark";
import type { AnyOpportunity } from "./portal/common";
import { AdminOverview, FinancePage, SourcesPage } from "./portal/AdminPages";
import { ProfilePage, SavedSearches } from "./portal/AccountPages";
import { BillingPage } from "./portal/BillingPage";
import { subscriptionPeriod } from "./portal/subscriptionPeriod";
import { AgendaPage, NotificationsPage } from "./portal/AgendaNotifications";
import { SupportPage } from "./SupportPages";
import { OrbeAIPage } from "./OrbeAIPage";
import {
  Dashboard,
  OpportunityDetailPage,
  OpportunityList,
  SearchPanel,
} from "./portal/OpportunityPages";

export default function Portal() {
  const auth = useAuth();
  const [path, navigate] = useLocation();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [query, setQueryState] = useState("");
  const [state, setState] = useState("");
  const [source, setSource] = useState<"" | "pncp" | "compras.gov.br">("");
  const [page, setPage] = useState(1);
  const [verificationFeedback, setVerificationFeedback] = useState("");
  const [restoredSearchUrl, setRestoredSearchUrl] = useState("");
  const resendVerification = trpc.auth.requestEmailVerification.useMutation();
  const emailVerified = Boolean(auth.user?.emailVerifiedAt);
  const recordSearch = trpc.opportunities.recordSearch.useMutation();
  const locationSearch = useSearch();
  const overviewFilters = new URLSearchParams(locationSearch);
  const deadlineFrom = overviewFilters.get("deadlineFrom") || undefined;
  const deadlineTo = overviewFilters.get("deadlineTo") || undefined;
  const createdFrom = overviewFilters.get("createdFrom") || undefined;
  const savedSearchRequested =
    path === "/app/opportunities" &&
    new URLSearchParams(locationSearch).get("savedSearch") === "1";

  useEffect(() => {
    if (path !== "/app/opportunities" || !auth.user || !emailVerified) {
      setRestoredSearchUrl("");
      return;
    }
    const params = new URLSearchParams(locationSearch);
    if (params.get("savedSearch") !== "1" && !["query", "state", "source", "deadlineFrom", "deadlineTo", "createdFrom"].some(key => params.has(key))) {
      setRestoredSearchUrl(locationSearch);
      return;
    }

    // Primeiro restaura todos os filtros; a consulta fica bloqueada até este estado ser aplicado.
    setQueryState(params.get("query") ?? "");
    setState(params.get("state") ?? "");
    const savedSource = params.get("source");
    setSource(
      savedSource === "pncp" || savedSource === "compras.gov.br"
        ? savedSource
        : ""
    );
    setPage(1);
    setRestoredSearchUrl(locationSearch);

    // Pesquisas iniciadas pela página inicial também são consultas efetivas.
    recordSearch.mutateAsync().catch(error => {
      toast.error(error instanceof Error ? error.message : "Não foi possível registrar a pesquisa.");
    });
  }, [path, locationSearch, auth.user?.id, emailVerified]);
  const setQuery = (value: string) => { setQueryState(value); setPage(1); };
  const setSearchState = (value: string) => { setState(value); setPage(1); };
  const setSearchSource = (value: "" | "pncp" | "compras.gov.br") => { setSource(value); setPage(1); };
  const subscriptionAccess = trpc.billing.access.useQuery(undefined, {
    enabled: !!auth.user && emailVerified,
    retry: 1,
    refetchInterval: window.location.search.includes("checkout=return") ? 5000 : false,
  });
  const accessReady = subscriptionAccess.data?.hasSubscription === true;
  const planUsage = trpc.billing.usage.useQuery(undefined, { enabled: !!auth.user && emailVerified && accessReady, refetchInterval: window.location.search.includes("checkout=return") ? 5000 : false });
  const period = path === "/app" ? subscriptionPeriod(planUsage.data?.plan?.currentPeriodEnd) : null;
  const verifyPayment = trpc.billing.verifyPayment.useMutation({
    onSuccess: async result => {
      await Promise.all([planUsage.refetch(), subscriptionAccess.refetch()]);
      if (result.activated > 0) toast.success("Pagamento confirmado. Seu acesso está sendo liberado.");
      else toast.info("Consulta concluída. Ainda não encontramos uma cobrança aprovada.");
    },
    onError: error => toast.error(error.message || "Não foi possível consultar o Mercado Pago."),
  });
  const resumePlan = trpc.billing.resumePlan.useQuery(undefined, { enabled: !!auth.user && emailVerified && !accessReady && !subscriptionAccess.isPending });
  const notificationSummary = trpc.notifications.list.useQuery(undefined, { enabled: !!auth.user && emailVerified && accessReady, refetchInterval: 60000 });
  const summary = trpc.dashboard.indicators.useQuery(undefined, {
    enabled: !!auth.user && emailVerified && accessReady && path === "/app",
    retry: false,
    staleTime: 30_000,
  });
  const recommendations = trpc.dashboard.recommendations.useQuery(undefined, { enabled: !!auth.user && emailVerified && accessReady && path === "/app" });
  const handleExplicitSearch = async () => { await recordSearch.mutateAsync(); };
  const searchInput = {
    query: query || undefined,
    states: state ? [state] : undefined,
    source: source || undefined,
    onlyOpen: true,
    deadlineFrom,
    deadlineTo,
    createdFrom,
    page,
    pageSize: 25,
  };
  const searchEnabled = !!auth.user && emailVerified && accessReady &&
    path === "/app/opportunities" && (!savedSearchRequested || restoredSearchUrl === locationSearch);
  const searchQuery = trpc.opportunities.search.useQuery(searchInput, { enabled: searchEnabled });
  const noticePreview = trpc.opportunities.noticePreview.useQuery(searchInput, {
    enabled: searchEnabled && page === 1 && !!query.trim() && !searchQuery.data &&
      (searchQuery.isFetching || searchQuery.isError),
    retry: false,
    staleTime: 20_000,
  });
  const showNoticePreview = searchEnabled && page === 1 && !searchQuery.data &&
    !!noticePreview.data?.length && (searchQuery.isLoading || searchQuery.isError);
  const favorites = trpc.favorites.list.useQuery(undefined, {
    enabled: !!auth.user && emailVerified && accessReady && (path === "/app/favorites" || path === "/app"),
  });
  const favoriteChanges = trpc.dashboard.favoriteChanges.useQuery(undefined, {
    enabled: !!auth.user && emailVerified && accessReady && path === "/app",
  });
  const dashboardSavedSearches = trpc.savedSearches.list.useQuery(undefined, {
    enabled: !!auth.user && emailVerified && accessReady && path === "/app",
  });
  const logout = trpc.auth.logout.useMutation({
    onSuccess: async () => {
      await auth.refresh();
      navigate("/");
    },
  });
  const me = auth.user as (typeof auth.user & { role?: string }) | null;
  const canManageSources = ["superadmin", "admin", "source_operator"].includes(
    me?.role ?? ""
  );
  const canViewFinance = ["superadmin", "admin", "finance"].includes(
    me?.role ?? ""
  );
  const canViewAdmin = ["superadmin", "admin", "source_operator"].includes(
    me?.role ?? ""
  );
  const hasProfessionalPlan = planUsage.data?.plan?.code === "profissional";
  const navigationGroups = useMemo(
    () => [
      { label: "Principal", items: [
        { label: "Visão geral", href: "/app", icon: LayoutDashboard },
        { label: "Oportunidades", href: "/app/opportunities", icon: FileSearch },
        { label: "Agenda de licitações", href: "/app/agenda", icon: CalendarRange },
        { label: "Notificações", href: "/app/notifications", icon: Bell },
      ]},
      { label: "Inteligência", items: [
        ...(hasProfessionalPlan ? [{ label: "Orbe IA", href: "/app/orbe-ia", icon: Sparkles }] : []),
        { label: "Favoritos", href: "/app/favorites", icon: Heart },
      ]},
      { label: "Conta e suporte", items: [
        { label: "Perfil da empresa", href: "/app/profile", icon: Building2 },
        { label: "Planos e assinatura", href: "/app/billing", icon: Wallet },
        { label: "Suporte", href: "/app/support", icon: Headphones },
      ]},
      ...(canViewAdmin ? [{ label: "Administração", items: [
        { label: "Painel administrativo", href: "/app/admin", icon: Shield },
        ...(canManageSources ? [{ label: "Fontes de dados", href: "/app/admin/sources", icon: Database }] : []),
        ...(canViewFinance ? [{ label: "Financeiro", href: "/app/admin/finance", icon: Wallet }] : []),
      ]}] : []),
    ],
    [canManageSources, canViewFinance, canViewAdmin, hasProfessionalPlan]
  );
  const sections = navigationGroups.flatMap(group => group.items);

  if (auth.loading)
    return (
      <div className="grid min-h-screen place-items-center text-slate-500">
        Verificando sua sessão…
      </div>
    );
  if (!auth.user)
    return (
      <div className="grid min-h-screen place-items-center bg-slate-50 p-6">
        <div className="max-w-md rounded-2xl border bg-white p-8 text-center shadow-sm">
          <Shield className="mx-auto h-10 w-10 text-cyan-700" />
          <h1 className="mt-4 text-xl font-bold text-[#102B4E]">
            Entre para acessar o OrbeEdital
          </h1>
          <p className="mt-2 text-sm text-slate-600">
            Sua sessão não está autenticada. Faça login para continuar.
          </p>
          <Link
            className="mt-5 inline-flex rounded-lg bg-[#102B4E] px-5 py-2.5 font-semibold text-white"
            href="/login"
          >
            Ir para login
          </Link>
        </div>
      </div>
    );

  if (!emailVerified) {
    const resend = async () => {
      setVerificationFeedback("");
      try {
        const result = await resendVerification.mutateAsync({});
        setVerificationFeedback(
          result.sent
            ? "Link de confirmação enviado. Confira sua caixa de entrada e o spam."
            : "Não foi possível enviar um novo link agora ou já existe um envio recente. Aguarde um minuto e tente novamente."
        );
      } catch {
        setVerificationFeedback("Não foi possível solicitar o link agora. Tente novamente mais tarde.");
      }
    };
    return (
      <main className="grid min-h-screen place-items-center bg-slate-50 p-6">
        <section className="w-full max-w-lg border border-amber-200 bg-white p-8 text-center shadow-sm">
          <Shield className="mx-auto h-10 w-10 text-amber-600" />
          <h1 className="mt-4 text-2xl font-bold text-[#102B4E]">Confirme seu e-mail</h1>
          <p className="mt-3 text-sm leading-6 text-slate-600">
            Para proteger sua conta, confirme o endereço <strong>{auth.user.email}</strong> antes de acessar o portal.
            Use o link enviado ou solicite um novo abaixo.
          </p>
          <button
            className="mt-6 w-full bg-[#087eaa] px-4 py-3 font-semibold text-white hover:bg-[#066b92] disabled:opacity-60"
            disabled={resendVerification.isPending}
            onClick={resend}
            type="button"
          >
            {resendVerification.isPending ? "Enviando…" : "Reenviar link de confirmação"}
          </button>
          {verificationFeedback && <p aria-live="polite" className="mt-4 text-sm text-slate-700">{verificationFeedback}</p>}
          <button className="mt-5 text-sm font-semibold text-slate-600 underline" onClick={() => logout.mutate()} type="button">Sair</button>
        </section>
      </main>
    );
  }

  const privilegedUser = ["superadmin", "admin", "source_operator", "support", "finance"].includes(me?.role ?? "");
  if (emailVerified && !privilegedUser && subscriptionAccess.isPending) {
    return <div className="grid min-h-screen place-items-center bg-slate-50 p-6 text-slate-600">
      <div className="text-center"><div className="mx-auto mb-4 h-8 w-8 animate-spin rounded-full border-2 border-cyan-700 border-t-transparent" role="status" aria-label="Carregando" />
        <p className="font-medium">Verificando sua assinatura…</p>
        <p className="mt-2 text-sm text-slate-500">Aguarde enquanto confirmamos seu acesso.</p>
      </div>
    </div>;
  }
  if (emailVerified && !privilegedUser && subscriptionAccess.isError) {
    return <main className="grid min-h-screen place-items-center bg-slate-50 p-6"><section className="max-w-md rounded-xl border bg-white p-6 text-center">
      <h1 className="text-lg font-semibold text-[#102B4E]">Não foi possível verificar sua assinatura</h1>
      <p className="mt-2 text-sm text-slate-600">Sua conta não foi bloqueada. O serviço de verificação não respondeu. Tente novamente.</p>
      <button type="button" onClick={() => subscriptionAccess.refetch()} className="mt-4 rounded-lg bg-[#102B4E] px-5 py-2.5 font-semibold text-white">Tentar novamente</button>
    </section></main>;
  }
  if (emailVerified && !privilegedUser && !subscriptionAccess.data?.hasSubscription) {
    const returnedFromCheckout = new URLSearchParams(window.location.search).get("checkout") === "return";
    return (
      <main className="grid min-h-screen place-items-center bg-slate-50 p-6">
        <section className="w-full max-w-xl rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm">
          <Wallet className="mx-auto h-11 w-11 text-cyan-700" />
          <h1 className="mt-5 text-2xl font-bold text-[#102B4E]">{returnedFromCheckout ? "Estamos confirmando seu pagamento" : "Ative sua assinatura para acessar o portal"}</h1>
          <p className="mt-3 text-sm leading-6 text-slate-600">{returnedFromCheckout ? "O Mercado Pago retornou ao OrbeEdital. A liberação acontece automaticamente assim que recebermos a confirmação do pagamento. Esta página verifica o status periodicamente." : "Sua conta foi criada, mas o portal ainda está bloqueado porque não encontramos uma assinatura ativa. Escolha um plano e conclua o pagamento para liberar o acesso."}</p>
          {returnedFromCheckout && <p className="mt-4 text-xs text-slate-500">Não é necessário realizar outro pagamento enquanto a confirmação estiver sendo processada.</p>}
          <div className="mt-6 flex flex-col justify-center gap-3 sm:flex-row">
            <button disabled={verifyPayment.isPending} onClick={() => verifyPayment.mutate()} className="rounded-lg border border-slate-300 px-5 py-3 text-sm font-semibold text-slate-700 disabled:cursor-wait disabled:opacity-60">{verifyPayment.isPending ? "Consultando Mercado Pago…" : "Verificar pagamento"}</button>
            <button disabled={resumePlan.isLoading} onClick={() => navigate(resumePlan.data ? `/plans?resume=${encodeURIComponent(resumePlan.data)}` : "/plans")} className="rounded-lg bg-[#0c3153] px-5 py-3 text-sm font-semibold text-white disabled:opacity-60">Ver planos</button>
          </div>
          <button onClick={() => logout.mutate()} className="mt-5 text-sm text-slate-500 underline">Sair da conta</button>
        </section>
      </main>
    );
  }

  const title =
    sections.find(item => item.href === path)?.label ??
    (path === "/app/billing"
      ? "Planos e assinatura"
      : path === "/app/profile"
      ? "Perfil da empresa"
      : path === "/app/opportunities/saved-searches"
        ? "Pesquisas salvas"
      : path.includes("sources")
        ? "Fontes de dados"
        : path.includes("finance")
          ? "Financeiro"
          : path.includes("opportunities/")
            ? "Detalhe da oportunidade"
            : "Visão geral");
  return (
    <div className="min-h-screen bg-[#edf3f8] text-[#18344d] md:flex">
      {mobileMenuOpen && <button aria-label="Fechar menu" className="fixed inset-0 z-40 bg-slate-950/50 backdrop-blur-[2px] md:hidden" onClick={() => setMobileMenuOpen(false)} type="button" />}
      <button aria-label="Abrir menu" className="fixed left-4 top-4 z-30 grid h-12 w-12 place-items-center rounded-full border border-white/15 bg-[#102b4e] text-white shadow-lg md:hidden" onClick={() => setMobileMenuOpen(true)} type="button">
        <Menu size={21} />
      </button>
      <aside className={`${mobileMenuOpen ? "fixed inset-y-0 left-0 z-50 flex w-[min(19rem,85vw)] shadow-2xl" : "hidden"} flex-col border-r border-[#0b2542] bg-gradient-to-b from-[#0b2542] via-[#102f50] to-[#164666] text-white md:sticky md:top-0 md:flex md:h-screen md:w-64 md:shrink-0 md:border-r`}>
        <div className="flex items-center justify-between border-b border-white/10 px-5 py-5">
          <button aria-label="Fechar menu" className="ml-auto rounded-lg p-2 text-blue-100 hover:bg-white/10 md:hidden" onClick={() => setMobileMenuOpen(false)} type="button"><X size={20} /></button>
          <BrandMark variant="dark" />
          <span className="rounded-full border border-cyan-300/30 bg-cyan-300/15 px-2 py-1 text-[10px] font-bold uppercase tracking-wide text-cyan-100">
            Portal
          </span>
        </div>
        <nav
          aria-label="Navegação do portal"
          className="flex flex-1 flex-col gap-1 overflow-y-auto px-3 pb-4 md:space-y-1"
        >
          {navigationGroups.map(group => group.items.length > 0 && (
            <section key={group.label} className="mb-3">
              <p className="mb-2 px-3 pt-2 text-[10px] font-bold uppercase tracking-[0.16em] text-[#55c4e6]">{group.label}</p>
              <div className="space-y-1">
                {group.items.map(({ label, href, icon: Icon }) => (
                  <Link key={href} href={href} onClick={() => setMobileMenuOpen(false)}
                    className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition ${path === href || (href === "/app/opportunities" && path.startsWith("/app/opportunities/")) ? "bg-[#087eaa] text-white shadow-[0_4px_14px_rgba(0,0,0,0.18)] ring-1 ring-cyan-200/30" : "text-[#d8e8f5] hover:bg-[#1d496b] hover:text-white"}`}>
                    <Icon size={18} />{label}
                  </Link>
                ))}
              </div>
            </section>
          ))}
        </nav>
        <div className="mt-auto border-t border-white/15 p-3 sm:p-4">
          <div className="flex items-center gap-3">
            <div className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[#00a6cf] font-semibold text-[#062a46]">
              {me?.name?.slice(0, 1).toUpperCase() ?? "C"}
            </div>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold">{me?.name}</p>
              <p className="truncate text-xs text-[#a9c6dc]">{me?.email}</p>
            </div>
          </div>
          <button
            className="mt-3 flex w-full items-center gap-2 rounded-md px-3 py-2 text-sm text-blue-100 hover:bg-white/10 hover:text-white"
            onClick={() => logout.mutate()}
            type="button"
          >
            <LogOut size={16} />
            Sair
          </button>
        </div>
      </aside>
      <main className="min-w-0 flex-1">
        <header className="relative z-10 flex items-center justify-between border-b border-[#c4d5e2] bg-[#e4edf5]/95 px-5 pb-4 pt-20 shadow-sm backdrop-blur sm:px-8 sm:pt-20 md:sticky md:top-0 md:py-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-cyan-800">
              OrbeEdital / Portal
            </p>
            <h1 className="mt-1 text-xl font-bold text-[#102B4E]">{title}</h1>
          </div>
          <div className="flex items-center gap-3">
            {path !== "/app/notifications" && <Link href="/app/notifications" aria-label="Abrir notificações" className="relative rounded-full border border-slate-300 bg-white p-2 text-[#102B4E] hover:bg-slate-50"><Bell size={18} />{(notificationSummary.data?.unread ?? 0) > 0 && <span className="absolute -right-1 -top-1 grid h-4 min-w-4 place-items-center rounded-full bg-rose-600 px-1 text-[10px] font-bold text-white">{notificationSummary.data?.unread}</span>}</Link>}
            <span className="hidden rounded-full border border-cyan-200 bg-cyan-50 px-3 py-1.5 text-xs font-medium text-cyan-900 sm:inline">
              {planUsage.data?.plan ? `Plano: ${planUsage.data.plan.name}` : "Sem assinatura ativa"}
            </span>
          </div>
        </header>
        <div className="mx-auto max-w-7xl space-y-6 p-5 sm:p-8">
          {path === "/app" && !planUsage.isLoading && (
            <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wide text-cyan-800">Consumo da assinatura</p>
                  <h2 className="mt-1 text-lg font-bold text-[#102B4E]">{planUsage.data?.plan ? planUsage.data.plan.name : "Escolha seu plano"}</h2>
                </div>
                <Link href="/app/billing" className="rounded-lg bg-[#102B4E] px-4 py-2 text-sm font-semibold text-white hover:bg-[#173f60]">
                  {planUsage.data?.plan ? "Ver assinatura" : "Conhecer planos"}
                </Link>
              </div>
              {planUsage.data?.hasSubscription && planUsage.data.limits && planUsage.data.usage ? (
                <div className="mt-4 grid gap-4 md:grid-cols-3">
                  {[
                    { label: "Pesquisas neste mês", used: planUsage.data.usage.searchesThisMonth, limit: Number(planUsage.data.limits.maxSearchesPerMonth ?? 0) },
                    { label: "Oportunidades favoritas", used: planUsage.data.usage.favorites, limit: Number(planUsage.data.limits.maxFavorites ?? 0) },
                    { label: "Pesquisas salvas", used: planUsage.data.usage.savedSearches, limit: Number(planUsage.data.limits.maxSavedSearches ?? 0) },
                  ].map(item => {
                    const percent = item.limit > 0 ? Math.min(100, Math.round(item.used / item.limit * 100)) : 0;
                    return (
                      <div key={item.label} className="space-y-1.5">
                        <div className="flex justify-between gap-2 text-sm">
                          <span className="font-medium text-slate-700">{item.label}</span>
                          <span className="text-slate-500">{item.used.toLocaleString("pt-BR")} / {item.limit.toLocaleString("pt-BR")}</span>
                        </div>
                        <div className="h-2 overflow-hidden rounded-full bg-slate-100">
                          <div className={`h-full rounded-full ${percent >= 80 ? "bg-amber-500" : "bg-cyan-700"}`} style={{ width: `${percent}%` }} />
                        </div>
                        <p className="text-xs text-slate-500">Restam {Math.max(0, item.limit - item.used).toLocaleString("pt-BR")}</p>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <p className="mt-3 text-sm text-slate-600">Sua empresa ainda não possui uma assinatura ativa. Escolha o Essencial ou o Profissional para começar a pesquisar licitações.</p>
              )}
            </section>
          )}
          <div className="orbe-client-pages">
          <Switch>
            <Route path="/app/billing">
              <BillingPage />
            </Route>
            <Route path="/app/admin/sources">
              <SourcesPage isAdmin={canManageSources} />
            </Route>
            <Route path="/app/admin/finance">
              <FinancePage isAdmin={canViewFinance} />
            </Route>
            <Route path="/app/admin">
              <AdminOverview isAdmin={canViewAdmin} />
            </Route>
            <Route path="/app/agenda">
              <AgendaPage />
            </Route>
            <Route path="/app/notifications">
              <NotificationsPage />
            </Route>
            <Route path="/app/support">
              <SupportPage />
            </Route>
            <Route path="/app/orbe-ia">
              <OrbeAIPage />
            </Route>
            <Route path="/app/profile">
              <ProfilePage />
            </Route>
            <Route path="/app/opportunities/saved-searches">
              <div className="space-y-4">
                <Link href="/app/opportunities" className="inline-flex items-center gap-2 text-sm font-semibold text-cyan-800 hover:underline">← Voltar para oportunidades</Link>
                <SavedSearches />
              </div>
            </Route>
            <Route path="/app/opportunities/:id">
              <OpportunityDetailPage />
            </Route>
            <Route path="/app/favorites">
              <OpportunityList
                items={((favorites.data ?? []) as AnyOpportunity[]).filter(item => {
                  if (!deadlineFrom && !deadlineTo) return true;
                  const deadline = item.proposalDeadline ? new Date(item.proposalDeadline).getTime() : NaN;
                  return Number.isFinite(deadline) && (!deadlineFrom || deadline >= new Date(deadlineFrom).getTime()) && (!deadlineTo || deadline < new Date(deadlineTo).getTime());
                })}
                loading={favorites.isLoading}
                error={favorites.error?.message}
                empty={deadlineFrom || deadlineTo ? "Nenhum favorito com vencimento nesse período." : "Você ainda não salvou oportunidades."}
              />
            </Route>
            <Route path="/app/opportunities">
              <>
                <SearchPanel
                  key={savedSearchRequested ? restoredSearchUrl : "manual"}
                  query={query}
                  setQuery={setQuery}
                  state={state}
                  setState={setSearchState}
                  source={source}
                  setSource={setSearchSource}
                  onSearch={handleExplicitSearch}
                />
                {showNoticePreview && <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-cyan-200 bg-cyan-50 px-4 py-3 text-sm text-cyan-950">
                  <p>{searchQuery.isError
                    ? "Mostrando os avisos encontrados no texto. A busca nos itens não terminou."
                    : "Primeiros resultados encontrados no texto dos avisos. A busca nos itens ainda está em andamento."}</p>
                  {searchQuery.isError && <button type="button" className="font-semibold underline" onClick={() => void searchQuery.refetch()}>Tentar busca completa novamente</button>}
                </div>}
                <OpportunityList
                  items={(searchQuery.data?.items ?? (showNoticePreview ? noticePreview.data : []) ?? []) as AnyOpportunity[]}
                  allowFavorites={!showNoticePreview}
                  loading={!showNoticePreview && (searchQuery.isLoading || (savedSearchRequested && restoredSearchUrl !== locationSearch))}
                  error={showNoticePreview ? undefined : searchQuery.error?.message}
                  empty="Nenhuma oportunidade encontrada com estes filtros."
                  onRetry={() => searchQuery.refetch()}
                  pagination={searchQuery.data ? { page: searchQuery.data.page, totalPages: searchQuery.data.totalPages, total: searchQuery.data.total, onPageChange: setPage } : undefined}
                />
              </>
            </Route>
            <Route path="/app">
              {period && period.reminderDays !== null && (
                <aside aria-label="Aviso sobre a vigência do plano" className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">
                  <div>
                    <p className="font-semibold">{period.reminderDays === 0 ? "Seu plano vence hoje" : `${period.reminderDays === 1 ? "Falta 1 dia" : `Faltam ${period.reminderDays} dias`} para o fim da vigência atual`}</p>
                    <p className="mt-1">Seu plano está vigente até {period.dateLabel}.</p>
                  </div>
                  <Link href="/app/billing" className="font-semibold underline underline-offset-2">Ver minha assinatura</Link>
                </aside>
              )}
              <Dashboard
                summary={summary.data}
                loading={summary.isLoading}
                error={summary.error?.message}
                favorites={favorites.data as AnyOpportunity[] | undefined}
                favoritesLoading={favorites.isLoading}
                favoritesError={favorites.error?.message}
                recommendations={recommendations.data}
                recommendationsLoading={recommendations.isLoading}
                recommendationsError={recommendations.error?.message}
                favoriteChanges={favoriteChanges.data}
                favoriteChangesLoading={favoriteChanges.isLoading}
                favoriteChangesError={favoriteChanges.error?.message}
                savedSearches={dashboardSavedSearches.data ?? []}
                onRetry={() => summary.refetch()}
              />
            </Route>
            <Route>
              <div className="rounded-xl border bg-white p-8 text-center">
                <h2 className="font-semibold">Módulo indisponível</h2>
                <p className="mt-2 text-sm text-slate-500">
                  Use o menu para abrir uma área disponível.
                </p>
              </div>
            </Route>
          </Switch>
          </div>
        </div>
      </main>
    </div>
  );
}
