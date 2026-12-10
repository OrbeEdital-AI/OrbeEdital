import { CollectionCoveragePage } from "@/pages/portal/CollectionCoveragePage";
import { licitaSystemSources } from "../../../shared/radarSources";
import { AdminPagination } from "./portal/common";
import { Fragment, useEffect, useMemo, useState } from "react";
import { Link, useLocation } from "wouter";
import {
  ArrowLeft, Database, LayoutDashboard, Sparkles,
  LogOut, Search, MessageCircle, ShieldCheck, Users, Wallet, RefreshCw, LockKeyhole, History, Menu, X,
} from "lucide-react";
import { useAuth } from "@/_core/hooks/useAuth";
import { trpc } from "@/lib/trpc";
import BrandMark from "@/components/BrandMark";
import { toast } from "sonner";
import { AdminOverview, FinancePage, SourcesPage } from "@/pages/portal/AdminPages";
import AdminAuditPage from "@/pages/AdminAuditPage";
import { AdminSupportPage } from "@/pages/SupportPages";
import { AdminOrbeAIPage } from "@/pages/OrbeAIPage";


/** Mensagens compreensíveis sem expor detalhes internos da API ao operador. */
function adminErrorMessage(error: unknown): string {
  const raw = error instanceof Error ? error.message : "";
  const message = raw.toLowerCase();
  if (/unauthorized|unauthenticated|não autenticado|sessão expirada|jwt expired/.test(message)) return "Sua sessão expirou. Entre novamente para continuar.";
  if (/forbidden|permission|permissão|acesso negado/.test(message)) return "Você não tem permissão para realizar esta operação.";
  if (/timeout|timed out|tempo limite/.test(message)) return "A operação demorou mais que o esperado. Tente novamente.";
  if (/network|fetch failed|failed to fetch|connection/.test(message)) return "Não foi possível conectar ao serviço. Verifique sua conexão e tente novamente.";
  if (/rate.limit|too many requests|429/.test(message)) return "Muitas solicitações em pouco tempo. Aguarde um momento e tente novamente.";
  return "Não foi possível concluir a operação. Tente novamente ou entre em contato com o suporte.";
}

type Section = "cobertura" | "radar" | "overview" | "customers" | "sources" | "finance" | "permissions" | "audit" | "settings" | "support" | "ia";

// Uma única entrada por tela existente: agrupamento por objetivo, sem rotas duplicadas.
const navGroups: { title: string; items: { id: Section; label: string; icon: typeof LayoutDashboard }[] }[] = [
  { title: "Operação de dados", items: [
    { id: "overview", label: "Visão geral", icon: LayoutDashboard },
    { id: "sources", label: "Fontes, sincronizações e agendamentos", icon: Database },
    { id: "cobertura", label: "Cobertura das coletas", icon: LayoutDashboard },
    { id: "radar", label: "OrbeRadar", icon: Search },
  ]},
  { title: "Clientes e suporte", items: [
    { id: "customers", label: "Clientes e empresas", icon: Users },
    { id: "permissions", label: "Acesso e permissões", icon: ShieldCheck },
    { id: "support", label: "Suporte", icon: MessageCircle },
  ]},
  { title: "Receita", items: [
    { id: "finance", label: "Assinaturas, pagamentos e planos", icon: Wallet },
  ]},
  { title: "Governança", items: [
    { id: "audit", label: "Auditoria e segurança", icon: History },
  ]},
  { title: "Configuração do produto", items: [
    { id: "ia", label: "Orbe IA e recomendações", icon: Sparkles },
    { id: "settings", label: "Configurações e comunicados", icon: LockKeyhole },
  ]},
];
const nav = navGroups.flatMap(group => group.items);
const sectionRoles: Record<Section, readonly string[]> = {
  overview: ["superadmin", "admin", "source_operator"],
  sources: ["superadmin", "admin", "source_operator"],
  cobertura: ["superadmin", "admin", "source_operator"],
  radar: ["superadmin"],
  customers: ["superadmin"],
  permissions: ["superadmin"],
  support: ["superadmin", "admin", "support"],
  finance: ["superadmin", "admin", "finance"],
  audit: ["superadmin"],
  ia: ["superadmin"],
  settings: ["superadmin"],
};
const canOpenSection = (role: string, section: Section) => sectionRoles[section].includes(role);
const defaultSectionForRole = (role: string): Section =>
  role === "support" ? "support" : role === "finance" ? "finance" : "overview";
const roleLabels: Record<string, string> = { superadmin: "Superadmin", admin: "Administrador", source_operator: "Operador de fontes", finance: "Financeiro", support: "Suporte", user: "Cliente" };
const sectionDescriptions: Record<Section, string> = {
  overview: "Resumo operacional, indicadores e situação dos módulos da plataforma.",
  customers: "Consulte contas, verificação de e-mail, papéis e sessões dos usuários.",
  radar: "Descoberta de oportunidades e publicação de registros confirmados no catálogo.",
  sources: "Acompanhe integrações ativas, fontes desativadas, agendamentos e execuções.",
  cobertura: "Acompanhe as consultas, páginas alcançadas, importações e pontos de retomada.",
  finance: "Consulte os registros financeiros disponíveis e identifique integrações pendentes.",
  permissions: "Entenda os papéis existentes e os limites de acesso aplicados no servidor.",
  audit: "Rastreie operações administrativas registradas e seus responsáveis.",
  support: "Gerencie a fila, prioridades, responsáveis, mensagens e histórico dos atendimentos.",
  ia: "Acompanhe o uso do Orbe IA, execuções do Radar e empresas atendidas pelo recurso Profissional.",
  settings: "Veja quais configurações já estão disponíveis e quais aguardam implementação.",
};

function date(value: string | Date | null | undefined) {
  if (!value) return "Nunca";
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? "—" : parsed.toLocaleString("pt-BR", { timeZone: "America/Recife" });
}

function AccessDenied() {
  return (
    <main className="grid min-h-screen place-items-center bg-slate-50 p-6">
      <section className="max-w-lg rounded-2xl border border-rose-200 bg-white p-8 text-center shadow-sm">
        <ShieldCheck className="mx-auto h-11 w-11 text-rose-600" />
        <h1 className="mt-4 text-2xl font-bold text-[#102B4E]">Acesso restrito</h1>
        <p className="mt-2 text-sm leading-6 text-slate-600">
          Esta área é exclusiva do Administrador Geral do OrbeEdital. Seu acesso foi negado pelo controle de permissões.
        </p>
        <Link href="/app" className="mt-6 inline-flex rounded-lg bg-[#102B4E] px-5 py-2.5 text-sm font-semibold text-white">Voltar ao portal</Link>
      </section>
    </main>
  );
}

function CustomerDirectory() {
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(5);
  const [editingCustomer, setEditingCustomer] = useState<any>(null);
  const [detailsUserId, setDetailsUserId] = useState<string | null>(null);
  const [editForm, setEditForm] = useState<Record<string, string>>({});
  const query = trpc.adminUsers.list.useQuery(
    { query: search.trim() || undefined, page, pageSize },
    { retry: false, placeholderData: previous => previous }
  );
  const data = query.data;
  const plansQuery = trpc.adminUsers.plans.useQuery();
  const utils = trpc.useUtils();
  const updateRole = trpc.adminUsers.updateRole.useMutation({
    onSuccess: async result => {
      toast.success(result.updated ? "Perfil atualizado e registrado na auditoria." : "O usuário já possui esse perfil.");
      await utils.adminUsers.list.invalidate();
      await utils.adminUsers.audit.invalidate();
    },
    onError: error => toast.error(adminErrorMessage(error)),
  });
  const updateCustomer = trpc.adminUsers.updateCustomer.useMutation({
    onSuccess: async result => {
      toast.success(result.emailVerificationReset
        ? "Dados atualizados. O cliente deverá confirmar novamente o novo e-mail."
        : "Dados cadastrais do cliente atualizados.");
      setEditingCustomer(null);
      await utils.adminUsers.list.invalidate();
      await utils.adminUsers.audit.invalidate();
    },
    onError: error => toast.error(adminErrorMessage(error)),
  });
  const updatePlan = trpc.adminUsers.updatePlan.useMutation({
    onSuccess: async result => {
      toast.success(`Plano do cliente atualizado para ${result.planName}.`);
      await utils.adminUsers.list.invalidate();
      await utils.adminUsers.audit.invalidate();
    },
    onError: error => toast.error(adminErrorMessage(error)),
  });
  const setSuspension = trpc.adminUsers.setSuspension.useMutation({
    onSuccess: async result => {
      toast.success(result.suspended ? `Conta suspensa. ${result.revokedCount} sessão(ões) encerrada(s).` : "Conta reativada com sucesso.");
      await utils.adminUsers.list.invalidate();
      await utils.adminUsers.audit.invalidate();
    },
    onError: error => toast.error(adminErrorMessage(error)),
  });
  const deleteAccount = trpc.adminUsers.deleteAccount.useMutation({
    onSuccess: async result => {
      toast.success(`Conta de ${result.email} excluída.`);
      await utils.adminUsers.list.invalidate();
      await utils.adminUsers.audit.invalidate();
    },
    onError: error => toast.error(adminErrorMessage(error)),
  });
  const revokeSessions = trpc.adminUsers.revokeSessions.useMutation({
    onSuccess: async result => {
      toast.success(result.revokedCount + " sessão(ões) encerrada(s).");
      await utils.adminUsers.audit.invalidate();
    },
    onError: error => toast.error(adminErrorMessage(error)),
  });
  return (
    <section className="space-y-4">
      <div className="flex flex-col gap-3 rounded-xl border bg-white p-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="font-semibold text-[#102B4E]">Base de clientes e usuários</h2>
          <p className="mt-1 text-sm text-slate-500">Consulta protegida. Senhas, hashes e tokens de sessão não são exibidos.</p>
        </div>
        <div className="relative w-full sm:max-w-sm">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input value={search} onChange={e => { setSearch(e.target.value); setPage(1); }} placeholder="Buscar por nome ou e-mail" className="w-full rounded-lg border py-2 pl-9 pr-3 text-sm outline-none focus:border-cyan-700" />
        </div>
      </div>
      <div className="overflow-hidden rounded-xl border bg-white">
        {query.isLoading ? <p className="p-8 text-center text-sm text-slate-500">Carregando usuários…</p> :
          query.error ? <div className="p-8 text-center"><p className="text-sm text-rose-700">{adminErrorMessage(query.error)}</p><button onClick={() => query.refetch()} className="mt-3 text-sm font-semibold text-cyan-800">Tentar novamente</button></div> :
          <>
            <div className="flex items-center justify-between border-b px-5 py-3 text-sm text-slate-500"><span>{data?.total ?? 0} usuários encontrados</span><button type="button" disabled={query.isFetching} onClick={async () => { const result = await query.refetch(); if (result.isError) toast.error("Não foi possível atualizar a lista de clientes."); else toast.success("Lista de clientes atualizada."); }} className="inline-flex items-center gap-2 font-medium text-cyan-800 disabled:cursor-wait disabled:opacity-50"><RefreshCw size={14} className={query.isFetching ? "animate-spin" : ""}/> {query.isFetching ? "Atualizando…" : "Atualizar"}</button></div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[620px] text-left text-sm">
                <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500"><tr><th className="px-5 py-3">Usuário</th><th className="px-4 py-3">Empresa</th><th className="px-4 py-3">Perfil / gestão</th><th className="px-4 py-3">Plano do cliente</th><th className="px-4 py-3">Situação</th><th className="px-4 py-3">Detalhes</th></tr></thead>
                <tbody>
                  {data?.items.map(user => <Fragment key={user.id}>
                    <tr className="border-t">
                    <td className="px-5 py-3"><p className="font-semibold text-slate-800">{user.name}</p><p className="text-xs text-slate-500">{user.email}</p></td>
                    <td className="px-4 py-3">{user.companyName ?? "Não vinculada"}</td>
                    <td className="px-4 py-3"><div className="flex items-center gap-2"><span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-medium">{user.role}</span>{user.role !== "superadmin" && <select aria-label={`Alterar perfil de ${user.name}`} disabled={updateRole.isPending} value={user.role} onChange={event => { const role = event.target.value as "user" | "admin" | "source_operator" | "support" | "finance"; if (window.confirm(`Confirma alterar o perfil de ${user.name} para ${role}?`)) updateRole.mutate({ userId: user.id, role }); }} className="max-w-36 rounded-md border px-2 py-1 text-xs"><option value="user">Cliente</option><option value="admin">Administrador</option><option value="source_operator">Operador de fontes</option><option value="support">Suporte</option><option value="finance">Financeiro</option></select>}</div></td>
                    <td className="px-4 py-3">
                      {user.role === "user" ? (
                        <div className="min-w-40 space-y-1">
                          <p className="text-xs font-medium text-slate-700">{user.planName ?? "Sem plano"}</p>
                          <select
                            aria-label={`Alterar plano de ${user.name}`}
                            disabled={!user.companyId || plansQuery.isLoading || updatePlan.isPending}
                            value={plansQuery.data?.find(plan => plan.name === user.planName)?.id ?? ""}
                            onChange={event => {
                              const selected = plansQuery.data?.find(plan => plan.id === event.target.value);
                              if (selected && window.confirm(`Confirma atribuir o plano ${selected.name} a ${user.companyName ?? user.name}? A alteração será registrada na auditoria.`)) {
                                updatePlan.mutate({ userId: user.id, planId: selected.id });
                              }
                            }}
                            className="max-w-40 rounded-md border px-2 py-1.5 text-xs"
                          >
                            <option value="" disabled>Selecionar plano</option>
                            {plansQuery.data?.map(plan => <option key={plan.id} value={plan.id}>{plan.name} · R$ {(plan.monthlyPriceCents / 100).toFixed(2).replace(".", ",")}/mês</option>)}
                          </select>
                          {user.subscriptionStatus && <p className="text-[11px] text-slate-500">Status: {user.subscriptionStatus}</p>}
                        </div>
                      ) : <span className="text-xs text-slate-400">Não aplicável</span>}
                    </td>
                    
                      <td className="px-4 py-3">{user.role === "user" ? (user.suspendedAt ? <span className="font-semibold text-rose-700">Suspenso</span> : <span className="font-semibold text-emerald-700">Ativo</span>) : <span className="text-slate-600">Administrativo</span>}</td>
                      <td className="px-4 py-3"><button type="button" aria-expanded={detailsUserId === user.id} onClick={() => setDetailsUserId(current => current === user.id ? null : user.id)} className="rounded-lg border px-3 py-2 text-xs font-semibold text-cyan-800">{detailsUserId === user.id ? "Fechar" : "Detalhes"}</button></td>
                    </tr>
                    {detailsUserId === user.id && <tr className="bg-slate-50"><td colSpan={6} className="p-4 sm:p-5">
                      <div className="mb-4 grid gap-2 text-xs text-slate-600 sm:grid-cols-3"><p>E-mail: {user.emailVerifiedAt ? "Verificado" : "Pendente"}</p><p>Cadastro: {date(user.createdAt)}</p><p>Último acesso: {date(user.lastSignedIn)}</p></div>
                      <div className="grid gap-4 md:grid-cols-2">
                        <section className="rounded-lg border bg-white p-4"><h3 className="mb-3 text-sm font-bold">Acesso e sessões</h3>
                      {user.role === "user" && <div className="w-36 space-y-2">
                        <div><span className={`inline-flex rounded-full px-2 py-1 text-[11px] font-semibold ${user.suspendedAt ? "bg-rose-100 text-rose-800" : "bg-emerald-100 text-emerald-800"}`}>{user.suspendedAt ? "Suspenso" : "Ativo"}</span>
                        {user.suspendedAt && <p className="mt-1 max-w-48 text-[11px] text-slate-500">Motivo: {user.suspensionReason || "Não informado"}</p>}</div>
                        {user.suspendedAt ? <button disabled={setSuspension.isPending} onClick={() => { if (window.confirm(`Reativar a conta de ${user.email}?`)) setSuspension.mutate({ userId: user.id, suspended: false }); }} className="w-full min-h-9 rounded-md border border-emerald-300 px-3 py-2 text-center text-xs font-semibold text-emerald-800 disabled:opacity-40">Reativar conta</button> : <button disabled={setSuspension.isPending} onClick={() => {
                          const reason = window.prompt(`Informe o motivo da suspensão de ${user.email}:`);
                          if (reason === null) return;
                          if (!reason.trim()) { toast.error("Informe um motivo para suspender a conta."); return; }
                          if (window.confirm(`Suspender ${user.email}? Todas as sessões atuais serão encerradas.`)) setSuspension.mutate({ userId: user.id, suspended: true, reason: reason.trim() });
                        }} className="w-full min-h-9 rounded-md border border-rose-300 px-3 py-2 text-center text-xs font-semibold text-rose-800 disabled:opacity-40">Suspender conta</button>}
                        <button disabled={revokeSessions.isPending} onClick={() => { if (window.confirm("Encerrar todas as sessões deste usuário? Ele precisará entrar novamente.")) revokeSessions.mutate({ userId: user.id }); }} className="block w-full min-h-9 rounded-md border border-amber-300 px-3 py-2 text-center text-xs font-semibold text-amber-800 disabled:opacity-40">Encerrar sessões</button>
                      </div>}
                    </section>
                        <section className="rounded-lg border bg-white p-4"><h3 className="mb-3 text-sm font-bold">Dados e ações administrativas</h3>{user.role === "user" && <div className="w-36 flex flex-col gap-2">
                      <button type="button" disabled={updateCustomer.isPending} onClick={() => {
                        setEditingCustomer(user);
                        setEditForm({
                          name: user.name ?? "", email: user.email ?? "", phone: user.phone ?? "",
                          companyName: user.companyName ?? "", cnpj: user.companyCnpj ?? "",
                          state: user.companyState ?? "", municipality: user.companyMunicipality ?? "",
                          primarySegment: user.companySegment ?? "",
                          segments: Array.isArray(user.profile_segments) ? user.profile_segments.join(", ") : "",
                          products: Array.isArray(user.profile_products) ? user.profile_products.join(", ") : "",
                          services: Array.isArray(user.profile_services) ? user.profile_services.join(", ") : "",
                          keywords: Array.isArray(user.profile_keywords) ? user.profile_keywords.join(", ") : "",
                          servedStates: Array.isArray(user.profile_served_states) ? user.profile_served_states.join(", ") : "",
                          servedMunicipalities: Array.isArray(user.profile_served_municipalities) ? user.profile_served_municipalities.join(", ") : "",
                          catmatCodes: Array.isArray(user.profile_catmat_codes) ? user.profile_catmat_codes.join(", ") : "",
                          catserCodes: Array.isArray(user.profile_catser_codes) ? user.profile_catser_codes.join(", ") : "",
                          minimumValue: user.profile_minimum_value == null ? "" : String(user.profile_minimum_value),
                          maximumValue: user.profile_maximum_value == null ? "" : String(user.profile_maximum_value),
                          notificationPreferences: JSON.stringify(user.profile_notification_preferences ?? {}, null, 2),
                        });
                      }} className="w-full min-h-9 rounded-md border border-cyan-300 px-3 py-2 text-center text-xs font-semibold text-cyan-900 hover:bg-cyan-50 disabled:opacity-40">Editar dados</button>
                      <button disabled={deleteAccount.isPending} onClick={() => {
                      const typedEmail = window.prompt(`EXCLUSÃO PERMANENTE\n\nEsta ação excluirá a conta de ${user.name} (${user.email}). Se a empresa não tiver outros usuários, os dados vinculados à empresa também serão removidos.\n\nPara confirmar, digite exatamente o e-mail do cliente:`);
                      if (typedEmail === null) return;
                      if (typedEmail.trim().toLowerCase() !== user.email.toLowerCase()) {
                        toast.error("O e-mail digitado não corresponde ao cliente.");
                        return;
                      }
                      if (window.confirm(`Confirma a exclusão permanente da conta ${user.email}? Esta ação não pode ser desfeita.`)) {
                        deleteAccount.mutate({ userId: user.id, confirmationEmail: typedEmail.trim() });
                      }
                    }} className="w-full min-h-9 rounded-md border border-rose-300 px-3 py-2 text-center text-xs font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-40">Excluir conta</button></div>}</section>
                      </div>
                    </td></tr>}
                  </Fragment>)}
                  {!data?.items.length && <tr><td colSpan={6} className="px-5 py-12 text-center text-slate-500">Nenhum usuário encontrado.</td></tr>}
                </tbody>
              </table>
            </div>
            <AdminPagination total={data?.total ?? 0} page={page} pageSize={pageSize} onPageChange={setPage} onPageSizeChange={size => { setPageSize(size); setPage(1); }} />
          </>}
      </div>
      {editingCustomer && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center overflow-y-auto bg-slate-950/60 p-3 backdrop-blur-sm sm:p-6" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget && !updateCustomer.isPending) setEditingCustomer(null); }}>
          <section role="dialog" aria-modal="true" aria-labelledby="edit-customer-title" className="my-auto max-h-[94vh] w-full max-w-4xl overflow-y-auto rounded-2xl border border-slate-200 bg-white shadow-2xl">
            <div className="sticky top-0 z-10 flex items-center justify-between gap-4 border-b border-slate-200 bg-white/95 px-5 py-4 backdrop-blur sm:px-7">
              <div><p className="text-xs font-bold uppercase tracking-[.16em] text-cyan-800">Gestão de clientes</p><h2 id="edit-customer-title" className="mt-1 text-xl font-bold text-[#102B4E]">Editar dados do cliente</h2><p className="mt-1 text-sm text-slate-500">{editingCustomer.name} · {editingCustomer.email}</p></div>
              <button type="button" disabled={updateCustomer.isPending} onClick={() => setEditingCustomer(null)} aria-label="Fechar edição" className="grid h-9 w-9 shrink-0 place-items-center rounded-full border text-slate-500 hover:bg-slate-50 disabled:opacity-40"><X size={18}/></button>
            </div>
            <form className="space-y-6 p-5 sm:p-7" onSubmit={event => {
              event.preventDefault();
              const required = ["name", "email"];
              if (required.some(key => !editForm[key]?.trim())) { toast.error("Nome e e-mail são obrigatórios."); return; }
              let notificationPreferences: Record<string, unknown>;
              try {
                const parsed = JSON.parse(editForm.notificationPreferences || "{}");
                if (!parsed || Array.isArray(parsed) || typeof parsed !== "object") throw new Error();
                notificationPreferences = parsed;
              } catch { toast.error("Preferências de notificação: informe um JSON válido."); return; }
              const parseMoney = (value: string) => value.trim() ? Number(value.replace(/\./g, "").replace(",", ".")) : null;
              const minimumValue = parseMoney(editForm.minimumValue ?? "");
              const maximumValue = parseMoney(editForm.maximumValue ?? "");
              if ((minimumValue !== null && (!Number.isFinite(minimumValue) || minimumValue < 0)) || (maximumValue !== null && (!Number.isFinite(maximumValue) || maximumValue < 0))) { toast.error("Informe valores mínimos e máximos válidos."); return; }
              const list = (key: string, upper = false) => (editForm[key] ?? "").split(",").map(item => item.trim()).filter(Boolean).map(item => upper ? item.toUpperCase() : item);
              updateCustomer.mutate({
                userId: editingCustomer.id,
                name: editForm.name.trim(), email: editForm.email.trim(), phone: editForm.phone.trim(),
                companyName: editForm.companyName.trim() || undefined, cnpj: editForm.cnpj.trim(),
                state: editForm.state.trim().toUpperCase(), municipality: editForm.municipality.trim(),
                primarySegment: editForm.primarySegment.trim(),
                segments: list("segments"), products: list("products"), services: list("services"), keywords: list("keywords"),
                servedStates: list("servedStates", true), servedMunicipalities: list("servedMunicipalities"),
                catmatCodes: list("catmatCodes"), catserCodes: list("catserCodes"),
                minimumValue, maximumValue, notificationPreferences,
              });
            }}>
              <div>
                <h3 className="text-sm font-bold text-[#102B4E]">Dados de acesso e contato</h3>
                <div className="mt-3 grid gap-4 sm:grid-cols-2">
                  
                  {[
                    ["name", "Nome do responsável"], ["email", "E-mail de acesso"], ["phone", "Telefone"],
                    ["companyName", "Razão social"], ["cnpj", "CNPJ"], ["state", "UF"],
                    ["municipality", "Município"], ["primarySegment", "Segmento principal"],
                  ].map(([key, label]) => <label key={key} className="block text-xs font-semibold text-slate-600">{label}<input value={editForm[key] ?? ""} onChange={event => setEditForm(current => ({ ...current, [key]: event.target.value }))} className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm font-normal text-slate-800 outline-none transition focus:border-cyan-600 focus:ring-2 focus:ring-cyan-100" /></label>)}
                </div>
              </div>
              <div>
                <h3 className="text-sm font-bold text-[#102B4E]">Perfil comercial e cobertura</h3>
                <p className="mt-1 text-xs text-slate-500">Separe vários itens por vírgula.</p>
                <div className="mt-3 grid gap-4 sm:grid-cols-2">
                  {[
                    ["segments", "Outros segmentos"], ["products", "Produtos comercializados"], ["services", "Serviços prestados"],
                    ["keywords", "Palavras-chave"], ["servedStates", "Estados atendidos"], ["servedMunicipalities", "Municípios atendidos"],
                    ["catmatCodes", "Códigos CATMAT"], ["catserCodes", "Códigos CATSER"],
                  ].map(([key, label]) => <label key={key} className="block text-xs font-semibold text-slate-600">{label}<textarea rows={2} value={editForm[key] ?? ""} onChange={event => setEditForm(current => ({ ...current, [key]: event.target.value }))} className="mt-1.5 w-full resize-y rounded-lg border border-slate-300 px-3 py-2.5 text-sm font-normal text-slate-800 outline-none transition focus:border-cyan-600 focus:ring-2 focus:ring-cyan-100" /></label>)}
                </div>
              </div>
              <div>
                <h3 className="text-sm font-bold text-[#102B4E]">Faixa de valores de interesse</h3>
                <div className="mt-3 grid gap-4 sm:grid-cols-2">
                  {[
                    ["minimumValue", "Valor mínimo (R$)"], ["maximumValue", "Valor máximo (R$)"],
                  ].map(([key, label]) => <label key={key} className="block text-xs font-semibold text-slate-600">{label}<input inputMode="decimal" value={editForm[key] ?? ""} onChange={event => setEditForm(current => ({ ...current, [key]: event.target.value }))} className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm font-normal text-slate-800 outline-none transition focus:border-cyan-600 focus:ring-2 focus:ring-cyan-100" /></label>)}
                </div>
              </div>
              <div>
                <h3 className="text-sm font-bold text-[#102B4E]">Preferências de notificação</h3>
                <label className="mt-3 block text-xs font-semibold text-slate-600">Configuração em JSON<textarea rows={5} spellCheck={false} value={editForm.notificationPreferences ?? "{}"} onChange={event => setEditForm(current => ({ ...current, notificationPreferences: event.target.value }))} className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2.5 font-mono text-xs font-normal text-slate-800 outline-none transition focus:border-cyan-600 focus:ring-2 focus:ring-cyan-100" /></label>
              </div>
              <div className="sticky bottom-0 -mx-5 -mb-5 flex flex-col-reverse gap-2 border-t border-slate-200 bg-white/95 px-5 py-4 backdrop-blur sm:-mx-7 sm:-mb-7 sm:flex-row sm:justify-end sm:px-7">
                <button type="button" disabled={updateCustomer.isPending} onClick={() => setEditingCustomer(null)} className="min-h-10 rounded-lg border border-slate-300 px-5 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40">Cancelar</button>
                <button type="submit" disabled={updateCustomer.isPending} className="min-h-10 rounded-lg bg-[#087eaa] px-6 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-[#066b92] disabled:cursor-wait disabled:opacity-60">{updateCustomer.isPending ? "Salvando alterações…" : "Salvar todos os dados"}</button>
              </div>
            </form>
          </section>
        </div>
      )}
    </section>
  );
}

function PermissionsPage() {
  // Matrix reflects the procedure middleware in server/_core/trpc.ts and
  // the actual router declarations, not the visibility of menu items.
  const columns = [
    { key: "superadmin", title: "Superadmin" },
    { key: "admin", title: "Admin" },
    { key: "source_operator", title: "Fontes" },
    { key: "finance", title: "Financeiro" },
    { key: "support", title: "Suporte" },
    { key: "user", title: "Cliente" },
  ] as const;
  type Role = typeof columns[number]["key"];
  const rows: { name: string; description: string; allowed: readonly Role[]; note?: string }[] = [
    { name: "Consultar painel e fontes", description: "Acompanhar indicadores, consultar fontes de licitações e executar sincronizações.", allowed: ["superadmin", "admin", "source_operator"], note: "Inclui sincronizar, configurar e recuperar PNCP." },
    { name: "Financeiro e estornos", description: "Consultar cobranças, acompanhar pagamentos, realizar estornos e conciliações.", allowed: ["superadmin", "admin", "finance"] },
    { name: "Fila e respostas de suporte", description: "Consultar chamados, responder clientes, registrar notas e atualizar atendimentos.", allowed: ["superadmin", "admin", "support"], note: "Equipe de suporte pode consultar, responder, registrar notas e atualizar chamados; não recebe acesso a clientes, preços ou permissões." },
    { name: "Clientes, papéis e sessões", description: "Consultar e administrar contas, permissões de acesso e sessões.", allowed: ["superadmin"], note: "Alterar o perfil de acesso encerra as sessões anteriores. Não é possível promover uma conta a Superadmin pelo painel." },
    { name: "Preços e configurações globais", description: "Alterar valores dos planos e administrar configurações gerais.", allowed: ["superadmin"] },
    { name: "OrbeRadar administrativo", description: "Gerenciar as atividades administrativas de descoberta e revisão do OrbeRadar.", allowed: ["superadmin"] },
    { name: "Portal do cliente", description: "Acessar dados da empresa, pesquisar licitações e consultar planos e assinaturas.", allowed: ["user", "superadmin", "admin", "source_operator", "finance", "support"], note: "Os recursos dependem da autenticação, assinatura e verificações específicas de cada endpoint; perfis administrativos possuem regras específicas de acesso." },
  ];
  return <section className="rounded-xl border bg-white p-5">
    <h2 className="font-semibold text-[#102B4E]">Matriz de permissões efetivas</h2>
    <p className="mt-1 text-sm text-slate-600">Veja o que cada perfil pode fazer no sistema. A exibição de uma opção no menu não substitui as verificações de segurança.</p>
    <div className="mt-5 overflow-x-auto">
      <table className="w-full min-w-[760px] border-collapse text-left text-sm">
        <thead><tr className="border-b bg-slate-50"><th scope="col" className="px-3 py-3">Operação</th>{columns.map(col => <th key={col.key} scope="col" className="px-2 py-3 text-center text-xs font-bold">{col.title}</th>)}</tr></thead>
        <tbody>{rows.map(row => <tr key={row.name} className="border-b align-top"><th scope="row" className="px-3 py-3 font-semibold text-[#102B4E]">{row.name}<p className="mt-1 text-xs font-normal text-slate-500">{row.description}</p>{row.note && <p className="mt-1 text-xs font-normal text-slate-600">{row.note}</p>}</th>{columns.map(col => <td key={col.key} className="px-2 py-3 text-center"><span className={row.allowed.includes(col.key) ? "font-bold text-emerald-700" : "font-semibold text-slate-400"} aria-label={row.allowed.includes(col.key) ? "Permitido" : "Não autorizado"}>{row.allowed.includes(col.key) ? "✓" : "—"}</span></td>)}</tr>)}</tbody>
      </table>
    </div>
    <p className="mt-3 text-xs text-slate-600">✓ Perfil autorizado para a operação; — sem autorização. Cada operação ainda exige sessão válida, e-mail confirmado e conta não suspensa. Esta tabela é informativa e deve ser atualizada sempre que as permissões mudarem.</p>
    <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900"><strong>Atenção:</strong> o perfil <strong>Suporte</strong> pode operar chamados, mas não pode alterar papéis, contas, preços ou configurações globais. A elevação a superadmin exige procedimento separado.</div>
  </section>;
}

function PlanPricingEditor() {
  const listing = trpc.admin.planPricing.list.useQuery();
  const utils = trpc.useUtils();
  const update = trpc.admin.planPricing.update.useMutation({
    onSuccess: async () => {
      await listing.refetch();
      await utils.billing.plans.invalidate();
      toast.success("Preços atualizados no catálogo.");
    },
    onError: error => toast.error(adminErrorMessage(error)),
  });
  const [drafts, setDrafts] = useState<Record<string, { monthly: string; annual: string }>>({});
  const reais = (cents: number) => (cents / 100).toFixed(2).replace(".", ",");
  const cents = (value: string) => {
    const parsed = Number(value.replace(",", "."));
    return Number.isFinite(parsed) && parsed >= 0 ? Math.round(parsed * 100) : NaN;
  };
  return <div className="rounded-xl border bg-white p-5">
    <h3 className="font-semibold">Preços dos planos</h3>
    <p className="mt-1 text-sm text-slate-600">Somente o Superadmin pode alterar valores. Os novos preços são usados no catálogo e nas novas contratações; assinaturas já cobradas exigem análise das regras do provedor.</p>
    <div className="mt-4 grid gap-4 md:grid-cols-2">
      {listing.data?.map(plan => {
        const draft = drafts[plan.id] ?? { monthly: reais(plan.monthlyPriceCents), annual: reais(plan.annualPriceCents) };
        const monthly = cents(draft.monthly), annual = cents(draft.annual);
        return <div key={plan.id} className="rounded-lg border p-4">
          <div className="mb-3 font-semibold">{plan.name}</div>
          <label className="block text-sm">Mensal (R$)<input type="text" inputMode="decimal" aria-label={`Preço mensal de ${plan.name}`} className="mt-1 w-full rounded-lg border p-2" value={draft.monthly} onChange={e => setDrafts(old => ({...old,[plan.id]:{...draft,monthly:e.target.value}}))}/></label>
          <label className="mt-3 block text-sm">Anual (R$)<input type="text" inputMode="decimal" aria-label={`Preço anual de ${plan.name}`} className="mt-1 w-full rounded-lg border p-2" value={draft.annual} onChange={e => setDrafts(old => ({...old,[plan.id]:{...draft,annual:e.target.value}}))}/></label>
          <button className="mt-4 rounded-lg bg-[#102B4E] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50" disabled={update.isPending || !Number.isFinite(monthly) || !Number.isFinite(annual)} onClick={() => { if (confirm(`Confirmar novos valores do plano ${plan.name}?`)) update.mutate({id:plan.id,monthlyPriceCents:monthly,annualPriceCents:annual}); }}>Salvar preços</button>
        </div>;
      })}
    </div>
    {listing.isLoading && <p className="mt-3 text-sm">Carregando planos…</p>}
    {listing.error && <p className="mt-3 text-sm text-red-700">{adminErrorMessage(listing.error)}</p>}
  </div>;
}

function SettingsPage() {
  const settings = trpc.admin.settings.get.useQuery();
  const save = trpc.admin.settings.save.useMutation({ onSuccess: () => { settings.refetch(); toast.success("Configuração salva."); }, onError: e => toast.error(adminErrorMessage(e)) });
  const announce = trpc.admin.settings.announce.useMutation({ onSuccess: r => { toast.success(`Comunicado enviado para ${r.sent} clientes.`); setTitle(""); setMessage(""); }, onError: e => toast.error(adminErrorMessage(e)) });
  const [tab, setTab] = useState<"branding" | "experience" | "notifications" | "plans" | "security" | "audit">("branding");
  const [brandName, setBrandName] = useState("OrbeEdital");
  const [tagline, setTagline] = useState("Oportunidades públicas em um só lugar");
  const [welcome, setWelcome] = useState("Bem-vindo ao OrbeEdital");
  const [showWelcome, setShowWelcome] = useState(true);
  const [recommendationsEnabled, setRecommendationsEnabled] = useState(true);
  const [recommendationLimit, setRecommendationLimit] = useState(6);
  const [title, setTitle] = useState(""); const [message, setMessage] = useState(""); const [audience, setAudience] = useState<"all" | "active">("all");
  useEffect(() => { const data = settings.data ?? {}; const b = data.branding ?? {}; const e = data.experience ?? {}; setBrandName(typeof b.name === "string" ? b.name : "OrbeEdital"); setTagline(typeof b.tagline === "string" ? b.tagline : "Oportunidades públicas em um só lugar"); setWelcome(typeof e.welcome === "string" ? e.welcome : "Bem-vindo ao OrbeEdital"); setShowWelcome(e.showWelcome !== false); const r = data.recommendations ?? {}; setRecommendationsEnabled(r.enabled !== false); setRecommendationLimit(typeof r.maxItems === "number" ? r.maxItems : 6); }, [settings.data]);
  const tabs = [{id:"branding",label:"Identidade visual"},{id:"experience",label:"Experiência"},{id:"notifications",label:"Notificações"},{id:"plans",label:"Planos e recursos"},{id:"security",label:"Segurança"},{id:"audit",label:"Auditoria"}] as const;
  return <section className="space-y-5">
    <div className="rounded-xl border bg-white p-5"><h2 className="font-semibold text-[#102B4E]">Central de configurações</h2><p className="mt-1 text-sm text-slate-500">Configurações persistidas, validadas no servidor e registradas na auditoria.</p><div className="mt-4 flex flex-wrap gap-2">{tabs.map(t=><button key={t.id} onClick={()=>setTab(t.id)} className={`rounded-lg px-3 py-2 text-sm font-medium ${tab===t.id?"bg-[#102B4E] text-white":"border bg-white text-slate-600 hover:bg-slate-50"}`}>{t.label}</button>)}</div></div>
    {tab === "branding" && <div className="rounded-xl border bg-white p-5"><h3 className="font-semibold">Identidade visual</h3><p className="mt-1 text-sm text-slate-500">Dados institucionais persistidos para uso pelos componentes que consumirem as configurações globais.</p><div className="mt-4 grid gap-4 sm:grid-cols-2"><label className="text-sm font-medium">Nome público<input value={brandName} onChange={e=>setBrandName(e.target.value)} maxLength={60} className="mt-1 w-full rounded-lg border px-3 py-2"/></label><label className="text-sm font-medium">Slogan<input value={tagline} onChange={e=>setTagline(e.target.value)} maxLength={120} className="mt-1 w-full rounded-lg border px-3 py-2"/></label></div><button disabled={save.isPending || !brandName.trim()} onClick={()=>save.mutate({key:"branding",value:{name:brandName.trim(),tagline:tagline.trim()}})} className="mt-4 rounded-lg bg-[#102B4E] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{save.isPending?"Salvando…":"Salvar identidade"}</button></div>}
    {tab === "experience" && <div className="rounded-xl border bg-white p-5"><h3 className="font-semibold">Experiência do cliente</h3><label className="mt-4 block text-sm font-medium">Mensagem de boas-vindas<input value={welcome} onChange={e=>setWelcome(e.target.value)} maxLength={140} className="mt-1 w-full rounded-lg border px-3 py-2"/></label><label className="mt-3 flex items-center gap-2 text-sm"><input type="checkbox" checked={showWelcome} onChange={e=>setShowWelcome(e.target.checked)}/> Exibir saudação no portal</label><button disabled={save.isPending} onClick={()=>save.mutate({key:"experience",value:{welcome:welcome.trim(),showWelcome}})} className="mt-4 rounded-lg bg-[#102B4E] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">Salvar experiência</button></div>}
    {tab === "notifications" && <div className="rounded-xl border bg-white p-5"><h3 className="font-semibold">Comunicado aos clientes</h3><p className="mt-1 text-sm text-slate-500">O comunicado será entregue na central de notificações do portal.</p><label className="mt-4 block text-sm font-medium">Título<input value={title} onChange={e=>setTitle(e.target.value)} maxLength={120} className="mt-1 w-full rounded-lg border px-3 py-2"/></label><label className="mt-3 block text-sm font-medium">Mensagem<textarea value={message} onChange={e=>setMessage(e.target.value)} maxLength={1000} rows={4} className="mt-1 w-full rounded-lg border px-3 py-2"/></label><label className="mt-3 block text-sm font-medium">Destinatários<select value={audience} onChange={e=>setAudience(e.target.value as "all"|"active")} className="mt-1 w-full rounded-lg border px-3 py-2"><option value="all">Todos os clientes</option><option value="active">Clientes com assinatura ativa</option></select></label><button disabled={announce.isPending || title.trim().length<3 || message.trim().length<5} onClick={()=>{if(confirm("Enviar este comunicado aos destinatários selecionados?"))announce.mutate({title,message,audience});}} className="mt-4 rounded-lg bg-[#102B4E] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{announce.isPending?"Enviando…":"Enviar comunicado"}</button></div>}
    {tab === "plans" && <><div className="rounded-xl border bg-white p-5"><h3 className="font-semibold text-[#102B4E]">Recomendações por perfil da empresa</h3><p className="mt-1 text-sm text-slate-500">Controle global da seleção de oportunidades na Visão geral. Mudanças são registradas na auditoria.</p><label className="mt-4 flex items-center gap-2 text-sm"><input type="checkbox" checked={recommendationsEnabled} onChange={e => setRecommendationsEnabled(e.target.checked)}/> Habilitar recomendações personalizadas</label><label className="mt-3 block text-sm">Quantidade máxima de sugestões por cliente<input type="number" min={1} max={12} value={recommendationLimit} onChange={e => setRecommendationLimit(Number(e.target.value))} className="mt-1 block w-32 rounded-lg border px-3 py-2"/></label><button disabled={save.isPending || recommendationLimit < 1 || recommendationLimit > 12} onClick={() => save.mutate({key:"recommendations",value:{enabled:recommendationsEnabled,maxItems:recommendationLimit}})} className="mt-4 rounded-lg bg-[#102B4E] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">Salvar recomendações</button></div><PlanPricingEditor /><Link href="/app/admin/finance" className="mt-3 inline-flex rounded-lg bg-[#102B4E] px-4 py-2 text-sm font-semibold text-white">Abrir gestão financeira</Link></>}
    {tab === "security" && <div className="rounded-xl border bg-white p-5"><h3 className="font-semibold">Segurança</h3><p className="mt-1 text-sm text-slate-600">Suspensão de contas, encerramento de sessões e controle de papéis já estão disponíveis em Clientes e usuários. Políticas globais de duração de sessão e autenticação ainda não são editáveis para evitar alterações sem efeito garantido.</p><Link href="/app/admin/customers" className="mt-3 inline-flex rounded-lg border px-4 py-2 text-sm font-semibold">Abrir gestão de contas</Link></div>}
    {tab === "audit" && <div className="rounded-xl border bg-white p-5"><h3 className="font-semibold">Auditoria</h3><p className="mt-1 text-sm text-slate-600">As alterações de configurações e os comunicados são registrados com responsável, data e resumo.</p><Link href="/app/admin/audit" className="mt-3 inline-flex rounded-lg bg-[#102B4E] px-4 py-2 text-sm font-semibold text-white">Consultar trilha de auditoria</Link></div>}
    {settings.isLoading && <p className="text-sm text-slate-500">Carregando configurações…</p>}
    {settings.isError && <p className="text-sm text-rose-600">Não foi possível carregar as configurações: {adminErrorMessage(settings.error)}</p>}
  </section>;
}

export default function AdminConsole() {
  const auth = useAuth();
  const [path, navigate] = useLocation();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const sectionFromPath = (value: string): Section => {
    const candidate = value.split("/").filter(Boolean).at(-1) as Section | undefined;
    return candidate && nav.some(item => item.id === candidate) ? candidate : "overview";
  };
  const requestedSection = sectionFromPath(path);
  const selectSection = (next: Section) => {
    if (!me?.role || !canOpenSection(me.role, next)) return;
    navigate(next === "overview" ? "/app/admin" : `/app/admin/${next}`);
    setMobileMenuOpen(false);
  };
  const me = auth.user as (typeof auth.user & { role?: string; name?: string; email?: string }) | null;
  const allowed = !!me?.role && ["superadmin", "admin", "source_operator", "support", "finance"].includes(me.role);
  const isAdminHome = path === "/app/admin" || path === "/app/admin/";
  const section = isAdminHome && me?.role ? defaultSectionForRole(me.role) : requestedSection;
  const sectionAllowed = !!me?.role && canOpenSection(me.role, section);

  useEffect(() => {
    if (!auth.loading && !auth.user) navigate("/app/admin/login");
  }, [auth.loading, auth.user, navigate]);
  useEffect(() => {
    if (!auth.loading && me?.emailVerifiedAt && allowed && isAdminHome && section !== "overview") navigate("/app/admin/" + section);
  }, [auth.loading, me?.emailVerifiedAt, allowed, isAdminHome, section, navigate]);
  const greeting = useMemo(() => {
    const hour = Number(new Intl.DateTimeFormat("pt-BR", { hour: "2-digit", hourCycle: "h23", timeZone: "America/Sao_Paulo" }).format(new Date()));
    return hour < 12 ? "Bom dia" : hour < 18 ? "Boa tarde" : "Boa noite";
  }, []);

  if (auth.loading || !auth.user) return <div className="grid min-h-screen place-items-center text-slate-500">Abrindo acesso administrativo…</div>;
  if (!me?.emailVerifiedAt || !allowed) return <AccessDenied />;
  if (!sectionAllowed) {
    const destination = defaultSectionForRole(me.role ?? "");
    return <main className="grid min-h-screen place-items-center bg-slate-50 p-6">
      <section role="alert" className="w-full max-w-lg rounded-2xl border border-amber-200 bg-white p-8 text-center shadow-sm">
        <ShieldCheck className="mx-auto h-11 w-11 text-amber-700" aria-hidden="true" />
        <h1 className="mt-4 text-xl font-bold text-[#102B4E]">Área não autorizada</h1>
        <p className="mt-2 text-sm text-slate-600">Seu perfil não tem permissão para acessar esta seção administrativa. Nenhum conteúdo restrito foi exibido.</p>
        <button type="button" className="mt-5 rounded-lg bg-[#102B4E] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#17416f]" onClick={() => navigate(destination === "overview" ? "/app/admin" : "/app/admin/" + destination)}>Ir para minha área</button>
      </section>
    </main>;
  }

  const logout = async () => { await auth.logout(); navigate("/"); };
  const current = nav.find(item => item.id === section)!;
  const visibleGroups = navGroups.map(group => ({ ...group, items: group.items.filter(item => canOpenSection(me.role!, item.id)) })).filter(group => group.items.length);
  const Icon = current.icon;
  return <div className="min-h-screen bg-[#f4f7fb] text-slate-800 lg:flex">
    {mobileMenuOpen && <button type="button" aria-label="Fechar menu" onClick={() => setMobileMenuOpen(false)} className="fixed inset-0 z-40 bg-slate-950/50 backdrop-blur-[2px] lg:hidden"/>}
    <button type="button" aria-label="Abrir menu de navegação" aria-expanded={mobileMenuOpen} onClick={() => setMobileMenuOpen(true)} className="fixed left-4 top-4 z-30 grid h-12 w-12 place-items-center rounded-full bg-[#102B4E] text-white shadow-lg ring-1 ring-white/20 transition hover:bg-[#17416f] active:scale-95 lg:hidden"><Menu size={21}/></button>
    <aside className={`${mobileMenuOpen ? "fixed inset-y-0 left-0 z-50 flex w-[min(19rem,85vw)] shadow-2xl" : "hidden"} flex-col border-r border-[#0b2542] bg-gradient-to-b from-[#0b2542] via-[#102f50] to-[#164666] text-white lg:sticky lg:top-0 lg:flex lg:h-screen lg:w-[216px] lg:shrink-0 lg:border-r-0 lg:shadow-none`}>
      <div className="flex items-center justify-between gap-2 border-b border-white/10 px-4 py-5"><BrandMark variant="dark"/><div className="flex items-center gap-2"><button type="button" aria-label="Fechar menu" onClick={() => setMobileMenuOpen(false)} className="grid h-9 w-9 place-items-center rounded-full text-white hover:bg-white/10 lg:hidden"><X size={19}/></button></div></div>
      <div className="px-3 py-2.5"><p className="text-[9px] font-bold uppercase tracking-[.16em] text-cyan-200">Administração</p></div>
      <nav aria-label="Administração" className="flex flex-1 flex-col gap-1 overflow-y-auto px-2 pb-3">
        {visibleGroups.map(group => <div key={group.title} className="mb-2 min-w-0 lg:min-w-0">
          <p className="mb-1 px-2.5 text-[9px] font-bold uppercase tracking-[.14em] text-[#55c4e6]">{group.title}</p>
          <div className="space-y-px">{group.items.map(item => { const ItemIcon = item.icon; return <button key={item.id} aria-current={section === item.id ? "page" : undefined} onClick={() => selectSection(item.id)} className={`flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-[12px] font-medium transition ${section === item.id ? "bg-[#087eaa] font-semibold text-white shadow-[0_4px_14px_rgba(0,0,0,0.18)] ring-1 ring-cyan-200/30" : "text-[#d8e8f5] hover:bg-[#1d496b] hover:text-white"}`}><ItemIcon size={15}/><span>{item.label}</span>{section === item.id && <span className="ml-auto h-1.5 w-1.5 rounded-full bg-cyan-600"/>}</button>; })}</div>
        </div>)}
      </nav>
      <div className="border-t border-white/15 p-3 sm:p-4"><div className="rounded-md bg-white/5 p-2"><p className="text-[10px] font-semibold uppercase tracking-wider text-[#55c4e6]">Sessão administrativa</p><p className="mt-1.5 truncate text-xs font-semibold">{me.name}</p><p className="truncate text-[11px] text-[#a9c6dc]">{me.email}</p><span className="mt-1.5 inline-flex items-center gap-1.5 text-[10px] text-emerald-300"><span className="h-1.5 w-1.5 rounded-full bg-emerald-400"/> Acesso verificado</span></div><button onClick={logout} className="mt-2 flex w-full items-center gap-2 rounded-lg px-3 py-1.5 text-xs text-blue-100 hover:bg-white/10 hover:text-white"><LogOut size={16}/> Sair</button><Link href="/app" className="mt-1 flex items-center gap-2 px-3 py-2 text-xs text-blue-200 hover:text-white"><ArrowLeft size={14}/> Voltar ao portal do cliente</Link></div>
    </aside>
    <main className="min-w-0 flex-1">
      <header className="relative z-10 border-b border-slate-200/90 bg-white/95 px-4 pb-4 pt-20 sm:px-7 sm:pt-20 lg:sticky lg:top-0 lg:py-4">
        <div className="mx-auto max-w-[1540px]">
          <div className="flex flex-wrap items-center justify-between gap-3"><p className="text-[11px] font-bold uppercase tracking-[.18em] text-cyan-800">OrbeEdital <span className="mx-1 text-slate-300">/</span> Administração <span className="mx-1 text-slate-300">/</span> {current.label}</p><span className="inline-flex items-center gap-2 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800"><ShieldCheck size={14}/> Sessão verificada</span></div>
          <div className="mt-3 flex flex-wrap items-end justify-between gap-3"><div><p className="text-sm text-slate-500">{greeting}, {me.name?.split(" ")[0] ?? "administrador"}.</p><h1 className="mt-1 text-2xl font-bold tracking-tight text-[#102B4E] sm:text-3xl">{current.label}</h1><p className="mt-1 max-w-3xl text-sm text-slate-500">{sectionDescriptions[section]}</p></div><span className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-600">Área restrita · {roleLabels[me.role] ?? "Operador"}</span></div>
        </div>
      </header>
      <div className="mx-auto max-w-[1540px] space-y-6 p-5 sm:p-8">
        {section === "overview" && <AdminOverview isAdmin={true} role={me.role} onOpenSources={() => selectSection("sources")}/>}
        {section === "customers" && <CustomerDirectory/>}
        {section === "sources" && <SourcesPage isAdmin={true}/>}
        {section === "cobertura" && <CollectionCoveragePage/>}
        {section === "radar" && <RadarPilotPage/>}
        {section === "finance" && <FinancePage isAdmin={true}/>}
        {section === "permissions" && <PermissionsPage/>}
        {section === "audit" && <AdminAuditPage/>}
        {section === "support" && <AdminSupportPage/>}
        {section === "ia" && <AdminOrbeAIPage/>}
        {section === "settings" && <SettingsPage/>}
      </div>
    </main>
  </div>;
}

function RadarPilotPage() {
 const review = trpc.admin.radarReview.useQuery();
 const [verification,setVerification]=useState<string|null>(null);
 const [deadline,setDeadline]=useState("");
 const [evidence,setEvidence]=useState("");
 const verify=trpc.admin.radarVerify.useMutation({onSuccess:()=>{setVerification(null);setDeadline("");setEvidence("");void review.refetch();}});
 const change = trpc.admin.radarReviewStatus.useMutation({onSuccess:()=>{void review.refetch();}});
 const run = trpc.admin.radarPilot.useMutation({onSuccess:()=>{void review.refetch();}});
 const pePilot = trpc.admin.radarTcePePilot.useMutation();
 const sePilot = trpc.admin.radarSergipePilot.useMutation();
 const [peYear,setPeYear]=useState(2026);
 const licitaSystem = trpc.admin.radarLicitaSystem.useMutation({onSuccess:()=>{void review.refetch();}});
 const mgDiscovery = trpc.admin.radarMgDiscovery.useMutation({onSuccess:()=>{void review.refetch();}});
 const [source,setSource]=useState<"amm-mt"|"amm-mg">("amm-mt");
 const [ids,setIds]=useState("");
 const [saveReview,setSaveReview]=useState(false);

 const [candidateSource, setCandidateSource] = useState("all");
 const [candidateStatus, setCandidateStatus] = useState("all");
 const [candidatePage, setCandidatePage] = useState(1);
 const [candidatePageSize, setCandidatePageSize] = useState(10);
 const sourceNames: Record<string, string> = { "amm-mt": "AMM-MT", "amm-mg": "AMM-MG", ...Object.fromEntries(Object.entries(licitaSystemSources).map(([id,source])=>[id,source.label])) };
 const statuses = {
   published_to_catalog: { label: "Publicado", badge: "bg-emerald-100 text-emerald-900" },
   already_in_catalog: { label: "Já estava no catálogo", badge: "bg-slate-100 text-slate-800" },
   published_deadline: { label: "Prazo publicado", badge: "bg-cyan-50 text-cyan-900" },
   expired_deadline: { label: "Prazo publicado vencido", badge: "bg-slate-100 text-slate-700" },
   possible_duplicate: { label: "Possível duplicata", badge: "bg-violet-50 text-violet-900" },
   needs_evidence: { label: "Sem confirmação", badge: "bg-amber-50 text-amber-900" },
   changed_notice: { label: "Alteração ou suspensão", badge: "bg-amber-50 text-amber-900" },
   manual_verified: { label: "Validado manualmente", badge: "bg-emerald-50 text-emerald-800" },
   source_closed: { label: "Não aberto na origem", badge: "bg-slate-100 text-slate-700" },
   rejected: { label: "Descartado", badge: "bg-slate-100 text-slate-700" },
 };
 const time = (value: Date | string | null | undefined) => {
   if (!value) return "Não informado";
   const date = new Date(value);
   return Number.isFinite(date.getTime()) ? new Intl.DateTimeFormat("pt-BR", {
     dateStyle: "short", timeStyle: "short", timeZone: "America/Sao_Paulo",
   }).format(date) : "Não informado";
 };
 const operation = (status: string | null) => {
   if (status === "completed") return { label: "Concluída", badge: "bg-emerald-50 text-emerald-800" };
   if (status === "partial") return { label: "Parcial", badge: "bg-amber-50 text-amber-900" };
   if (status === "failed") return { label: "Falhou", badge: "bg-rose-50 text-rose-800" };
   return { label: status === "running" ? "Em andamento" : "Sem execução registrada", badge: "bg-slate-100 text-slate-700" };
 };
 const overview = review.data?.overview;
 const totals = overview?.totals;
 const sourceOptions = Array.from(new Set([...(overview?.sources ?? []).map(item => item.source), ...(review.data?.candidates ?? []).map(item => item.source)]));
 const candidateRows = (review.data?.candidates ?? []).filter(item => (candidateSource === "all" || item.source === candidateSource) && (candidateStatus === "all" || item.automaticStatus === candidateStatus));
 const visiblePage = Math.min(candidatePage, Math.max(1, Math.ceil(candidateRows.length / candidatePageSize)));
 const visibleRows = candidateRows.slice((visiblePage - 1) * candidatePageSize, visiblePage * candidatePageSize);
 const updateButton = "inline-flex items-center justify-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-sm font-semibold text-[#102B4E] hover:bg-slate-50 disabled:opacity-50";
 const selectStyle = "block w-full min-w-0 rounded-lg border border-slate-200 bg-white p-2.5 text-sm font-normal text-slate-900";
 return <div className="space-y-5">
 <section aria-labelledby="radar-operation" className="rounded-xl border border-slate-200 bg-white p-4 sm:p-6">
   <div className="flex flex-wrap items-start justify-between gap-3">
     <div className="min-w-0">
       <p className="text-xs font-bold uppercase tracking-wider text-cyan-800">Operação de dados</p>
       <h2 id="radar-operation" className="mt-1 text-xl font-bold text-[#102B4E]">Coleta e triagem do OrbeRadar</h2>
       <p className="mt-1 max-w-3xl text-sm text-slate-600">O Radar procura lacunas no PNCP e nos avisos da AMM-MT. Publica no portal do cliente apenas registros oficiais confirmados, com prazo vigente e sem duplicidade.</p>
       {review.data?.overview.pncp && <p className="mt-2 text-xs text-slate-600">
         Última varredura complementar do PNCP em MT: {time(review.data.overview.pncp.checked_at)} · {review.data.overview.pncp.checked} registros conferidos · {review.data.overview.pncp.published} publicados.
       </p>}
     </div>
     <button type="button" className={updateButton} onClick={()=>void review.refetch()} disabled={review.isFetching}><RefreshCw size={15} aria-hidden="true"/>Atualizar painel</button>
   </div>
   {review.isLoading && <p role="status" className="mt-4 text-sm text-slate-600">Carregando resultados do OrbeRadar…</p>}
   {review.error && <p role="alert" className="mt-4 rounded-lg bg-rose-50 p-3 text-sm text-rose-900">{adminErrorMessage(review.error)}</p>}
   {overview && <div className="mt-5 grid gap-3 md:grid-cols-2">
     {overview.sources.map(item => {
       const state = operation(item.lastStatus);
       return <article key={item.source} className="min-w-0 rounded-lg border border-slate-200 p-4">
         <div className="flex flex-wrap items-center justify-between gap-2">
           <h3 className="font-bold text-[#102B4E]">{sourceNames[item.source] ?? item.source}</h3>
           <span className={"rounded-full px-2 py-1 text-xs font-semibold " + state.badge}>{state.label}</span>
         </div>
         <dl className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
           <div><dt className="text-xs text-slate-500">Última extração registrada</dt><dd className="mt-0.5 font-semibold text-slate-800">{time(item.lastRunAt)}</dd></div>
           <div><dt className="text-xs text-slate-500">Vistos pela primeira vez · 7 dias</dt><dd className="mt-0.5 font-semibold text-slate-800">{item.newCandidates7d}</dd></div>
           <div><dt className="text-xs text-slate-500">Candidatos na última extração</dt><dd className="mt-0.5 font-semibold text-slate-800">{item.lastRunAt ? item.lastCandidateCount : "—"}</dd></div>
           <div><dt className="text-xs text-slate-500">Falhas na última extração</dt><dd className="mt-0.5 font-semibold text-slate-800">{item.completionErrors ?? "—"}</dd></div>
         </dl>
       </article>;
     })}
   </div>}
   <div className="mt-4 flex flex-wrap items-center gap-2">
     <button type="button" className={updateButton} onClick={()=>licitaSystem.mutate()} disabled={licitaSystem.isPending}>
       {licitaSystem.isPending ? "Lendo catálogos…" : "Coletar LicitaSystem agora"}
     </button>
     <p className="text-xs text-slate-600">Formoso, Cabeceira Grande e CONVALES: publicação automática após confirmar prazo aberto no PNCP e ausência no catálogo.</p>
   </div>
   {licitaSystem.error && <p role="alert" className="mt-2 text-sm text-rose-800">{adminErrorMessage(licitaSystem.error)}</p>}
   {licitaSystem.data && <p role="status" className="mt-2 text-sm text-slate-700">
     {licitaSystem.data.status==="collected" ? licitaSystem.data.runs.map(r=>`${sourceNames[r.source]}: ${r.count} candidato(s), ${r.published} publicado(s)${r.errors ? `, ${r.errors} alerta(s)` : ""}`).join(" · ")
       : licitaSystem.data.status==="busy" ? "Já existe uma coleta em andamento." : "Uma coleta foi registrada há pouco; resultados atualizados."}
   </p>}
   <p className="mt-4 text-xs text-slate-600">SECC Sergipe e TCE-PE nesta aba são diagnósticos, não fontes da fila. Horários no fuso de Brasília.</p>
 </section>
 <section aria-labelledby="radar-candidates" className="rounded-xl border border-slate-200 bg-white p-4 sm:p-6">
   <h2 id="radar-candidates" className="text-xl font-bold text-[#102B4E]">Candidatos classificados</h2>
   <p className="mt-1 text-sm text-slate-600"><strong>Publicado</strong> significa que o Radar incluiu o aviso em Oportunidades. <strong>Prazo publicado</strong> indica só a data encontrada no aviso oficial.</p>
   {totals && <div className="mt-4 grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-6">
     {[
       ["Candidatos", totals.candidates],
       ["Publicados pelo Radar", totals.publishedToCatalog ?? 0],
       ["Prazo publicado", totals.publishedDeadline],
       ["Prazos vencidos", totals.expiredDeadline],
       ["Possíveis duplicatas", totals.possibleDuplicate],
       ["Sem confirmação", totals.needsEvidence],
       ["Alteração ou suspensão", totals.changedNotice],
     ].map(([label, value]) => <div key={label} className="rounded-lg border border-slate-200 bg-slate-50 p-3">
       <p className="text-xs font-medium text-slate-600">{label}</p>
       <p className="mt-1 text-lg font-bold text-[#102B4E]">{value}</p>
     </div>)}
   </div>}
   {review.data && <>
     <div className="mt-5 grid gap-3 sm:grid-cols-2">
       <label className="block space-y-1 text-xs font-semibold text-slate-700">Fonte
         <select className={selectStyle} value={candidateSource} onChange={e=>{setCandidateSource(e.target.value);setCandidatePage(1);}}>
           <option value="all">Todas as fontes</option>{sourceOptions.map(source=><option key={source} value={source}>{sourceNames[source] ?? source}</option>)}
         </select>
       </label>
       <label className="block space-y-1 text-xs font-semibold text-slate-700">Classificação
         <select className={selectStyle} value={candidateStatus} onChange={e=>{setCandidateStatus(e.target.value);setCandidatePage(1);}}>
           <option value="all">Todas as classificações</option>{Object.entries(statuses).map(([value, status])=><option key={value} value={value}>{status.label}</option>)}
         </select>
       </label>
     </div>
     <p className="mt-3 text-xs text-slate-500" role="status">{candidateRows.length} na lista filtrada · até os 300 candidatos vistos mais recentemente</p>
     {change.error && <p role="alert" className="mt-2 text-sm text-rose-800">{adminErrorMessage(change.error)}</p>}
     <div className="mt-3 space-y-3">
       {candidateRows.length === 0 && <p className="rounded-lg border border-dashed border-slate-200 p-5 text-sm text-slate-600">{review.data.candidates.length ? "Nenhum candidato corresponde a estes filtros." : "Nenhum candidato registrado nas extrações."}</p>}
       {visibleRows.map(c => {
         const status = statuses[c.automaticStatus] ?? statuses.needs_evidence;
         return <article key={c.id} className="min-w-0 rounded-lg border border-slate-200 p-4">
           <div className="flex flex-wrap items-center justify-between gap-2">
             <p className="text-xs font-semibold text-slate-600">{sourceNames[c.source] ?? c.source} · Aviso {c.publication_id}</p>
             <span className={"rounded-full px-2 py-1 text-xs font-semibold " + status.badge}>{status.label}</span>
           </div>
           <h3 className="mt-2 break-words font-semibold text-[#102B4E]">{c.payload?.object ?? c.payload?.title ?? c.publication_id}</h3>
           <p className="mt-2 text-sm text-slate-700">
             {c.automaticReason}
             {c.catalogOpportunityId && <a className="ml-2 font-semibold text-emerald-800 underline" href={`/app/opportunities/${c.catalogOpportunityId}`}>Ver oportunidade</a>}
           </p>
           {c.payload?.sourceStatus && <p className="mt-1 text-xs text-slate-600">
             Situação no catálogo de origem: {c.payload.sourceStatus}{c.payload.sessionEvidence ? ` · Sessão: ${c.payload.sessionEvidence}` : ""}
           </p>}
           {c.payload?.documentUrl && <p className="mt-1 text-xs"><a href={c.payload.documentUrl} target="_blank" rel="noopener noreferrer" className="font-semibold text-cyan-800 underline">Abrir edital (PDF)</a></p>}
           {c.officialStatus && <div className="mt-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-800">
             <strong>{c.officialStatus === "open" ? "Recebimento aberto na consulta oficial" : "Recebimento não estava aberto na consulta oficial"}</strong>
             {c.officialCheckedAt && <span> · {time(c.officialCheckedAt)}</span>}
             {c.officialUrl && <a href={c.officialUrl} target="_blank" rel="noopener noreferrer" className="ml-2 font-semibold text-cyan-800 underline">Ver fonte conferida</a>}
           </div>}
           {c.publishedDeadline && <p className="mt-1 text-sm text-slate-800"><strong>Prazo no aviso:</strong> {time(c.publishedDeadline)}</p>}
           <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
             <a href={c.source_url} target="_blank" rel="noopener noreferrer" className="font-semibold text-cyan-800 underline">Abrir publicação oficial<span className="sr-only"> do aviso {c.publication_id}</span></a>
             <span className="text-slate-500">Última triagem: {time(c.checkedAt)}</span>
           </div>
           {!c.catalogOpportunityId && c.review_status !== "verified" && <details className="mt-3 border-t border-slate-100 pt-3">
             <summary className="cursor-pointer text-xs font-semibold text-slate-600">Revisão manual (opcional)</summary>
             <div className="mt-3 space-y-2">
               {c.review_status==="pending" && verification!==c.id && <button type="button" className={updateButton} onClick={()=>{setVerification(c.id);setDeadline("");setEvidence("");verify.reset();}}>Validar por exceção</button>}
               {verification===c.id && <>
                 <label className="block text-xs font-semibold text-slate-700">Prazo confirmado (Brasília)<input className={selectStyle} type="datetime-local" value={deadline} onChange={e=>setDeadline(e.target.value)}/></label>
                 <label className="block text-xs font-semibold text-slate-700">Evidência oficial<textarea className={selectStyle} placeholder="Prazo, situação e conferência de duplicidade" value={evidence} onChange={e=>setEvidence(e.target.value)} maxLength={2000}/></label>
                 <div className="flex flex-wrap gap-2">
                   <button type="button" className={updateButton} disabled={verify.isPending||!deadline||evidence.trim().length<15} onClick={()=>{
                     const date = new Date(deadline + ":00-03:00");
                     if (Number.isFinite(date.getTime())) verify.mutate({id:c.id,deadline:date.toISOString(),evidence});
                   }}>Confirmar validação sem publicar</button>
                   <button type="button" className={updateButton} onClick={()=>setVerification(null)}>Cancelar</button>
                 </div>
                 {verify.error && <p role="alert" className="text-sm text-rose-800">{adminErrorMessage(verify.error)}</p>}
               </>}
               <button type="button" className={updateButton} disabled={change.isPending} onClick={()=>change.mutate({id:c.id,status:c.review_status==="rejected"?"pending":"rejected"})}>{c.review_status==="rejected"?"Recolocar na revisão":"Descartar"}</button>
             </div>
           </details>}
         </article>;
       })}
     </div>
     <AdminPagination total={candidateRows.length} page={visiblePage} pageSize={candidatePageSize} onPageChange={setCandidatePage} onPageSizeChange={size=>{setCandidatePageSize(size);setCandidatePage(1);}}/>
   </>}
 </section>
 <details className="rounded-xl border border-slate-200 bg-white p-4 sm:p-6">
   <summary className="cursor-pointer font-bold text-[#102B4E]">Histórico de extrações</summary>
   <div className="mt-4 space-y-2">
     {(review.data?.runs ?? []).map(r=>{
       const state=operation(r.status);
       const failures = Array.isArray(r.failures) ? r.failures.filter((item): item is string => typeof item === "string") : [];
       return <article key={r.id} className="rounded-lg bg-slate-50 p-3 text-sm">
         <p className="flex flex-wrap items-center gap-2"><strong>{sourceNames[r.source] ?? r.source}</strong><span>{time(r.started_at)}</span><span className={"rounded-full px-2 py-1 text-xs font-semibold " + state.badge}>{state.label}</span><span>{r.candidate_count} candidatos</span></p>
         {failures.length>0 && <ul className="mt-2 list-inside list-disc text-xs text-rose-800">{failures.map((reason,index)=><li key={index}>{reason}</li>)}</ul>}
       </article>;
     })}
     {review.data?.runs.length===0 && <p className="text-sm text-slate-600">Nenhuma extração registrada.</p>}
   </div>
 </details>
 <details className="rounded-xl border border-slate-200 bg-white p-4 sm:p-6">
 <summary className="cursor-pointer font-bold text-[#102B4E]">Diagnósticos e testes manuais</summary>
 <div className="mt-4 space-y-4">
 <div className="space-y-3 rounded-xl border border-emerald-200 p-4">
  <h3 className="font-semibold">Sergipe · Portal de Transparência (teste experimental)</h3>
  <p className="text-sm text-slate-600">Consulta diagnóstica à API pública de licitações de Sergipe. Somente superadministrador; não importa, salva nem publica dados para clientes.</p>
  <button type="button" disabled={sePilot.isPending} onClick={()=>sePilot.mutate()} className="rounded bg-slate-900 px-4 py-2 text-white disabled:opacity-50">{sePilot.isPending?"Consultando Sergipe…":"Testar extração Sergipe"}</button>
  {sePilot.error && <p role="alert" className="text-sm text-red-700">Falha na API: {sePilot.error.message}</p>}
  {sePilot.data && <div className="space-y-2 text-sm">
    <p>Diagnóstico: {sePilot.data.status} · HTTP {sePilot.data.httpStatus} · {sePilot.data.elapsedMs} ms · {sePilot.data.bytesRead} bytes recebidos.</p>
    <p>Registros encontrados: {sePilot.data.totalExtracted??"não determinado"}. Exibidos: {sePilot.data.displayed}.</p>
    {sePilot.data.warning && <p className="text-amber-800">{sePilot.data.warning}</p>}
    <div className="max-h-80 overflow-auto"><table className="w-full text-left"><thead><tr><th>Identificador</th><th>Órgão</th><th>Objeto</th><th>Situação</th></tr></thead><tbody>
      {sePilot.data.notices.map((item,index)=><tr key={index} className="border-t"><td>{item.key}</td><td>{item.agency??"—"}</td><td>{item.object??"—"}</td><td>{item.situation??"—"}</td></tr>)}
    </tbody></table></div>
  </div>}
 </div>
 <div className="space-y-3 rounded-xl border border-slate-200 p-4">
  <h3 className="font-semibold">TCE-PE · Consulta experimental (somente administrador)</h3>
  <p className="text-sm text-slate-600">Consulta a API do Tribunal de Contas de Pernambuco. Não importa nem publica oportunidades para clientes.</p>
  <div className="flex flex-wrap items-center gap-2">
   <label htmlFor="pe-year">Ano</label>
   <input id="pe-year" type="number" min="2011" max="2030" value={peYear} onChange={e=>setPeYear(Number(e.target.value))} className="w-24 rounded border p-2"/>
   <button type="button" disabled={pePilot.isPending} onClick={()=>pePilot.mutate({year:peYear})} className="rounded bg-slate-900 px-4 py-2 text-white disabled:opacity-50">{pePilot.isPending?"Consultando…":"Testar extração TCE-PE"}</button>
  </div>
  {pePilot.error && <p role="alert" className="text-sm text-red-700">Falha na API: {pePilot.error.message}</p>}
  {pePilot.data && <div className="space-y-2 text-sm">
   <p>Registros extraídos: {pePilot.data.totalExtracted}. Registros exibidos: {pePilot.data.displayed}. Cobertura possivelmente incompleta: {pePilot.data.truncated?"Sim":"Não identificada"}.</p>
   <div className="max-h-80 overflow-auto"><table className="w-full text-left"><thead><tr><th>Identificador</th><th>Órgão</th><th>Objeto</th><th>Situação</th></tr></thead><tbody>
   {pePilot.data.notices.map(item=><tr key={item.key} className="border-t"><td>{item.key}</td><td>{item.agency??"—"}</td><td>{item.object??"—"}</td><td>{item.situation??"—"}</td></tr>)}
   </tbody></table></div>
  </div>}
 </div>
 <div className="space-y-2 rounded-xl border border-cyan-200 bg-cyan-50 p-4">
  <h3 className="font-bold text-cyan-950">AMM-MG · Descoberta automática</h3>
  <p className="text-sm text-slate-700">Pesquisa real de pregões, licitações e dispensas dos últimos sete dias, sem códigos. Resultados apenas na revisão privada; nenhuma oportunidade é publicada aos clientes.</p>
  <button type="button" className="rounded-lg bg-cyan-800 px-4 py-2 font-semibold text-white disabled:opacity-50" disabled={mgDiscovery.isPending||run.isPending} onClick={()=>mgDiscovery.mutate()}>{mgDiscovery.isPending?"Testando coleta AMM-MG…":"Testar coleta automática AMM-MG"}</button>
  {mgDiscovery.error && <p role="alert" className="text-sm text-red-700">Falha na coleta: {adminErrorMessage(mgDiscovery.error)}</p>}
  {mgDiscovery.data && <p role="status" className="text-sm text-cyan-950">{mgDiscovery.data.status==="busy"?"Outra coleta AMM-MG está em andamento.":"Coleta registrada na revisão privada. Confira candidatos e falhas no histórico abaixo."}</p>}
 </div>
 <select className="rounded border p-2" value={source} onChange={e=>{setSource(e.target.value as "amm-mt"|"amm-mg");run.reset();}} disabled={run.isPending}><option value="amm-mt">AMM-MT — descoberta</option><option value="amm-mg">AMM-MG — matérias por identificador</option></select>
 {source==="amm-mg" && <input className="block w-full rounded border p-2" value={ids} onChange={e=>setIds(e.target.value)} placeholder="Até 5 códigos de matéria separados por vírgula"/>}
 <p className="text-sm text-slate-600">{source==="amm-mt"?"Últimos sete dias. Até 12 publicações.":"Consulta de até cinco matérias por código, sem descoberta automática."} Nenhuma oportunidade será publicada na base dos clientes.</p>
 <label className="flex gap-2 items-center"><input type="checkbox" checked={saveReview} disabled={run.isPending} onChange={e=>setSaveReview(e.target.checked)}/> Salvar extração na área privada de revisão</label>
 <button className="rounded-lg bg-cyan-700 px-4 py-2 text-white disabled:opacity-50" disabled={run.isPending} onClick={()=>run.mutate({source,saveReview,ids:source==="amm-mg"?ids.split(/[,\s]+/).filter(Boolean):undefined})}>{run.isPending?"Consultando…":"Extrair avisos — teste"}</button>
 {run.error && <p role="alert" className="text-red-700">{adminErrorMessage(run.error)}</p>}
 {run.data && <div className="space-y-3"><p>{run.data.saved && <span>Extração armazenada para revisão · </span>}{run.data.notices.length} candidatos encontrados · {run.data.failures.length} falhas</p>
 <p className="text-sm text-slate-500">Todos aguardam revisão. Comparação preliminar com a base estadual correspondente; ausência de coincidência não garante registro inédito.</p>
 {run.data.notices.map(n=><article key={n.publicationId} className="rounded-lg border p-4"><h3 className="font-semibold">{n.object ?? n.title}</h3><p>{n.modality ?? "Licitação"}: {n.procurementNumber ?? "Não identificado"} · Processo: {n.processNumber ?? "Não identificado"}</p><p>{n.deadlineEvidence ?? "Prazo de propostas não identificado"}</p><p className="text-sm text-slate-600">Sessão: {n.sessionEvidence ?? "Não identificada"}</p><p className="text-amber-700 text-sm">Vigência não confirmada — não publicar sem validação.</p>{n.reviewReasons.map(reason=><p key={reason} className="text-sm text-slate-500">{reason}</p>)}<p className="font-semibold">{n.matches.length ? "Possível duplicidade" : "Sem coincidência encontrada"}</p>{n.matches.map(m=><p key={m.id} className="text-sm text-slate-600">{m.reason} — {m.title}</p>)}<a className="text-cyan-700 underline" href={n.url} target="_blank" rel="noreferrer">Publicação oficial</a></article>)}
 {run.data.failures.map((f,i)=><p key={i} className="text-red-700">{f}</p>)}</div>}
 </div>
 </details>
 </div>;
}
