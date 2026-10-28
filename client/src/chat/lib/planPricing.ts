/** Normalize period from data (e.g. "/month") for readable UI next to price. */
export function formatPlanPeriod(period: string): string {
  if (period === "/month") return "per month";
  return period;
}
