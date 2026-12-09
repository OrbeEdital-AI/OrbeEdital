import { renderToStaticMarkup } from "react-dom/server";
import type { ReactNode } from "react";
import { Router } from "wouter";
import { describe, expect, it } from "vitest";
import { Dashboard } from "./OpportunityPages";

const render = (content: ReactNode) => renderToStaticMarkup(<Router ssrPath="/app">{content}</Router>);

function base() {
  return { onRetry: () => undefined, favoritesLoading: true, recommendationsLoading: true, favoriteChangesLoading: true };
}

describe("dashboard indicator loading", () => {
  it("keeps search and navigation visible while counts are pending, without showing fake zeros", () => {
    const html = render(<Dashboard {...base()} loading />);
    expect(html).toContain('id="dashboard-query"');
    expect(html).toContain("Abrir busca completa");
    expect(html).toContain("Atualizando indicadores");
    expect(html).toContain("Carregando favoritos");
    expect(html).toContain("Carregando recomendações");
    expect(html).not.toContain("0 oportunidades abertas");
    expect(html).not.toContain("Configurar perfil da empresa");
    expect(html).not.toContain("Nenhum favorito com prazo");
  });

  it("keeps the rest of the panel available when indicators fail", () => {
    const html = render(<Dashboard {...base()} loading={false} error="indisponível" />);
    expect(html).toContain("Indicadores indisponíveis");
    expect(html).toContain("Tentar novamente");
    expect(html).toContain('id="dashboard-query"');
    expect(html).not.toContain("0 oportunidades abertas");
  });

  it("shows genuine zero values and retains filtered links after loading", () => {
    const start = "2026-12-09T15:00:00.000Z", end = "2026-12-10T03:00:00.000Z";
    const summary = {
      open: 1, closingToday: 0, closing1to3: 1, closing4to7: 0, new24h: 0, lastSyncAt: null,
      dashboardFilters: {
        today: { deadlineFrom: start, deadlineTo: end },
        days1to3: { deadlineFrom: end, deadlineTo: "2026-12-13T03:00:00.000Z" },
        days4to7: { deadlineFrom: "2026-12-13T03:00:00.000Z", deadlineTo: "2026-12-17T03:00:00.000Z" },
        new24h: { createdFrom: "2026-12-08T15:00:00.000Z" },
        favoriteUrgent: { deadlineFrom: start, deadlineTo: "2026-12-17T03:00:00.000Z" },
      },
    };
    const html = render(<Dashboard {...base()} loading={false} summary={summary} />);
    expect(html).toContain("1 oportunidade aberta");
    expect(html).toContain(">0</p>");
    expect(html).toContain("deadlineFrom=2026-12-09T15%3A00%3A00.000Z");
    expect(html).not.toContain("Atualizando indicadores");
  });
});
