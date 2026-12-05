import { describe, expect, it } from "vitest";
import {
  STRATEGIES,
  addMonth,
  debtCards,
  milestones,
  planPayoffs,
  type PlanDebt,
  type PlanInput,
  type PlanOverride,
  type Strategy,
} from "./engine";
import { afterDebt, plannedPayments, scheduleLength, toPlanDebt, type Debt } from "./figures";
import { payoffChart } from "./payoff-chart";
import { foldDebts } from "./plans";
import { payoffProjection } from "./projection";
import { followOrder } from "./recommend";
import { whatIfFigures } from "./what-if";

/**
 * The payoff plan page once contradicted itself: its milestones and cards
 * read one calculation and its chart and month-by-month table another, so
 * they named different payoff months. Now one schedule drives everything;
 * this holds every place a person reads the plan to the same months and
 * cents, for several made-up setups (nothing here is a real business's,
 * lender's or bank's).
 */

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

const handSet = (start: string, months: number, pool: number): Map<string, PlanOverride> =>
  new Map(
    Array.from({ length: months }, (_, i) => [addMonth(start, i), { pool, emergency: null }]),
  );

const base = (over: Partial<PlanInput>): PlanInput => ({
  start: "2026-12",
  averageRevenue: 4_000_000,
  revenueSharePct: 8,
  emergency: { target: 0, current: 0, splitPct: 0, monthly: 0 },
  overrides: new Map(),
  debts: [],
  ...over,
});

/** Three cards (one a revolving line), a fixed loan, a share of sales: like the page that disagreed. */
const THREE_POOL = [
  debt({
    id: "c1",
    name: "Card one",
    balance: 900_000,
    rateBp: 2_499,
    minimum: 27_000,
    priority: 1,
  }),
  debt({
    id: "c2",
    name: "Card two",
    balance: 450_000,
    rateBp: 1_899,
    minimum: 13_500,
    priority: 2,
  }),
  debt({
    id: "c3",
    name: "Line",
    balance: 1_800_000,
    rateBp: 1_150,
    minimum: 36_000,
    revolvingBp: 180,
    priority: 3,
  }),
  debt({
    id: "fx",
    name: "Van loan",
    plan: "fixed",
    balance: 1_200_000,
    rateBp: 600,
    payment: 50_000,
  }),
  debt({ id: "rs", name: "Sales advance", plan: "revenue_share", balance: 600_000 }),
];

// A consolidated plan: two cards covered by one fixed payment, folded as every page folds them.
const card = (over: Partial<Debt> & Pick<Debt, "id">): Debt => ({
  name: over.id,
  kind: "card",
  plan: "pool",
  status: "active",
  rateBp: 2_000,
  minimum: 2_500,
  payment: null,
  revolvingBp: null,
  dueDay: null,
  priority: null,
  opening: null,
  booksAccount: null,
  source: "books",
  bookAccountId: null,
  needsRate: false,
  note: null,
  balance: null,
  balanceAsOf: null,
  balanceFrom: null,
  consolidated: false,
  coveredBy: null,
  planAccountId: null,
  planBalanceFrom: null,
  credit: 0,
  ...over,
});
const folded = foldDebts([
  card({
    id: "plan",
    name: "Card plan",
    kind: "other",
    plan: "fixed",
    source: "person",
    rateBp: 0,
    minimum: 0,
    payment: 40_000,
    consolidated: true,
    planBalanceFrom: "covered",
  }),
  card({ id: "a", name: "Card A", balance: 120_000, coveredBy: "plan", rateBp: 2_400 }),
  card({ id: "b", name: "Card B", balance: 80_001, coveredBy: "plan", rateBp: 1_800 }),
  card({ id: "own", name: "Own card", balance: 500_000, minimum: 15_000, rateBp: 2_199 }),
  card({ id: "small", name: "Small card", balance: 30_000, minimum: 3_000, rateBp: 1_500 }),
]).debts.map(toPlanDebt);

const FIXTURES: Record<string, PlanInput> = {
  "three pool debts, 24 months set by hand, a fund, a fixed loan, a share of sales": base({
    debts: THREE_POOL,
    emergency: { target: 1_500_000, current: 200_000, splitPct: 30, monthly: 0 },
    overrides: handSet("2026-12", 24, 150_000),
  }),
  "the same with nothing set by hand": base({
    debts: THREE_POOL,
    emergency: { target: 1_500_000, current: 200_000, splitPct: 30, monthly: 0 },
  }),
  "a total set by hand below the minimums for a while": base({
    debts: THREE_POOL,
    overrides: handSet("2027-02", 6, 10_000),
    emergency: { target: 300_000, current: 0, splitPct: 0, monthly: 20_000 },
  }),
  "a consolidated plan beside cards of its own": base({
    debts: [...folded, debt({ id: "gone", balance: 0, payment: 30_000, stillPaying: true })],
    emergency: { target: 200_000, current: 0, splitPct: 50, monthly: 0 },
  }),
  "a debt paid off early in the plan, one already paid off": base({
    debts: [
      debt({ id: "tiny", name: "Store card", balance: 9_000, rateBp: 2_999, minimum: 4_000 }),
      debt({ id: "big", name: "Equipment loan", balance: 2_400_000, rateBp: 900, minimum: 60_000 }),
      debt({
        id: "was",
        name: "Paid card",
        balance: 0,
        minimum: 5_000,
        payment: 12_000,
        stillPaying: true,
      }),
    ],
    emergency: { target: 100_000, current: 100_000, splitPct: 20, monthly: 0 },
  }),
};

const words = {
  monthWords: (m: string) => m,
  money: (c: number) => `$${(c / 100).toFixed(2)}`,
};

describe.each(Object.entries(FIXTURES))("one plan everywhere: %s", (_, input) => {
  for (const from of ["recommended", "person"] as const) {
    const strategy: Strategy = from === "person" ? "snowball" : "avalanche";
    const followed = followOrder({ ...input, hybridThreshold: 100_000 }, { from, strategy });
    const plan = followed.result.chosen;

    it(`(${from}) names the same debt-free month in every place`, () => {
      expect(plan.capped).toBe(false);
      const headline = plan.payoffMonth;
      expect(headline).not.toBeNull();

      // The last milestone.
      const stones = milestones(plan);
      expect(stones.at(-1)!.month).toBe(headline);
      expect(stones).toHaveLength(plan.debts.length);

      // The by-debt cards' latest payoff.
      const cards = debtCards(plan);
      expect(
        cards
          .map((c) => c.payoffMonth)
          .sort()
          .at(-1),
      ).toBe(headline);

      // The month-by-month table: its first month with nothing owed, within the rows it shows.
      const table = plan.months.slice(0, scheduleLength(plan.months, true));
      expect(table.find((m) => m.total <= 0)?.month).toBe(headline);
      expect(table.findIndex((m) => m.total <= 0)).toBe(plan.debtFreeIndex);

      // The chart: the total's payoff, every line's payoff and its legend words.
      const projection = payoffProjection({
        run: plan,
        fundTarget: input.emergency.target,
        ...words,
      });
      const total = projection.series.find((s) => s.kind === "total")!;
      expect(total.payoff).toBe(headline);
      const debtLines = projection.series.filter((s) => s.kind === "debt");
      expect(
        debtLines
          .map((s) => s.payoff)
          .sort()
          .at(-1),
      ).toBe(headline);
      const chart = payoffChart(projection, {
        ...words,
        axisMoney: words.money,
        monthLabel: (m) => m,
        monthLong: (m) => m,
      });
      const payoffs = planPayoffs(
        plan,
        plan.debts.map((d) => d.id),
      );
      for (const line of chart.lines.filter((l) => l.kind === "debt")) {
        expect(line.words).toBe(`Paid off ${payoffs.get(line.id)}`);
      }
      // Each milestone is the chart's month for that debt.
      for (const stone of stones) expect(payoffs.get(stone.id)).toBe(stone.month);

      // After the debt and the what-if's baseline.
      expect(afterDebt({ debts: [], complete: [], compareMonths: 3, run: plan }).month).toBe(
        headline,
      );
      const baseline = whatIfFigures(
        { ...input, strategy: followed.strategy, hybridThreshold: 100_000 },
        { debts: [] },
      ).now;
      expect(baseline.payoffMonth).toBe(headline);
      expect(baseline.interest).toBe(plan.totalInterest);
      for (const p of baseline.payoffs) expect(p.month).toBe(payoffs.get(p.id));
    });

    it(`(${from}) adds the interest up the same way everywhere`, () => {
      const perDebt = Object.values(plan.interestByDebt).reduce((s, v) => s + v, 0);
      const column = plan.months.reduce((s, m) => s + m.interest, 0);
      const cards = debtCards(plan).reduce((s, c) => s + c.interest, 0);
      expect(perDebt).toBe(plan.totalInterest);
      expect(column).toBe(plan.totalInterest);
      expect(cards).toBe(plan.totalInterest);
      // Every month's columns add up: minimums + extra = for debts; all paid = for debts + others.
      for (const m of plan.months) {
        expect(m.minimums + m.extra).toBe(m.forDebts);
        expect(m.forDebts + m.others).toBe(m.paid);
        expect(m.rows.reduce((s, r) => s + r.totalPaid, 0)).toBe(m.paid);
      }
      expect(plan.months.reduce((s, m) => s + m.paid, 0)).toBe(plan.totalPaid);
      // The budget reads the same payments.
      const planned = plannedPayments(plan.months);
      const first = plan.months[0];
      expect([...planned.values()].reduce((s, per) => s + (per.get(first.month) ?? 0), 0)).toBe(
        first.paid,
      );
    });

    it(`(${from}) shows the plan's own figures on the card marked "Your plan"`, () => {
      const card = followed.result.runs[followed.strategy];
      expect(card).toBe(plan);
      expect(card.payoffMonth).toBe(plan.payoffMonth);
      expect(card.totalInterest).toBe(plan.totalInterest);
      expect(card.totalPaid).toBe(plan.totalPaid);
      // And every other card is the same schedule in its own order.
      for (const s of STRATEGIES) {
        expect(followed.result.runs[s].strategy).toBe(s);
        expect(followed.result.runs[s].months[0].minimums).toBe(plan.months[0].minimums);
      }
    });
  }
});

describe("the hand-set months in the disagreeing setup", () => {
  it("pay the minimums and send the rest of the total as extra", () => {
    const input =
      FIXTURES["three pool debts, 24 months set by hand, a fund, a fixed loan, a share of sales"];
    const plan = followOrder(
      { ...input, hybridThreshold: 100_000 },
      { from: "person", strategy: "custom" },
    ).result.chosen;
    const first = plan.months[0];
    // 270.00 + 135.00 + the line's 360.00 (above its 1.8% of 18,000.00, 324.00) = 765.00.
    expect(first.minimums).toBe(27_000 + 13_500 + 36_000);
    expect(first).toMatchObject({ setTotal: 150_000, forDebts: 150_000, short: false });
    expect(first.extra).toBe(150_000 - first.minimums);
    expect(first.targetId).toBe("c1");
  });
});
