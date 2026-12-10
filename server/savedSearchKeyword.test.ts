import { describe, expect, it, vi } from "vitest";
import type { TrpcContext } from "./_core/context";

const { persisted } = vi.hoisted(() => ({ persisted: vi.fn(async (..._args: unknown[]) => null) }));
vi.mock("./services/opportunities", async importOriginal => ({
  ...await importOriginal<typeof import("./services/opportunities")>(), saveSearch: persisted,
}));
import { appRouter } from "./routers";
const caller = appRouter.createCaller({
  user: { id: "fixture-account", role: "superadmin", emailVerifiedAt: new Date() },
} as TrpcContext);
describe("Salvar a palavra-chave de forma explícita", () => {
  it("não usa o nome da pesquisa como substituto para um termo ausente ou apagado", async () => {
    for (const criteria of [{}, { query: "    " }, { query: 23 }, { query: "x".repeat(161) }]) {
      await expect(caller.savedSearches.create({ name: "caixas de som portáteis", criteria })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    }
    expect(persisted).not.toHaveBeenCalled();
  });
  it("grava a palavra-chave digitada sem usar o nome como pesquisa e preserva os filtros", async () => {
    const criteria = { query: "  caixas de som portáteis  ", state: "PE", source: "pncp", onlyOpen: true };
    await caller.savedSearches.create({ name: "Equipamentos para escolas", criteria });
    expect(persisted).toHaveBeenCalledWith("fixture-account", "Equipamentos para escolas", {
      ...criteria, query: "caixas de som portáteis",
    });
  });
});
