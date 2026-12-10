import { describe, expect, it, vi } from "vitest";
import type { TrpcContext } from "./_core/context";
const { run } = vi.hoisted(() => ({ run: vi.fn(async (..._args: unknown[]): Promise<unknown> => ({ scanned: 400, nextCursor: null, items: [] })) }));
vi.mock("./services/opportunities", async importOriginal => ({
  ...await importOriginal<typeof import("./services/opportunities")>(), searchSavedOpportunityPage: run,
}));
import { appRouter } from "./routers";
const client=appRouter.createCaller({ user: { id: "fixture", role: "superadmin", emailVerifiedAt: new Date() } } as TrpcContext);
describe("Busca salva em lotes", () => {
  it("não confunde timeout do banco com resultado vazio", async () => {
    run.mockRejectedValueOnce(new Error("canceled", { cause: { code: "57014" } }));
    await expect(client.opportunities.searchSaved({ query: "caixas de som portáteis" })).rejects.toMatchObject({ code: "TIMEOUT" });
  });
  it("consulta lotes autenticados e preserva o cursor e o termo", async () => {
    const cursor = { id: "6d7f7aeb-2a70-496e-bcec-31f15a64f162", publishedAt: "2026-12-08T00:00:00.123456Z", snapshot: "2026-12-10T13:00:00Z" };
    const input = { query: "caixas de som portáteis", cursor, smallerBatch: true };
    await expect(client.opportunities.searchSaved(input)).resolves.toMatchObject({ scanned: 400 });
    expect(run).toHaveBeenLastCalledWith(expect.objectContaining(input), "fixture", cursor, true);
    await expect(appRouter.createCaller({ user: null } as TrpcContext).opportunities.searchSaved({ query: "teste" })).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  });
});
