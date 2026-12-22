import type Anthropic from "@anthropic-ai/sdk";
import { budgetTotals, periodFor, PERIODS } from "../bookings/budget";
import { loadBudgetCosts, loadBudgetRevenue } from "../bookings/budget-load";
import { loadDashboardConfig, loadRevenueSettings } from "../dashboard/data";
import { hasLines } from "../dashboard/lines";
import { pageRange } from "../dashboard/range";
import { loadRevenueByLine, localDay } from "../dashboard/revenue-by-line";
import type { ToolContext, ToolOutcome } from "./tools";

/**
 * The figures the business's own pages show, read through those pages'
 * loaders so the assistant and the screen never disagree: revenue by line
 * (Money → Revenue) and the classes' budget (Bookings → Budget). Read only,
 * as the member; costs only for owners and admins who see costs.
 */
export const BUSINESS_TOOLS: Anthropic.Tool[] = [
  {
    name: "revenue_by_line",
    description:
      "Revenue by business line, exactly as Money → Revenue shows it: the shop's sales by line, paid invoices from the books as sorted, and payouts from another shop. Month by month and in total, in dollars. Use this, not query_metrics, for any question about how much the business or a line brought in. range: a preset (this_month, last_month, last_30_days, last_90_days, this_quarter, last_quarter, last_6_months, last_12_months, this_year, last_year) or a period: m-YYYY-MM, q-YYYY-N or y-YYYY.",
    input_schema: {
      type: "object",
      properties: { range: { type: "string" } },
      required: ["range"],
      additionalProperties: false,
    },
  },
  {
    name: "bookings_budget",
    description:
      "The classes' budget, exactly as Bookings → Budget shows it: who teaches (each teacher's hourly rate and the paid prep hours per class), each teacher's classes, hours and teaching cost, materials, fixed costs (rent and the like) and what the classes brought in. In dollars. Use it for any question about what classes cost, who teaches them, or what changing teachers would do. period: this_month, last_month, this_quarter, last_quarter, this_year_to_date, this_year, last_year, or a month YYYY-MM.",
    input_schema: {
      type: "object",
      properties: { period: { type: "string" } },
      required: ["period"],
      additionalProperties: false,
    },
  },
];

export const BUSINESS_TOOL_NAMES = new Set(BUSINESS_TOOLS.map((tool) => tool.name));

const fail = (message: string): ToolOutcome => ({ content: message, isError: true });
const dollars = (cents: number) => Math.round(cents) / 100;

export async function runBusinessTool(
  name: string,
  args: Record<string, unknown>,
  ctx: ToolContext,
): Promise<ToolOutcome | undefined> {
  if (!BUSINESS_TOOL_NAMES.has(name)) return undefined;

  if (name === "revenue_by_line") {
    if (!ctx.can("dashboard")) return fail("Money isn't part of this workspace's plan.");
    const saved = await loadRevenueSettings(ctx.supabase, ctx.tenant.id);
    if (!hasLines(saved)) {
      return { content: JSON.stringify({ note: "No business lines are set up yet." }) };
    }
    const { config } = await loadDashboardConfig(ctx.supabase, ctx.tenant.id, saved);
    const shown = pageRange(
      String(args.range ?? ""),
      config.range,
      new Date(),
      ctx.tenant.timezone,
    );
    const { chart, totals, inRange } = await loadRevenueByLine(
      ctx.supabase,
      ctx.tenant,
      saved,
      config.range,
      shown.range,
    );
    const total = totals.reduce((n, t) => n + t.cents, 0);
    const months =
      chart?.type === "revenue_by_line_over_time"
        ? (chart.series[0]?.points ?? []).map((point, i) => ({
            month: point.key.slice(0, 7),
            ...Object.fromEntries(
              chart.series.map((s) => [s.name, s.points[i]?.value ?? null] as const),
            ),
          }))
        : [];
    return {
      content: JSON.stringify({
        range: shown.label,
        from: localDay(shown.range.from, ctx.tenant.timezone),
        through: localDay(new Date(shown.range.to.getTime() - 1), ctx.tenant.timezone),
        currency: ctx.tenant.currency,
        total: dollars(total),
        lines: totals.map((t) => ({
          line: t.name,
          revenue: dollars(t.cents),
          share_percent: total > 0 ? Math.round((t.cents / total) * 1000) / 10 : null,
        })),
        months,
        payouts_included: inRange.length,
        note: "Revenue before costs. The same figures as Money → Revenue.",
      }),
    };
  }

  // bookings_budget
  if (!ctx.can("bookings")) return fail("Bookings isn't part of this workspace's plan.");
  if (!ctx.manager || !ctx.seesCosts) {
    return fail("Only owners and admins can see the classes' budget.");
  }
  const raw = String(args.period ?? "");
  if (!(PERIODS as readonly string[]).includes(raw) && !/^\d{4}-(0[1-9]|1[0-2])$/.test(raw)) {
    return fail(`Give period as one of ${PERIODS.join(", ")} or a month YYYY-MM.`);
  }
  const now = new Date();
  const period = periodFor(raw, localDay(now, ctx.tenant.timezone));
  const [budget, income] = await Promise.all([
    loadBudgetCosts(ctx.supabase, ctx.tenant, period, now),
    loadBudgetRevenue(ctx.supabase, ctx.tenant, period),
  ]);
  const totals = budgetTotals(
    budget.rows,
    budget.fixedCents,
    income.bookingCents,
    income.otherCents,
  );
  const held = budget.rows.filter((row) => !row.upcoming);
  const teachers = budget.settings.teachers.map((t) => {
    const theirs = held.filter((row) => row.teacher === t.id);
    return {
      teacher: t.name,
      hourly_rate: dollars(t.hourly_cents),
      classes: theirs.filter((row) => !row.shared_teacher).length,
      hours_paid:
        Math.round(theirs.reduce((n, row) => n + (row.shared_teacher ? 0 : row.hours), 0) * 10) /
        10,
      teaching_cost: dollars(theirs.reduce((n, row) => n + row.teaching_cents, 0)),
      students: theirs.reduce((n, row) => n + row.session.seats, 0),
    };
  });
  const byWorkshop = new Map<string, { classes: number; students: number; cost: number }>();
  for (const row of held) {
    const key = budget.serviceNames.get(row.session.service_id) ?? "A class";
    const entry = byWorkshop.get(key) ?? { classes: 0, students: 0, cost: 0 };
    entry.classes += 1;
    entry.students += row.session.seats;
    entry.cost += row.total_cents;
    byWorkshop.set(key, entry);
  }
  return {
    content: JSON.stringify({
      period: period.label || raw,
      from: period.from,
      until_before: period.until,
      currency: ctx.tenant.currency,
      prep_hours_paid_per_class: budget.settings.overhead_hours,
      teachers,
      workshops: [...byWorkshop].map(([workshop, w]) => ({
        workshop,
        classes: w.classes,
        students: w.students,
        teaching_and_materials: dollars(w.cost),
      })),
      fixed_costs: budget.fixedRows
        .filter((f) => f.active)
        .map((f) => ({
          name: f.name,
          monthly: dollars(f.monthly_cents),
          from: f.from_month.slice(0, 7),
          to: f.to_month ? f.to_month.slice(0, 7) : null,
        })),
      totals: {
        classes: totals.classes,
        students: totals.students,
        teaching: dollars(totals.teaching_cents),
        materials: dollars(totals.materials_cents),
        fixed: dollars(totals.fixed_cents),
        costs: dollars(totals.costs_cents),
        revenue: dollars(totals.revenue_cents),
        net: dollars(totals.net_cents),
        margin_percent: totals.margin,
      },
      classes_still_to_come: budget.rows.length - held.length,
      note: "Only classes already held count in the totals. A teacher's cost is their hourly rate times the class length plus the prep hours; a date can carry a flat fee instead. The same figures as Bookings → Budget.",
    }),
  };
}
