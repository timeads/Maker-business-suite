import type { PlanRun } from "./engine";

/**
 * The payoff projection's figures (the earlier dashboard's "Payoff
 * projection + emergency fund" chart): a series per debt, all of them
 * together and the emergency fund, on one time axis. Pure: the plan's one
 * schedule in (`runPlan`, the same months every other figure on the page
 * reads), each series' figures (whole cents) and words out. A plan that pays
 * other debts is one debt here, as everywhere. Drawn as one line chart, a
 * colour per debt, by `payoff-chart.ts`.
 *
 * The chart runs to a little past the debt-free month (at least a year, at
 * most `CHART_MAX_MONTHS`). A debt paid off after the last month shown says
 * "Not paid off by <last month shown>" rather than naming a month the chart
 * doesn't reach; `cutShort` says the plan runs on past it.
 */

/** Fifteen years: past that the lines are too fine to read. */
export const CHART_MAX_MONTHS = 180;

export type ProjectionSeries = {
  id: string;
  kind: "total" | "debt" | "fund";
  name: string;
  /** End-of-month figures, whole cents, one per month. */
  values: number[];
  /** The month it's cleared (a debt, or all of them), within the months shown; null when not. */
  payoff: string | null;
  /** Its title's words: "Paid off Nov 2027", or "Not paid off by Nov 2041". */
  words: string;
};

export type Projection = {
  months: string[];
  series: ProjectionSeries[];
  /** The plan's debt-free month when it is past the last month shown; else null. */
  cutShort: string | null;
  /** The plan never clears the debts (within the engine's 50 years). */
  neverClear: boolean;
};

/** Months shown: to a little past the last payoff, at least a year, at most fifteen years. */
export function projectionLength(months: readonly { total: number }[]): number {
  const lastOwing = months.map((m) => m.total > 0).lastIndexOf(true);
  return Math.min(months.length, CHART_MAX_MONTHS, Math.max(12, lastOwing + 3));
}

export function payoffProjection(input: {
  run: Pick<PlanRun, "months" | "debts" | "payoffs" | "payoffMonth" | "capped">;
  fundTarget: number;
  /** A month with its year: "Nov 2027". */
  monthWords: (month: string) => string;
  money: (cents: number) => string;
}): Projection {
  const { run } = input;
  const shown = run.months.slice(0, projectionLength(run.months));
  const months = shown.map((m) => m.month);
  const last = months.at(-1) ?? null;
  const within = (index: number | undefined) =>
    index !== undefined && index < shown.length ? run.months[index].month : null;
  const notBy = last ? `by ${input.monthWords(last)}` : "yet";

  const debts = run.debts
    .map((d, at) => {
      const values = shown.map((m) => Math.max(0, m.balances[d.id] ?? 0));
      const payoff = within(run.payoffs[d.id]);
      return {
        series: {
          id: d.id,
          kind: "debt" as const,
          name: d.name,
          values,
          payoff,
          words: payoff ? `Paid off ${input.monthWords(payoff)}` : `Not paid off ${notBy}`,
        },
        at,
      };
    })
    .sort(
      (a, b) =>
        (a.series.payoff ?? "9999-99").localeCompare(b.series.payoff ?? "9999-99") || a.at - b.at,
    )
    .map((one) => one.series);

  const totals = shown.map((m) => Math.max(0, m.total));
  const freedomIndex = run.payoffMonth
    ? run.months.findIndex((m) => m.month === run.payoffMonth)
    : -1;
  const freedom = within(freedomIndex >= 0 ? freedomIndex : undefined);
  const total: ProjectionSeries = {
    id: "total",
    kind: "total",
    name: "All your debts",
    values: totals,
    payoff: freedom,
    words: freedom
      ? `Debt-free ${input.monthWords(freedom)}`
      : debts.length > 0
        ? `Not debt-free ${notBy}`
        : "Nothing owed",
  };

  const fund = shown.map((m) => Math.max(0, m.emergencyBalance));
  const reachedAt =
    input.fundTarget > 0 ? shown.findIndex((m) => m.emergencyBalance >= input.fundTarget) : -1;
  const reached = reachedAt >= 0 ? shown[reachedAt].month : null;
  const fundSeries: ProjectionSeries = {
    id: "fund",
    kind: "fund",
    name: "Emergency fund",
    values: fund,
    payoff: reached,
    words:
      input.fundTarget <= 0
        ? "No target set yet"
        : reached
          ? `Reaches ${input.money(input.fundTarget)} ${input.monthWords(reached)}`
          : `Doesn't reach ${input.money(input.fundTarget)} ${notBy}`,
  };

  return {
    months,
    series: [total, ...debts, fundSeries],
    cutShort: run.payoffMonth && !freedom ? run.payoffMonth : null,
    neverClear: run.capped,
  };
}
