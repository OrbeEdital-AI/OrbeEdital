const timezone = "America/Sao_Paulo";
const dateParts = new Intl.DateTimeFormat("en", { timeZone: timezone, year: "numeric", month: "numeric", day: "numeric" });
const utcLabel = new Intl.DateTimeFormat("pt-BR", { timeZone: "UTC", year: "numeric", month: "2-digit", day: "2-digit" });
const dateLabel = new Intl.DateTimeFormat("pt-BR", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" });
export const reminderPath = "/app/billing";
export const reminderUrl = "https://orbeedital.vercel.app" + reminderPath;

export type ManualRenewal = {
  subscriptionId: string;
  planName: string;
  planCode: "essencial" | "profissional";
  interval: "monthly" | "annual";
  currentPeriodEnd: Date;
  amountCents: number;
};

export function labelForRenewalDate(date: Date) {
  return dateLabel.format(date);
}

function calendarDay(date: Date) {
  const p = Object.fromEntries(dateParts.formatToParts(date).map(x => [x.type, x.value]));
  return Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day)) / 86_400_000;
}

export function eligibleReminder(end: Date | null | undefined, now: Date) {
  return !!end && Number.isFinite(+end) && Number.isFinite(+now) && +end > +now && calendarDay(end) - calendarDay(now) === 3;
}

export function simulateRenewal(plan: ManualRenewal, now: Date) {
  const start = new Date(Math.max(+plan.currentPeriodEnd, +now));
  const local = new Date(calendarDay(start) * 86_400_000);
  const month = local.getUTCMonth() + (plan.interval === "annual" ? 12 : 1);
  const maxDay = new Date(Date.UTC(local.getUTCFullYear(), month + 1, 0)).getUTCDate();
  const end = new Date(Date.UTC(local.getUTCFullYear(), month, Math.min(local.getUTCDate(), maxDay)));
  return { kind: "simulation" as const, amountCents: plan.amountCents, planName: plan.planName, interval: plan.interval,
    currentPeriodEnd: labelForRenewalDate(plan.currentPeriodEnd), projectedPeriodEnd: utcLabel.format(end) };
}
