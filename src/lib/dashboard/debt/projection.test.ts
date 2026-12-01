import { describe, expect, it } from "vitest";
import { runPlan, type PlanDebt, type PlanInput } from "./engine";
import { CHART_MAX_MONTHS, payoffProjection, projectionLength } from "./projection";

/** Made-up debts: nothing here is a real lender, bank or account. */
const debt = (over: Partial<PlanDebt> & Pick<PlanDebt, "id">): PlanDebt => ({
  name: over.id,
  balance: 0,
  rateBp: 0,
  minimum: 0,
  payment: null,
  plan: "pool",
  revolvingBp: null,
  priority: null,
  active: true,
  ...over,
});

const words = {
  monthWords: (month: string) => month,
  money: (cents: number) => `$${cents / 100}`,
};

describe("the payoff projection, a chart per debt", () => {
  const debts = [
    debt({ id: "slow", name: "Van loan", balance: 60000, minimum: 10000, priority: 1 }),
    debt({ id: "plan", name: "Card plan", balance: 30000, payment: 10000, plan: "fixed" }),
    debt({ id: "none", name: "Closed card", balance: 5000, active: false }),
  ];
  const run = runPlan(
    {
      debts,
      start: "2026-11",
      averageRevenue: 0,
      revenueSharePct: 10,
      emergency: { target: 20000, current: 0, splitPct: 50, monthly: 0 },
      overrides: new Map(),
    },
    { strategy: "avalanche" },
  );
  const projection = payoffProjection({ run, fundTarget: 20000, ...words });

  it("has total owed first, each debt by when it's paid off, then the fund", () => {
    // The van loan pays its 100.00 minimum every month; once the card plan is
    // done (Jan) its 100.00 is freed: half to the fund until it has 200.00, half
    // extra on the loan, then all of it on the loan.
    expect(projection.series.map((s) => [s.id, s.payoff, s.words])).toEqual([
      ["total", "2027-03", "Debt-free 2027-03"],
      ["plan", "2027-01", "Paid off 2027-01"],
      ["slow", "2027-03", "Paid off 2027-03"],
      ["fund", "2027-04", "Reaches $200 2027-04"],
    ]);
    expect(projection.cutShort).toBeNull();
    // The chart's payoff months are the schedule's, the one every other figure reads.
    expect(run.payoffMonth).toBe("2027-03");
  });

  it("shares one time axis: every series has a figure for every month, whole cents", () => {
    expect(projection.months).toHaveLength(12);
    expect(projection.months[0]).toBe("2026-11");
    for (const s of projection.series) {
      expect(s.values).toHaveLength(projection.months.length);
      expect(s.values.every((v) => Number.isInteger(v) && v >= 0)).toBe(true);
    }
    const planSeries = projection.series.find((s) => s.id === "plan")!;
    expect(planSeries.values.slice(0, 4)).toEqual([20000, 10000, 0, 0]);
    // Total owed is the plan's debts only (a closed one never counts), at each month's end.
    const total = projection.series[0].values;
    expect(total.slice(0, 5)).toEqual([70000, 50000, 30000, 15000, 0]);
    // The fund fills once the card plan's payment is freed: half of it while a
    // debt is left; once nothing is owed, every freed payment goes in.
    expect(projection.series[3].values.slice(2, 6)).toEqual([0, 5000, 10000, 30000]);
  });

  const slowInput = (balance: number, minimum: number): PlanInput => ({
    debts: [debt({ id: "big", name: "Big loan", balance, minimum })],
    start: "2026-11",
    averageRevenue: 0,
    revenueSharePct: 10,
    emergency: { target: 0, current: 0, splitPct: 0, monthly: 0 },
    overrides: new Map(),
  });

  it("says 'not paid off by' the last month shown when the plan runs past the chart", () => {
    // 240.00 at 1.00 a month is 240 months: the chart stops at fifteen years.
    const run = runPlan(slowInput(24_000, 100), { strategy: "avalanche" });
    expect(run.payoffMonth).toBe("2046-10");
    const out = payoffProjection({ run, fundTarget: 0, ...words });
    expect(out.months).toHaveLength(CHART_MAX_MONTHS);
    expect(out.months.at(-1)).toBe("2041-10");
    expect(out.series.map((s) => s.words)).toEqual([
      "Not debt-free by 2041-10",
      "Not paid off by 2041-10",
      "No target set yet",
    ]);
    expect(out.cutShort).toBe("2046-10");
  });

  it("runs to the debt-free month when that is inside fifteen years", () => {
    const run = runPlan(slowInput(9_000, 100), { strategy: "avalanche" });
    const out = payoffProjection({ run, fundTarget: 0, ...words });
    expect(run.payoffMonth).toBe("2034-04");
    expect(out.series[1].words).toBe("Paid off 2034-04");
    expect(out.months.at(-1)! >= "2034-04").toBe(true);
  });

  it("says so when the plan never clears a debt", () => {
    const run = runPlan(slowInput(10_000_000, 1), { strategy: "avalanche" });
    expect(run.capped).toBe(true);
    const out = payoffProjection({ run, fundTarget: 0, ...words });
    expect(out.neverClear).toBe(true);
    expect(out.series[1].words).toBe("Not paid off by 2041-10");
  });

  it("shows at least a year, and a little past the last payoff", () => {
    const month = (total: number) => ({ total }) as never;
    expect(projectionLength([month(1), month(0), ...Array(40).fill(month(0))])).toBe(12);
    expect(projectionLength([...Array(20).fill(month(1)), ...Array(40).fill(month(0))])).toBe(22);
    expect(projectionLength(Array(400).fill(month(1)))).toBe(CHART_MAX_MONTHS);
  });
});
