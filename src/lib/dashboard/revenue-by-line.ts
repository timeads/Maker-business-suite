import type { SupabaseClient } from "@supabase/supabase-js";
import { loadDashboardData, type WidgetData } from "./data";
import type { RevenueSettings } from "./lines";
import { payoutsByMonth } from "./payouts";
import type { ResolvedRange } from "./range";
import { dashboardSchema, type RangePreset } from "./schema";

export type RevenuePayout = {
  id: string;
  source: string;
  line_id: string;
  payout_day: string;
  charges_cents: number;
  refunds_cents: number;
  fees_cents: number;
  total_cents: number;
  payout_key: string;
};

export const localDay = (date: Date, timeZone: string) =>
  new Intl.DateTimeFormat("en-CA", { timeZone, dateStyle: "short" }).format(date);

/**
 * Money → Revenue's settings: the shop's own months, the books' paid invoices
 * as sorted on Money → Invoices (always, whatever the main page's switch), no
 * other income: revenue only.
 */
export const revenueOnly = (saved: RevenueSettings): RevenueSettings => ({
  ...saved,
  closed_months: "shop",
  books: { ...saved.books, invoices: true, other_income: false },
});

export const revenueLayout = (range: RangePreset) =>
  dashboardSchema.parse({
    version: 1,
    name: "Revenue",
    range,
    widgets: [
      {
        id: "lines-over-time",
        type: "revenue_by_line_over_time",
        size: "full",
        grouping: "month",
        title: "Revenue by line, month by month",
      },
    ],
  });

/**
 * Revenue by line for a range, as Money → Revenue shows it: the shop's sales
 * by line, paid invoices as sorted, plus payouts from another shop on their
 * line's months. The one place the page and the assistant read it, so they
 * always agree. Read as the member.
 */
export async function loadRevenueByLine(
  supabase: SupabaseClient,
  tenant: { id: string; timezone: string; currency?: string },
  saved: RevenueSettings,
  configRange: RangePreset,
  range: ResolvedRange,
) {
  const revenue = revenueOnly(saved);
  const layout = revenueLayout(configRange);
  const [data, payoutsRead] = await Promise.all([
    loadDashboardData(supabase, tenant, layout, range, revenue),
    supabase
      .from("money_payouts")
      .select(
        "id, source, line_id, payout_day, charges_cents, refunds_cents, fees_cents, total_cents, payout_key",
      )
      .eq("tenant_id", tenant.id)
      .order("payout_day", { ascending: false })
      .limit(2000),
  ]);
  if (payoutsRead.error) throw new Error(`Could not load payouts: ${payoutsRead.error.message}`);
  const payouts: RevenuePayout[] = ((payoutsRead.data ?? []) as Record<string, unknown>[]).map(
    (p) => ({
      id: String(p.id),
      source: String(p.source ?? ""),
      line_id: String(p.line_id ?? ""),
      payout_day: String(p.payout_day ?? ""),
      charges_cents: Number(p.charges_cents),
      refunds_cents: Number(p.refunds_cents),
      fees_cents: Number(p.fees_cents),
      total_cents: Number(p.total_cents),
      payout_key: String(p.payout_key ?? ""),
    }),
  );
  const fromDay = localDay(range.from, tenant.timezone);
  const toDay = localDay(new Date(range.to.getTime() - 1), tenant.timezone);
  const inRange = payouts.filter((p) => p.payout_day >= fromDay && p.payout_day <= toDay);
  const byMonth = payoutsByMonth(inRange);

  // Payouts join their line's months, so the chart, its table and the totals agree.
  const chart = data["lines-over-time"] as WidgetData | undefined;
  const withPayouts: WidgetData | undefined =
    chart?.type === "revenue_by_line_over_time"
      ? {
          ...chart,
          series: chart.series.map((s) => {
            if (s.beside) return s;
            let added = 0;
            const points = s.points.map((point) => {
              const cents = byMonth.get(point.key)?.get(s.id) ?? 0;
              if (cents === 0) return point;
              added += cents;
              return {
                ...point,
                value: Math.round(((point.value ?? 0) + cents / 100) * 100) / 100,
              };
            });
            return { ...s, points, total: Math.round((s.total + added / 100) * 100) / 100 };
          }),
        }
      : chart;

  const totals =
    withPayouts?.type === "revenue_by_line_over_time"
      ? withPayouts.series.map((s) => ({
          id: s.id,
          name: s.name,
          cents: Math.round(s.total * 100),
        }))
      : [];
  return { revenue, layout, payouts, inRange, byMonth, chart: withPayouts, totals };
}
