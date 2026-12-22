import { describe, expect, it } from "vitest";
import {
  balanceCheck,
  lineTrends,
  monthFromWords,
  parseBalanceSettings,
  verdictFor,
} from "./balance";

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

describe("monthFromWords", () => {
  it("reads a month and year written out or as YYYY-MM", () => {
    expect(monthFromWords("April 2026")).toBe("2026-04");
    expect(monthFromWords("sept. 2025")).toBe("2025-09");
    expect(monthFromWords("2026-11")).toBe("2026-11");
    expect(monthFromWords("spring")).toBeNull();
  });

  it("fills the month in from the words of a snapshot saved before it was asked", () => {
    expect(parseBalanceSettings({ tracked: "April 2026" }).month).toBe("2026-04");
  });
});

describe("lineTrends", () => {
  it("compares each line's share in the earlier and later half of the months", () => {
    const trends = lineTrends({
      a: [80, 80, 80, 90, 90, 90],
      b: [10, 10, 10, 9, 9, 9],
      c: [10, 10, 10, 1, 1, 1],
    });
    expect(trends.get("a")!.direction).toBe("steady");
    expect(trends.get("c")!.direction).toBe("shrinking");
    expect(trends.get("c")!.earlier).toBeCloseTo(0.1, 5);
    expect(trends.get("c")!.later).toBeCloseTo(0.01, 5);
  });

  it("needs four months", () => {
    expect(lineTrends({ a: [1, 2, 3] }).size).toBe(0);
  });
});

describe("findings in words", () => {
  const hoursOnly = parseBalanceSettings({
    tracked: "April 2026",
    days: 30,
    hours: { products: 42, classes: 34, commissions: 24 },
  });

  it("says how far apart an hour is, and what matching time to revenue frees up", () => {
    const check = balanceCheck(lines, hoursOnly, 360);
    const [first, ...rest] = check.insights;
    expect(first).toMatch(
      /^An hour on Products brings in about \$911 of revenue; an hour on Commissions about \$70, roughly 13 times less\.$/,
    );
    const freed = rest.find((s) => s.startsWith("If Commissions"));
    expect(freed).toMatch(/about 4 hours a month instead of 24 hours, freeing about 20 hours\.$/);
    expect(rest).toContain(
      "Together, Classes and Commissions take 58% of your time for 16.3% of revenue.",
    );
    expect(rest.some((s) => s.startsWith("If Classes"))).toBe(true);
  });

  it("flags a tracked month that wasn't a usual one", () => {
    const check = balanceCheck(lines, hoursOnly, 360, {
      monthRevenueCents: { products: 3_800_000, classes: 200_000, commissions: 50_000 },
    });
    expect(check.hasMonth).toBe(true);
    expect(check.rows[1].monthPerHourCents).toBe(Math.round(200_000 / 34));
    expect(
      check.insights.some((s) => s.startsWith("Classes brought in less than usual in April 2026")),
    ).toBe(true);
  });

  it("weighs floor space like time, and names a line heading somewhere", () => {
    const check = balanceCheck(
      lines,
      parseBalanceSettings({ space: { products: 600, classes: 300, commissions: 900 } }),
      360,
      {
        months: {
          products: [8, 8, 8, 9, 9, 9],
          classes: [1, 1, 1, 1, 1, 1],
          commissions: [1, 1, 1, 0.1, 0.1, 0.1],
        },
      },
    );
    expect(check.rows[2].spaceShare).toBe(0.5);
    expect(check.rows[2].verdict).toBe("heavy");
    expect(check.insights).toContain(
      "Commissions uses 50% of the floor space for 3.7% of revenue, so about 50% of what the space costs (rent, power, heat) goes to it.",
    );
    expect(check.insights.some((s) => s.startsWith("Commissions is shrinking"))).toBe(true);
  });
});
