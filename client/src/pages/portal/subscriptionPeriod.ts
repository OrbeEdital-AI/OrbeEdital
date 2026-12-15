const timeZone = "America/Sao_Paulo";
const dateLabel = new Intl.DateTimeFormat("pt-BR", {
  timeZone, day: "2-digit", month: "2-digit", year: "numeric",
});
const calendarParts = new Intl.DateTimeFormat("en", {
  timeZone, day: "numeric", month: "numeric", year: "numeric",
});
const reminderDays = new Set([7, 5, 3, 1, 0]);

function calendarDay(date: Date) {
  const parts = Object.fromEntries(calendarParts.formatToParts(date).map(part => [part.type, part.value]));
  return Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day)) / 86_400_000;
}

export function subscriptionPeriod(end: Date | string | null | undefined, now = new Date()) {
  if (!end) return null;
  const date = new Date(end);
  if (!Number.isFinite(date.getTime())) return null;
  const days = calendarDay(date) - calendarDay(now);
  return { dateLabel: dateLabel.format(date), reminderDays: date.getTime() > now.getTime() && reminderDays.has(days) ? days : null };
}
