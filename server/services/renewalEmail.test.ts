import { describe, expect, it } from "vitest";
import { renewalEmailContents, renewalReminderEnabled } from "./renewalEmail";

describe("renewal reminder email", () => {
  it("uses the same São Paulo date as the portal, not a fixed date or UTC date", () => {
    const message = renewalEmailContents("profissional", new Date("2026-12-19T01:00:00Z"));
    expect(message.subject).toBe("Seu plano Profissional vence em breve");
    expect(message.html).toContain("<strong>18/12/2026</strong>");
    expect(message.text).toContain("18/12/2026");
    expect(message.text).not.toContain("19/12/2026");
    expect(message.html).toContain("https://orbeedital.vercel.app/app/billing");
    expect(message.subject).not.toContain("[Teste]");
  });

  it("does not promise Professional-only features for Essentials", () => {
    const message = renewalEmailContents("essencial", new Date("2027-01-01T11:00:00Z"));
    expect(message.subject).toContain("Essencial");
    expect(message.text).toContain("Favoritos e pesquisas salvas");
    expect(message.text).not.toContain("Suporte prioritário");
  });

  it("runs only in production during daytime and honors the kill switch", () => {
    const day = new Date("2026-12-16T11:00:00Z");
    expect(renewalReminderEnabled({ VERCEL_ENV: "production" }, day)).toBe(true);
    expect(renewalReminderEnabled({ VERCEL_ENV: "preview" }, day)).toBe(false);
    expect(renewalReminderEnabled({ VERCEL_ENV: "production", ORBE_RENEWAL_EMAIL_ENABLED: "false" }, day)).toBe(false);
    expect(renewalReminderEnabled({ VERCEL_ENV: "production" }, new Date("2026-12-16T23:59:00Z"))).toBe(true);
    expect(renewalReminderEnabled({ VERCEL_ENV: "production" }, new Date("2026-12-17T00:00:00Z"))).toBe(false);
  });
});
