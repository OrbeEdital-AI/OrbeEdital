import { describe, expect, it, vi } from "vitest";
import type { TrpcContext } from "./_core/context";

const { read } = vi.hoisted(() => ({ read: vi.fn(async () => ({ sources: [], cursors: [], runs: [] })) }));
vi.mock("./services/collectionCoverage", () => ({ getCollectionCoverage: read }));
import { appRouter } from "./routers";
const client = (role: string | null, emailVerified = true) => appRouter.createCaller({
  user: role ? { role, emailVerifiedAt: emailVerified ? new Date() : null } : null,
} as TrpcContext);

describe("admin.collectionCoverage", () => {
  it("not exposed to clients, support, finance, or unauthenticated requests", async () => {
    await expect(client(null).admin.collectionCoverage()).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    for (const role of ["user", "support", "finance"]) {
      await expect(client(role).admin.collectionCoverage()).rejects.toMatchObject({ code: "FORBIDDEN" });
    }
    await expect(client("admin", false).admin.collectionCoverage()).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(read).not.toHaveBeenCalled();
  });
  it("allows only the existing administration/operator roles", async () => {
    for (const role of ["superadmin", "admin", "source_operator"]) {
      await expect(client(role).admin.collectionCoverage()).resolves.toEqual({ sources: [], cursors: [], runs: [] });
    }
    expect(read).toHaveBeenCalledTimes(3);
  });
});
