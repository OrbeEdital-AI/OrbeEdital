export function cardTermFromApprovedPayment(dateApproved: unknown, interval: string) {
  if (typeof dateApproved !== "string" || !/(?:Z|[+-]\d{2}:\d{2})$/i.test(dateApproved)) return null;
  const start = new Date(dateApproved);
  if (!Number.isFinite(start.getTime())) return null;
  const end = new Date(start);
  const day = end.getUTCDate();
  end.setUTCDate(1);
  end.setUTCMonth(end.getUTCMonth() + (interval === "annual" ? 12 : 1));
  const lastDay = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() + 1, 0)).getUTCDate();
  end.setUTCDate(Math.min(day, lastDay));
  return { start, end };
}
