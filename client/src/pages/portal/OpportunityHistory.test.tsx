import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { Router } from "wouter";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { OpportunityDetailPage } from "./OpportunityPages";

const state = vi.hoisted(() => ({ detail: vi.fn(), history: vi.fn() }));
vi.mock("@/lib/trpc", () => ({ trpc: {
  useUtils: () => ({}),
  opportunities: {
    detail: { useQuery: state.detail },
    search: { _def: () => ({ path: ["opportunities", "search"] }) },
    officialHistory: { useQuery: state.history },
    analyzeEdital: { useMutation: () => ({}) },
  },
  favorites: { toggle: { _def: () => ({ path: ["favorites", "toggle"] }), useMutation: () => ({ mutate: vi.fn() }) } },
} }));

const id = "bb04e9c2-f10c-4294-8e2b-cb5d84fdc0a7";
const officialUrl = "https://pncp.gov.br/app/editais/46377800000127/2027/35";
const page = () => renderToStaticMarkup(<QueryClientProvider client={new QueryClient()}>
  <Router ssrPath={`/app/opportunities/${id}`}><OpportunityDetailPage /></Router>
</QueryClientProvider>);

beforeEach(() => {
  state.detail.mockReturnValue({ data: {
    id, title: "Cabine acústica", items: [], pncpHistoryUrl: officialUrl,
    history: [{ id: "local", eventType: "source_update", happenedAt: new Date("2026-12-09T16:00:00Z"), summary: "Registro já salvo" }],
  } });
});

describe("official notice history states", () => {
  it("keeps the edital and marked local records visible while loading independently", () => {
    state.history.mockReturnValue({ isFetching: true });
    const html = page();
    expect(html).toContain("Cabine acústica");
    expect(html).toContain("Consultando o histórico oficial no PNCP");
    expect(html).toContain("Registro já salvo");
    expect(html).toContain("não o histórico oficial do PNCP");
  });
  it("offers a retry and the official link when upstream fails", () => {
    state.history.mockReturnValue({ data: { status: "unavailable", events: [] } });
    const html = page();
    expect(html).toContain("Tentar novamente");
    expect(html).toContain(`href="${officialUrl}"`);
    expect(html).toContain("Registro já salvo");
    expect(html).not.toContain("histórico sem eventos");
  });
  it("shows partial official records without mixing them with the Orbe history", () => {
    state.history.mockReturnValue({ data: { status: "partial", events: [{
      id: "official", event: "Retificação - Contratação", name: "Edital", happenedAt: "2026-12-09T13:00:00",
      justification: "Não informada",
    }] } });
    const html = page();
    expect(html).toContain("Histórico oficial parcial");
    expect(html).toContain("Retificação - Contratação");
    expect(html).not.toContain("Registro já salvo");
  });
});
