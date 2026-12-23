import { describe, expect, it } from "vitest";
import {
  dearestDebt,
  itemReturn,
  percentFromBp,
  stockOrDebt,
  type ReturnItem,
} from "./stock-or-debt";

const item = (over: Partial<ReturnItem> = {}): ReturnItem => ({
  id: "a",
  name: "Yarn",
  unitsPerDay: 2,
  priceCents: 2000,
  costCents: 1000,
  onHand: 20,
  onOrder: 0,
  coverageDays: 30,
  reviewBufferDays: 7,
  safetyUnits: 0,
  smallestBuy: 1,
  health: "healthy",
  excessUnits: 0,
  isDeadStock: false,
  suggestedQty: 0,
  due: false,
  topSeller: false,
  ...over,
});

const debt = (name: string, rateBp: number, balance = 100_000, needsRate = false) => ({
  name,
  rateBp,
  needsRate,
  balance,
  status: "active",
});

describe("itemReturn", () => {
  it("works the yearly return out from the margin and the days a unit sits", () => {
    // One buy is 30 days; on average 15 of them plus the 7-day buffer: 22 days.
    // Margin 100% of cost, 365 / 22 times a year.
    const r = itemReturn(item(), 2500);
    expect(r.daysHeld).toBe(22);
    expect(r.returnBp).toBe(Math.round((365 / 22) * 10_000));
    expect(r.verdict).toBe("worth");
    expect(r.weeklyMarginCents).toBe(1000 * 2 * 7);
    expect(r.monthlyBuyCents).toBe(1000 * 2 * 30);
  });

  it("counts a whole case when it lasts longer than the cover", () => {
    // 0.1 a day, a case of 100: one buy lasts 1,000 days.
    // A 20% margin on cost comes back 365 / 507 times a year: about 14%.
    const r = itemReturn(item({ unitsPerDay: 0.1, smallestBuy: 100, priceCents: 1200 }), 2500);
    expect(r.daysHeld).toBe(507);
    expect(r.returnBp).toBe(Math.round(0.2 * (365 / 507) * 10_000));
    expect(r.verdict).toBe("below");
  });

  it("protects top sellers that beat the debt rate", () => {
    expect(itemReturn(item({ topSeller: true }), 2500).verdict).toBe("protect");
    expect(itemReturn(item({ topSeller: true, priceCents: 1001 }), 2500).verdict).toBe("below");
  });

  it("says what's missing instead of guessing", () => {
    expect(itemReturn(item({ costCents: null }), 2500)).toMatchObject({
      verdict: "unknown",
      missing: "No cost yet",
    });
    expect(itemReturn(item({ priceCents: null }), 2500).missing).toBe("No price");
    expect(itemReturn(item({ unitsPerDay: 0 }), 2500).missing).toBe("No recent sales");
  });

  it("counts cash above need from overstock, or all of it once it stopped selling", () => {
    expect(itemReturn(item({ health: "over", excessUnits: 30 }), null).cashAboveNeedCents).toBe(
      30_000,
    );
    expect(
      itemReturn(item({ isDeadStock: true, unitsPerDay: 0, onHand: 12 }), null).cashAboveNeedCents,
    ).toBe(12_000);
  });

  it("with no debt rate, anything that sells at a profit is worth stocking", () => {
    expect(itemReturn(item({ priceCents: 1001 }), null).verdict).toBe("worth");
  });
});

describe("dearestDebt", () => {
  it("takes the highest rate with something owed, and counts those without a rate", () => {
    const { dearest, withoutRate } = dearestDebt([
      debt("Card", 2499),
      debt("Loan", 900),
      debt("Paid off", 3000, 0),
      debt("New", 0, 5000, true),
      { ...debt("Paused", 4000), status: "paused" },
    ]);
    expect(dearest).toEqual({ name: "Card", rateBp: 2499, balanceCents: 100_000 });
    expect(withoutRate).toBe(1);
  });

  it("is null with no rated debt", () => {
    expect(dearestDebt([debt("New", 0, 5000, true)]).dearest).toBeNull();
  });
});

describe("stockOrDebt", () => {
  it("splits the month's buying and lists what to order first", () => {
    const result = stockOrDebt(
      [
        item({ id: "slow", name: "Slow", unitsPerDay: 0.1, smallestBuy: 100, priceCents: 1200 }),
        item({
          id: "out",
          name: "Best seller",
          topSeller: true,
          health: "out",
          suggestedQty: 60,
          due: true,
          onHand: 0,
        }),
        item({
          id: "low",
          name: "Low",
          health: "under",
          suggestedQty: 40,
          due: true,
          unitsPerDay: 1,
        }),
        item({ id: "over", name: "Over", health: "over", excessUnits: 50 }),
        item({ id: "nocost", name: "No cost", costCents: null }),
        item({
          id: "coming",
          name: "On its way",
          health: "out",
          onHand: 0,
          onOrder: 78,
          suggestedQty: 0,
        }),
        // Out on the shelf, 78 coming, a suggestion for the next order, but
        // its reorder date is weeks away: not "order first" yet.
        item({
          id: "later",
          name: "Later",
          health: "out",
          onHand: -1,
          onOrder: 78,
          suggestedQty: 12,
          due: false,
        }),
      ],
      [debt("Card", 2500)],
    );
    expect(result.items.map((i) => i.id)).toEqual([
      "out",
      "later",
      "coming",
      "over",
      "low",
      "slow",
      "nocost",
    ]);
    expect(result.monthlyBudgetCents).toBe(60_000 + 60_000 + 60_000 + 60_000 + 30_000);
    expect(result.monthlyBelowCents).toBe(3_000);
    expect(result.orderFirst.map((i) => i.id)).toEqual(["out", "low"]);
    expect(result.orderFirstCents).toBe(60_000 + 40_000);
    expect(result.weeklyLostCents).toBe(14_000);
    expect(result.cashToFreeCents).toBe(50_000);
    // Out, but 78 on their way cover it: listed apart, never ordered again.
    expect(result.coming.map((i) => i.id)).toEqual(["later", "coming"]);
    expect(result.onOrderCents).toBe(156_000);
  });
});

describe("percentFromBp", () => {
  it("reads basis points as a percent", () => {
    expect(percentFromBp(2499)).toBe("25%");
    expect(percentFromBp(899)).toBe("9.0%");
    expect(percentFromBp(950)).toBe("9.5%");
    expect(percentFromBp(165_909)).toBe("1,659%");
  });
});
