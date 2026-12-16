import { NOT_ADMIN_ERR_MSG, UNAUTHED_ERR_MSG } from "@shared/const";
import { initTRPC, TRPCError } from "@trpc/server";
import superjson from "superjson";
import type { TrpcContext } from "./context";
import { getSubscriptionAccess } from "../services/planLimits";

const t = initTRPC.context<TrpcContext>().create({ transformer: superjson });
export const router = t.router;
export const publicProcedure = t.procedure;

const requireUser = t.middleware(async ({ ctx, next }) => {
  if (!ctx.user) throw new TRPCError({ code: "UNAUTHORIZED", message: UNAUTHED_ERR_MSG });
  if (ctx.user.suspendedAt) throw new TRPCError({ code: "FORBIDDEN", message: "Sua conta está suspensa. Entre em contato com o suporte do OrbeEdital." });
  return next({ ctx: { ...ctx, user: ctx.user } });
});
const requireVerifiedEmail = t.middleware(async ({ ctx, next }) => {
  if (!ctx.user?.emailVerifiedAt) {
    throw new TRPCError({ code: "FORBIDDEN", message: "Confirme seu e-mail para acessar os recursos do OrbeEdital." });
  }
  return next({ ctx: { ...ctx, user: ctx.user } });
});
export const authenticatedProcedure = t.procedure.use(requireUser);
const requireActiveSubscription = t.middleware(async ({ ctx, next }) => {
  if (["superadmin", "admin", "source_operator", "support", "finance"].includes(ctx.user.role)) {
    return next({ ctx: { ...ctx, user: ctx.user } });
  }
  const { hasSubscription } = await getSubscriptionAccess(ctx.user.id);
  if (!hasSubscription) throw new TRPCError({ code: "FORBIDDEN", message: "Sua assinatura ainda não está ativa. Conclua o pagamento do plano para acessar o portal." });
  return next({ ctx: { ...ctx, user: ctx.user } });
});
export const protectedProcedure = t.procedure.use(requireUser).use(requireVerifiedEmail).use(requireActiveSubscription);

function requireRoles(roles: readonly string[]) {
  return t.middleware(async ({ ctx, next }) => {
    if (!ctx.user) throw new TRPCError({ code: "UNAUTHORIZED", message: UNAUTHED_ERR_MSG });
    if (ctx.user.suspendedAt) throw new TRPCError({ code: "FORBIDDEN", message: "Sua conta está suspensa. Entre em contato com o suporte do OrbeEdital." });
    if (!ctx.user.emailVerifiedAt) {
      throw new TRPCError({ code: "FORBIDDEN", message: "Confirme seu e-mail para acessar os recursos do OrbeEdital." });
    }
    if (!roles.includes(ctx.user.role)) throw new TRPCError({ code: "FORBIDDEN", message: NOT_ADMIN_ERR_MSG });
    return next({ ctx: { ...ctx, user: ctx.user } });
  });
}

export const adminProcedure = t.procedure.use(requireRoles(["superadmin", "admin", "source_operator", "support", "finance"]));
export const sourceOperatorProcedure = t.procedure.use(requireRoles(["superadmin", "admin", "source_operator"]));
export const supportOperatorProcedure = t.procedure.use(requireRoles(["superadmin", "admin", "support"]));
export const financeProcedure = t.procedure.use(requireRoles(["superadmin", "admin", "finance"]));
export const superadminProcedure = t.procedure.use(requireRoles(["superadmin"]));
