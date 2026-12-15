import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { simulateRenewal, type ManualRenewal } from "../../shared/renewalPilot";
import { dryRunRenewalReminder, evaluateReminder, getRenewalPreview, isPilotAccount } from "./renewalPilot";

const fixtures = vi.hoisted(() => ({ rows: [] as unknown[][], db: vi.fn() }));
vi.mock("../db", () => ({ getDb: fixtures.db }));
const pilot = { id: "pilot", email: "renewal-fixture@example.test", emailVerifiedAt: new Date() };
const end = new Date("2026-12-15T14:13:14.154Z");
const historicalNow = new Date("2026-12-12T14:15:00Z");
const plan = { subscriptionId: "example", planName: "Profissional", planCode: "profissional",
  currentPeriodEnd: end, interval: "monthly", amountCents: 19990 } satisfies ManualRenewal;

function readOnlyDb() {
  const query = {
    from: vi.fn(() => query), innerJoin: vi.fn(() => query), where: vi.fn(() => query),
    orderBy: vi.fn(() => query), limit: vi.fn(async () => fixtures.rows.shift() ?? []),
  };
  return { select: vi.fn(() => query), insert: vi.fn(), update: vi.fn(), delete: vi.fn() };
}

describe("piloto isolado do plano Profissional pago por Pix", () => {
  let db: ReturnType<typeof readOnlyDb>;
  beforeEach(() => {
    vi.stubEnv("VERCEL_ENV", "preview");
    vi.stubEnv("ORBE_RENEWAL_PILOT", "simulation");
    vi.stubEnv("ORBE_RENEWAL_PILOT_USER_ID", pilot.id);
    vi.stubEnv("ORBE_RENEWAL_PILOT_EMAIL_HASH", createHash("sha256").update(pilot.email).digest("hex"));
    fixtures.rows = [];
    db = readOnlyDb();
    fixtures.db.mockReturnValue(db);
  });

  afterEach(() => vi.unstubAllEnvs());

  const available = { ...plan, provider: "mercadopago", recurringId: null, role: "owner", monthly: 19990, annual: 199900 };
  const pix = { rawStatus: JSON.stringify({ pixQrCode: "fixture-not-payable" }) };

  it("só habilita a conta aprovada, verificada e fora de produção", async () => {
    expect(isPilotAccount(pilot)).toBe(true);
    expect(isPilotAccount({ ...pilot, suspendedAt: end })).toBe(false);
    expect(isPilotAccount({ ...pilot, emailVerifiedAt: null })).toBe(false);
    expect(await getRenewalPreview({ ...pilot, email: "other@example.test" })).toBeNull();
    expect(await getRenewalPreview({ ...pilot, id: "other" })).toBeNull();
    vi.stubEnv("VERCEL_ENV", "production");
    expect(await getRenewalPreview(pilot)).toBeNull();
    expect(await dryRunRenewalReminder(historicalNow, new Set())).toEqual({ status: "disabled" });
    expect(db.select).not.toHaveBeenCalled();
  });

  it("mostra a data do cadastro e simula a renovação sem gravar assinatura", async () => {
    fixtures.rows.push([available], [pix]);
    expect(await getRenewalPreview(pilot, historicalNow)).toMatchObject({
      kind: "simulation", currentPeriodEnd: "15/12/2026", projectedPeriodEnd: "15/01/2027", amountCents: 19990,
    });
    expect(db.insert).not.toHaveBeenCalled();
    expect(db.update).not.toHaveBeenCalled();
  });

  it.each([{ recurringId: "recurring" }, { currentPeriodEnd: null }, { role: "member" }])("não simula plano inelegível %j", async invalid => {
    fixtures.rows.push([{ ...available, ...invalid }], [pix]);
    expect(await getRenewalPreview(pilot, historicalNow)).toBeNull();
  });

  it("não presume Pix quando faltam evidências no pagamento", async () => {
    fixtures.rows.push([available], [{ rawStatus: "legacy" }]);
    expect(await getRenewalPreview(pilot, historicalNow)).toBeNull();
  });

  it("na rodada de três dias usa a data real, o botão correto e não repete em outra rodada", async () => {
    fixtures.rows.push([pilot], [available], [pix], [pilot], [available], [pix]);
    const seen = new Set<string>();
    const first = await dryRunRenewalReminder(historicalNow, seen);
    expect(first).toMatchObject({ status: "simulated", message: { text: expect.stringContaining("15/12/2026") } });
    if (first.status !== "simulated") throw new Error("missing email");
    expect(first.message.html).toContain("<strong>15/12/2026</strong>");
    expect(first.message.html).toContain('href="https://orbeedital.vercel.app/app/billing"');
    expect(await dryRunRenewalReminder(new Date("2026-12-12T20:00:00Z"), seen)).toEqual({ status: "already_simulated" });
    expect(db.insert).not.toHaveBeenCalled();
    expect(db.update).not.toHaveBeenCalled();
  });

  it("não simula lembrete antes/depois da janela de Brasília nem com a vigência vencida", () => {
    expect(evaluateReminder(plan, new Date("2026-12-12T02:59:59Z"), new Set()).status).toBe("not_due");
    expect(evaluateReminder(plan, new Date("2026-12-12T03:00:00Z"), new Set()).status).toBe("simulated");
    expect(evaluateReminder(plan, new Date("2026-12-13T03:00:00Z"), new Set()).status).toBe("not_due");
    expect(evaluateReminder(plan, new Date("2026-12-15T14:14:00Z"), new Set()).status).toBe("not_due");
    expect(evaluateReminder(null, historicalNow, new Set()).status).toBe("not_due");
  });

  it("preserva dias pagos e calcula corretamente fins de mês em Brasília", () => {
    expect(simulateRenewal({ ...plan, currentPeriodEnd: new Date("2027-04-01T01:00:00Z") }, historicalNow).projectedPeriodEnd).toBe("30/04/2027");
    expect(simulateRenewal(plan, new Date("2026-12-16T14:00:00Z")).projectedPeriodEnd).toBe("16/01/2027");
  });
});
