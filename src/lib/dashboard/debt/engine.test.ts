import { describe, expect, it } from "vitest";
import {
  STRATEGIES,
  addMonth,
  attackOrder,
  debtCards,
  debtPlan,
  emergencyReached,
  milestones,
  monthlyInterest,
  planPayoffs,
  runPlan,
  shareOf,
  strategiesConverge,
  type DebtInput,
  type PlanDebt,
  type PlanInput,
  type Strategy,
} from "./engine";

describe("the rounding rule", () => {
  it("rounds a share to the nearest cent, half a cent up", () => {
    expect(shareOf(1, 1, 2)).toBe(1);
    expect(shareOf(3, 1, 2)).toBe(2);
    expect(shareOf(1, 1, 3)).toBe(0);
    expect(shareOf(2, 1, 3)).toBe(1);
    expect(shareOf(0, 5, 7)).toBe(0);
    expect(shareOf(500, 0, 7)).toBe(0);
  });

  it("works a month's interest as balance × rate ÷ 120,000", () => {
    expect(monthlyInterest(100_000, 2_400)).toBe(2_000);
    // 12,345 × 1,999 ÷ 120,000 = 205.647… → 206
    expect(monthlyInterest(12_345, 1_999)).toBe(206);
    // 1 cent at 6% is 0.005 of a cent: rounds to nothing, never a fraction.
    expect(monthlyInterest(1, 600)).toBe(0);
    expect(monthlyInterest(10_000, 600)).toBe(50);
    // 1,000 × 6 ÷ 120,000... exactly half a cent goes up.
    expect(monthlyInterest(10_100, 594)).toBe(50); // 49.995 → 50
  });

  it("has no floating-point drift on large balances", () => {
    // 99,999,999,999 × 99,999 ÷ 120,000 = 83,332,499,999.1666… → 83,332,499,999
    expect(monthlyInterest(99_999_999_999, 99_999)).toBe(83_332_499_999);
    // Done in plain floating point this product passes 2^53 and loses cents.
    expect(Number.isSafeInteger(99_999_999_999 * 99_999)).toBe(false);
  });

  it("refuses anything but whole numbers", () => {
    expect(() => shareOf(1.5, 1, 2)).toThrow();
    expect(() => shareOf(1, 1, 0)).toThrow();
  });

  it("moves months across years", () => {
    expect(addMonth("2026-11", 0)).toBe("2026-11");
    expect(addMonth("2026-11", 2)).toBe("2027-01");
    expect(addMonth("2027-01", -1)).toBe("2026-12");
  });
});

// Made-up debts and figures: nothing here is a real business's, lender's or bank's.
const A: DebtInput = {
  id: "a",
  name: "Card A",
  balance: 50_000,
  rateBp: 0,
  minimum: 10_000,
  priority: 2,
};
const B: DebtInput = {
  id: "b",
  name: "Loan B",
  balance: 100_000,
  rateBp: 0,
  minimum: 10_000,
  priority: 1,
};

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
const pool = (d: DebtInput): PlanDebt => debt({ ...d, priority: d.priority ?? null });

/** Just pool debts, with `extra` a month from a debt already paid off. */
const only = (debts: DebtInput[], extra: number): PlanInput => ({
  start: "2026-11",
  months: 1,
  averageRevenue: 0,
  revenueSharePct: 0,
  emergency: { target: 0, current: 0, splitPct: 0, monthly: 0 },
  overrides: new Map(),
  debts: [
    ...debts.map(pool),
    ...(extra > 0 ? [debt({ id: "done", balance: 0, payment: extra, stillPaying: true })] : []),
  ],
});

describe("the strategies' order", () => {
  const small = { id: "s", name: "Small", balance: 40_000, rateBp: 900, minimum: 0, priority: 3 };
  const big = { id: "g", name: "Big", balance: 900_000, rateBp: 2_499, minimum: 0, priority: 1 };
  const mid = { id: "m", name: "Mid", balance: 200_000, rateBp: 1_500, minimum: 0, priority: 2 };
  const all = [small, big, mid];
  const ids = (list: DebtInput[]) => list.map((d) => d.id);

  it("avalanche goes highest rate first", () => {
    expect(ids(attackOrder(all, "avalanche"))).toEqual(["g", "m", "s"]);
  });
  it("snowball goes smallest balance first", () => {
    expect(ids(attackOrder(all, "snowball"))).toEqual(["s", "m", "g"]);
  });
  it("hybrid clears balances at or under the cut-off first, then highest rate", () => {
    expect(ids(attackOrder(all, "hybrid"))).toEqual(["s", "g", "m"]);
    expect(ids(attackOrder(all, "hybrid", 200_000))).toEqual(["s", "m", "g"]);
  });
  it("custom follows the debts' own priority, none last", () => {
    expect(ids(attackOrder([...all, { ...small, id: "x", priority: null }], "custom"))).toEqual([
      "g",
      "m",
      "s",
      "x",
    ]);
  });
  it("keeps the order they came in on a tie", () => {
    expect(ids(attackOrder([A, B], "avalanche"))).toEqual(["a", "b"]);
  });
});

describe("the schedule", () => {
  it("pays every pool debt its minimum, sends the extra in order and rolls a freed minimum on next month", () => {
    const run = runPlan(only([A, B], 10_000), { strategy: "snowball" });
    expect(run.months.slice(0, 5).map((m) => [m.balances.a, m.balances.b])).toEqual([
      [30_000, 90_000],
      [10_000, 80_000],
      // A clears on its minimum; the extra moves straight on to B.
      [0, 60_000],
      // A's minimum now rolls on to B as well.
      [0, 30_000],
      [0, 0],
    ]);
    expect(run.monthsToFreedom).toBe(5);
    expect(run.debtFreeIndex).toBe(4);
    expect(run.payoffMonth).toBe("2027-03");
    expect(run.payoffs).toEqual({ a: 2, b: 4 });
    expect(run.totalInterest).toBe(0);
    expect(run.totalPaid).toBe(150_000);
    expect(run.capped).toBe(false);
    // Once debt-free it stops (past the months asked for).
    expect(run.months).toHaveLength(5);
  });

  it("splits each month into minimums and extra, and names where the extra goes", () => {
    const run = runPlan(only([A, B], 10_000), { strategy: "snowball" });
    expect(run.months[0]).toMatchObject({
      targetName: "Card A",
      minimums: 20_000,
      extra: 10_000,
      forDebts: 30_000,
      interest: 0,
      paid: 30_000,
      total: 120_000,
    });
    expect(run.months[0].rows.find((r) => r.id === "a")!.isTarget).toBe(true);
    const third = run.months[2];
    expect(third.rows.find((r) => r.id === "a")).toMatchObject({ paidOff: true, isTarget: false });
    expect(third.rows.find((r) => r.id === "b")!.extraPaid).toBe(10_000);
    expect(run.months[3].targetName).toBe("Loan B");
    expect(run.months[3].rows.map((r) => r.id)).toEqual(["b"]);
    expect(run.months[3].extra).toBe(20_000);
  });

  it("charges interest first, on the balance owed, and every cent paid is balance or interest", () => {
    const card = { id: "c", name: "Card", balance: 250_000, rateBp: 2_299, minimum: 7_500 };
    const run = runPlan(only([card], 2_500), { strategy: "avalanche" });
    // Month one: 250,000 × 2,299 ÷ 120,000 = 4,789.58 → 4,790; then 10,000 paid.
    expect(run.months[0].interest).toBe(4_790);
    expect(run.months[0].balances.c).toBe(250_000 + 4_790 - 10_000);
    expect(run.totalPaid).toBe(250_000 + run.totalInterest);
    expect(run.interestByDebt.c).toBe(run.totalInterest);
    for (const m of run.months) expect(Number.isInteger(m.balances.c)).toBe(true);
    expect(run.months.at(-1)!.balances.c).toBe(0);
  });

  it("stops at the limit and says so when the minimum never covers the interest", () => {
    const loan = { id: "d", name: "Loan", balance: 100_000, rateBp: 2_400, minimum: 1_000 };
    const run = runPlan(only([loan], 0), { strategy: "avalanche", maxMonths: 12 });
    expect(run.months).toHaveLength(12);
    expect(run.capped).toBe(true);
    expect(run.debtFreeIndex).toBeNull();
    expect(run.payoffMonth).toBeNull();
    expect(run.monthsToFreedom).toBe(12);
    expect(run.months[0].balances.d).toBe(101_000);
    // Cash paid in a month is what was paid, never interest counted as principal.
    expect(run.months[0].paid).toBe(1_000);
  });

  it("with nothing owed, has no debt-free month and still grows the fund", () => {
    const run = runPlan({ ...only([], 5_000), months: 3 }, { strategy: "snowball" });
    expect(run.debts).toEqual([]);
    expect(run.debtFreeIndex).toBeNull();
    expect(run.monthsToFreedom).toBe(0);
    expect(run.capped).toBe(false);
    expect(run.months.map((m) => m.emergencyBalance)).toEqual([5_000, 10_000, 15_000]);
  });

  it("paying only the minimums: nothing extra, nothing rolling on", () => {
    const rolling = runPlan(only([A, B], 0), { strategy: "snowball" });
    const flat = runPlan(only([A, B], 10_000), { strategy: "snowball", minimumsOnly: true });
    expect(rolling.payoffs).toEqual({ a: 4, b: 7 });
    expect(flat.payoffs).toEqual({ a: 4, b: 9 });
    expect(flat.months.every((m) => m.extra === 0)).toBe(true);
  });

  it("adds the extra put in each month to the pool, the fund's set amount first", () => {
    const withExtra = { ...only([A, B], 0), monthlyExtra: 10_000 };
    expect(runPlan(withExtra, { strategy: "snowball" }).payoffs).toEqual(
      runPlan(only([A, B], 10_000), { strategy: "snowball" }).payoffs,
    );
    const fund = runPlan(
      {
        ...withExtra,
        months: 2,
        emergency: { target: 15_000, current: 0, splitPct: 0, monthly: 8_000 },
      },
      { strategy: "snowball" },
    );
    expect(fund.months.slice(0, 2).map((m) => [m.emergencyIn, m.extra])).toEqual([
      [8_000, 2_000],
      [7_000, 3_000],
    ]);
    const flat = runPlan(withExtra, { strategy: "snowball", minimumsOnly: true });
    expect(flat.months.every((m) => m.extra === 0 && m.emergencyIn === 0)).toBe(true);
  });

  it("goes in the chosen order, not the debts' places, unless the order is your own", () => {
    // B has place 1 but the larger balance: snowball pays A first, your own order B.
    expect(runPlan(only([A, B], 10_000), { strategy: "snowball" }).months[0].targetId).toBe("a");
    expect(runPlan(only([A, B], 10_000), { strategy: "custom" }).months[0].targetId).toBe("b");
  });
});

describe("milestones and cards, from the same schedule", () => {
  const run = runPlan(only([A, B], 10_000), { strategy: "snowball" });

  it("lists payoffs in order with where each freed minimum goes", () => {
    expect(milestones(run)).toEqual([
      {
        id: "a",
        name: "Card A",
        plan: "pool",
        index: 2,
        month: "2027-01",
        freed: 10_000,
        rollsInto: "Loan B",
      },
      {
        id: "b",
        name: "Loan B",
        plan: "pool",
        index: 4,
        month: "2027-03",
        freed: 10_000,
        rollsInto: null,
      },
    ]);
  });

  it("gives each debt its payoff month, interest and place in the plan", () => {
    expect(debtCards(run).map((c) => [c.id, c.payoffMonth, c.interest, c.progress])).toEqual([
      ["a", "2027-01", 0, 3 / 5],
      ["b", "2027-03", 0, 1],
    ]);
    expect(planPayoffs(run, ["a", "b", "x"])).toEqual(
      new Map([
        ["a", "2027-01"],
        ["b", "2027-03"],
        ["x", null],
      ]),
    );
  });
});

// ---------------------------------------------------------------------------
// The whole plan: the fund, other debts, months set by hand
// ---------------------------------------------------------------------------

const PLAN: PlanInput = {
  start: "2026-11",
  months: 8,
  averageRevenue: 100_000,
  revenueSharePct: 7,
  emergency: { target: 10_000, current: 0, splitPct: 30, monthly: 0 },
  overrides: new Map(),
  debts: [
    debt({ id: "fixed", plan: "fixed", balance: 30_000, payment: 10_000 }),
    debt({ id: "p1", balance: 50_000, minimum: 2_000, priority: 1 }),
    debt({ id: "p2", balance: 100_000, minimum: 3_000, priority: 2 }),
    debt({ id: "share", plan: "revenue_share", balance: 20_000 }),
    // Paid off before the plan, ticked as still paying: in the pool from the first month.
    debt({ id: "done", balance: 0, payment: 5_000, stillPaying: true }),
    // Paid off but a share of revenue: never joins the pool.
    debt({
      id: "done-share",
      plan: "revenue_share",
      balance: 0,
      payment: 9_000,
      stillPaying: true,
    }),
    // Not in the plan at all.
    debt({ id: "paused", balance: 70_000, minimum: 1_000, active: false }),
  ],
};
const own = { strategy: "custom" as Strategy };

describe("the plan", () => {
  const run = runPlan(PLAN, own);
  const plan = run.months;

  it("starts the pool with payments already freed, never a share-of-revenue debt's", () => {
    expect(plan[0].pool).toBe(5_000);
    expect(plan[0].balances).not.toHaveProperty("paused");
  });

  it("frees a debt paid off before the plan only when it is ticked as still paying", () => {
    const ticked = (stillPaying: boolean | undefined) =>
      runPlan(
        {
          ...PLAN,
          debts: [
            debt({ id: "p1", balance: 50_000, minimum: 2_000, priority: 1 }),
            debt({ id: "long-ago", balance: 0, payment: 6_500, stillPaying }),
          ],
          emergency: { target: 0, current: 0, splitPct: 0, monthly: 0 },
          monthlyExtra: 0,
        },
        own,
      );
    expect(ticked(true).months[0].pool).toBe(6_500);
    expect(ticked(false).months[0].pool).toBe(0);
    expect(ticked(undefined).months[0].pool).toBe(0);
    expect(ticked(false).months[0].balances.p1).toBe(48_000);
  });

  it("still frees a debt paid off during the plan, ticked or not", () => {
    const run = runPlan(
      {
        ...PLAN,
        debts: [
          debt({ id: "small", balance: 2_000, minimum: 2_000, priority: 1 }),
          debt({ id: "big", balance: 50_000, minimum: 1_000, priority: 2 }),
        ],
        emergency: { target: 0, current: 0, splitPct: 0, monthly: 0 },
        monthlyExtra: 0,
      },
      own,
    );
    expect(run.months.slice(0, 2).map((m) => m.pool)).toEqual([0, 2_000]);
  });

  it("sets the fund's share aside first; every pool debt pays its minimum, the extra goes in order", () => {
    expect(
      plan.slice(0, 3).map((m) => [m.emergencyIn, m.emergencyBalance, m.minimums, m.extra]),
    ).toEqual([
      [1_500, 1_500, 5_000, 3_500],
      [1_500, 3_000, 5_000, 3_500],
      [1_500, 4_500, 5_000, 3_500],
    ]);
    expect(plan.slice(0, 3).map((m) => m.balances.p1)).toEqual([44_500, 39_000, 33_500]);
    // CHANGED on purpose: not the target, it still pays its minimum (the dashboard's
    // projection paid it nothing, while its strategy cards paid the minimum).
    expect(plan.slice(0, 3).map((m) => m.balances.p2)).toEqual([97_000, 94_000, 91_000]);
  });

  it("keeps fixed and share-of-revenue debts paying from the business", () => {
    expect(plan.slice(0, 3).map((m) => m.balances.fixed)).toEqual([20_000, 10_000, 0]);
    // No payment set: 7% of 1,000.00 average revenue.
    expect(plan.slice(0, 3).map((m) => m.balances.share)).toEqual([13_000, 6_000, 0]);
    expect(plan.slice(0, 3).map((m) => m.others)).toEqual([17_000, 17_000, 16_000]);
  });

  it("sends a share-of-revenue debt's share on to the debts once it's paid, only when ticked", () => {
    const withTick = (stillPaying: boolean) =>
      runPlan(
        {
          ...PLAN,
          debts: PLAN.debts.map((d) => (d.id === "share" ? { ...d, stillPaying } : d)),
        },
        own,
      ).months;
    // Paid off in the third month at 7% of 1,000.00 a month: 70.00 a month after.
    expect(withTick(true)[3].pool).toBe(22_000);
    expect(withTick(false)[3].pool).toBe(15_000);
    expect(
      withTick(true)
        .slice(0, 3)
        .map((m) => m.pool),
    ).toEqual(
      withTick(false)
        .slice(0, 3)
        .map((m) => m.pool),
    );
  });

  it("adds a fixed debt's payment to the pool once it's paid, not an unticked share-of-revenue one", () => {
    expect(plan[3].pool).toBe(15_000);
    expect(plan.slice(3, 6).map((m) => [m.emergencyIn, m.emergencyBalance, m.extra])).toEqual([
      [4_500, 9_000, 10_500],
      [1_000, 10_000, 14_000],
      // The target is reached: everything freed goes to debts, P1's leftover on to P2.
      [0, 10_000, 15_000],
    ]);
    expect(plan.slice(3, 6).map((m) => m.balances.p1)).toEqual([21_000, 5_000, 0]);
    expect(plan[5].balances.p2).toBe(70_000);
    expect(plan[6].pool).toBe(17_000);
    expect(plan[6].balances.p2).toBe(50_000);
    expect(emergencyReached(plan, 10_000)?.month).toBe("2027-03");
  });

  it("runs on past the months asked for until every debt is paid off", () => {
    expect(planPayoffs(run, ["fixed", "share", "p1", "p2"])).toEqual(
      new Map([
        ["fixed", "2027-01"],
        ["share", "2027-01"],
        ["p1", "2027-04"],
        ["p2", "2027-08"],
      ]),
    );
    expect(run.payoffMonth).toBe("2027-08");
    // P2's last month needs 7,000 of the 17,000 extra: the rest has no debt left.
    expect(plan[9]).toMatchObject({ extra: 7_000, notUsed: 10_000, total: 0 });
    expect(plan).toHaveLength(10);
  });

  it("sends the whole pool to the fund once no pool debt is left", () => {
    const left = runPlan(
      {
        ...PLAN,
        months: 2,
        debts: [
          debt({ id: "done", balance: 0, payment: 5_000, stillPaying: true }),
          debt({ id: "fx", plan: "fixed", balance: 50_000, payment: 1_000 }),
        ],
      },
      own,
    );
    expect(left.months.slice(0, 2).map((m) => m.emergencyIn)).toEqual([5_000, 5_000]);
  });

  it("uses a fixed monthly amount for the fund ahead of the split", () => {
    const fixed = runPlan({ ...PLAN, emergency: { ...PLAN.emergency, monthly: 4_000 } }, own);
    expect(fixed.months[0]).toMatchObject({ emergencyIn: 4_000, extra: 1_000 });
  });

  it("takes a month set by hand as the TOTAL for the pool debts, minimums included", () => {
    const set = runPlan(
      { ...PLAN, overrides: new Map([["2026-12", { pool: 20_000, emergency: null }]]) },
      own,
    ).months;
    // Minimums 5,000 + extra 15,000 = 20,000.
    expect(set[1]).toMatchObject({
      setTotal: 20_000,
      minimums: 5_000,
      extra: 15_000,
      forDebts: 20_000,
      short: false,
      overridden: true,
    });
    expect(set[1].balances.p1).toBe(44_500 - 2_000 - 15_000);
  });

  it("still pays the minimums when the total set by hand is below them, and says so", () => {
    const set = runPlan(
      { ...PLAN, overrides: new Map([["2026-12", { pool: 0, emergency: 9_000 }]]) },
      own,
    ).months;
    // The fund can't take more than the pool has.
    expect(set[1]).toMatchObject({
      emergencyIn: 5_000,
      minimums: 5_000,
      extra: 0,
      short: true,
      overridden: true,
    });
    expect(set[1].balances.p1).toBe(42_500);
  });

  it("takes a revolving line's share of its balance as its minimum every month", () => {
    const run = runPlan(
      {
        ...PLAN,
        debts: [
          debt({ id: "first", balance: 10_000, priority: 1 }),
          debt({
            id: "line",
            balance: 120_000,
            rateBp: 1_200,
            minimum: 1_000,
            revolvingBp: 180,
            priority: 2,
          }),
        ],
      },
      own,
    );
    // 1,200.00 at 12%: 12.00 interest; 1.8% of the balance is 21.60, above the 10.00 minimum.
    expect(run.months[0].balances.line).toBe(120_000 + 1_200 - 2_160);
    expect(run.months[0].minimums).toBe(2_160);
  });
});

describe("the plan in every order", () => {
  const input = {
    ...PLAN,
    months: 60,
    strategy: "avalanche" as const,
    debts: [
      debt({ id: "done", balance: 0, payment: 20_000, stillPaying: true }),
      debt({
        id: "c1",
        name: "Card one",
        balance: 300_000,
        rateBp: 2_499,
        minimum: 9_000,
        priority: 2,
      }),
      debt({
        id: "c2",
        name: "Card two",
        balance: 80_000,
        rateBp: 1_299,
        minimum: 3_000,
        priority: 1,
      }),
      debt({ id: "fx", plan: "fixed", balance: 200_000, payment: 10_000 }),
    ],
  };
  const result = debtPlan(input);

  it("runs the one schedule in each order; the chosen one is the plan", () => {
    expect(result.poolDebts.map((d) => d.id)).toEqual(["c2", "c1"]);
    expect(Object.keys(result.runs)).toEqual([...STRATEGIES]);
    for (const s of STRATEGIES) expect(result.runs[s].strategy).toBe(s);
    expect(result.chosen).toBe(result.runs.avalanche);
    expect(result.chosen).toEqual(runPlan(input, { strategy: "avalanche" }));
  });

  it("finds avalanche never pays more interest than snowball", () => {
    expect(result.runs.avalanche.totalInterest).toBeLessThanOrEqual(
      result.runs.snowball.totalInterest,
    );
  });

  it("says what the plan saves against paying minimums only", () => {
    expect(result.interestSaved).toBe(
      result.minimumsOnly.totalInterest - result.chosen.totalInterest,
    );
    expect(result.interestSaved!).toBeGreaterThan(0);
  });

  it("calls the orders nearly identical only when they are", () => {
    expect(strategiesConverge(result.runs)).toBe(false);
    const one = debtPlan({
      ...input,
      debts: [debt({ id: "only", balance: 50_000, rateBp: 1_000, minimum: 5_000 })],
    });
    expect(strategiesConverge(one.runs)).toBe(true);
  });

  it("is the same every time from the same figures", () => {
    expect(debtPlan(input)).toEqual(result);
  });
});
