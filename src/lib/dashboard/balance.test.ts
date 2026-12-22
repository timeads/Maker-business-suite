import { describe, expect, it } from "vitest";
import { balanceCheck, parseBalanceSettings, verdictFor } from "./balance";

const lines = [
  { id: "products", name: "Products", revenueCents: 45_898_700 },
  { id: "classes", name: "Classes", revenueCents: 6_934_400 },
  { id: "commissions", name: "Commissions", revenueCents: 2_016_700 },
];

describe("verdictFor", () => {
  it("calls a line heavy only when it is both 10 points and half again over", () => {
    expect(verdictFor(0.04, 0.3)).toBe("heavy");
    expect(verdictFor(0.04, 0.12)).toBe("even"); // under 10 points apart
    expect(verdictFor(0.5, 0.62)).toBe("even"); // 12 points, but not half again
    expect(verdictFor(0.8, 0.4)).toBe("light");
    expect(verdictFor(0.3, null)).toBe("even");
  });
});

describe("balanceCheck", () => {
  const settings = parseBalanceSettings({
    tracked: "May",
    days: 31,
    hours: { products: 60, classes: 30, commissions: 70 },
    spend_cents: { products: 800_000, classes: 100_000, commissions: 1_100_000 },
  });

  it("sets each line's share of time and spending against its share of revenue", () => {
    const check = balanceCheck(lines, settings, 365);
    const [products, classes, commissions] = check.rows;
    expect(check.totalHours).toBe(160);
    expect(products.revenueShare).toBeCloseTo(0.8368, 3);
    expect(commissions.timeShare).toBeCloseTo(70 / 160, 5);
    expect(commissions.spendShare).toBeCloseTo(0.55, 5);
    expect(commissions.verdict).toBe("heavy");
    expect(commissions.sentence).toBe(
      "Commissions takes 43.8% of your time and 55% of your spending but brings in 3.7% of revenue.",
    );
    expect(products.verdict).toBe("light");
    expect(classes.verdict).toBe("even");
    expect(classes.sentence).toBeNull();
  });

  it("puts revenue and the snapshot on the same 30-day footing", () => {
    const [products] = balanceCheck(lines, settings, 365).rows;
    const monthRevenue = (45_898_700 * 30) / 365;
    const monthHours = (60 * 30) / 31;
    expect(products.revenuePerHourCents).toBe(Math.round(monthRevenue / monthHours));
    expect(products.revenuePerDollar).toBeCloseTo(monthRevenue / ((800_000 * 30) / 31), 5);
  });

  it("works with hours alone, and ignores lines that no longer exist", () => {
    const check = balanceCheck(
      lines,
      parseBalanceSettings({ hours: { products: 10, classes: 10, gone: 500 } }),
      30,
    );
    expect(check.hasSpend).toBe(false);
    expect(check.totalHours).toBe(20);
    expect(check.rows[2].timeShare).toBe(0);
    expect(check.rows[0].spendShare).toBeNull();
    expect(check.rows[0].revenuePerDollar).toBeNull();
  });

  it("calls nothing out of balance with no revenue", () => {
    const check = balanceCheck(
      lines.map((l) => ({ ...l, revenueCents: 0 })),
      settings,
      30,
    );
    expect(check.rows.every((r) => r.verdict === "even")).toBe(true);
  });

  it("falls back to an empty snapshot when the stored one doesn't parse", () => {
    expect(parseBalanceSettings({ days: -4 }).hours).toEqual({});
  });
});
