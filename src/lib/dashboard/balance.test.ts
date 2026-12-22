import { describe, expect, it } from "vitest";
import {
  balanceCheck,
  lineTrends,
  monthFromWords,
  parseBalanceSettings,
  spendingTwoWays,
  verdictFor,
  type SpendExpense,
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

describe("spendingTwoWays", () => {
  const shares = [
    { id: "products", name: "Products", revenueShare: 0.837 },
    { id: "classes", name: "Classes", revenueShare: 0.126 },
    { id: "commissions", name: "Commissions", revenueShare: 0.037 },
  ];
  const ex = (
    account: string,
    cents: number,
    sort: SpendExpense["sort"],
    lineId: string | null = null,
    split: Record<string, number> | null = null,
  ): SpendExpense => ({ accountKey: `n:${account}`, account, cents, sort, lineId, split });
  const settings = parseBalanceSettings({
    hours: { products: 42, classes: 34, commissions: 24 },
    space: { products: 3000, commissions: 1000 },
    shared_by: { "n:Rent": "space" },
    bookings_line: "classes",
  });
  const expenses = [
    ex("Purchases", 800_000, "line", "products"),
    ex("Rug yarn", 50_000, "line", "commissions"),
    ex("Studio rent", 150_500, "line", "classes"),
    ex("Rent", 400_000, "shared"),
    ex("Internet", 10_000, "shared"),
    ex("Phone", 5_000, null),
    ex("Loan payment", 300_000, "set_aside"),
    ex("Boxes", 20_000, "split", null, { products: 75, commissions: 25 }),
  ];

  it("takes clear costs by line, the Bookings budget for its line, and leaves set-aside out", () => {
    const out = spendingTwoWays({ lines: shares, expenses, settings, bookingsCents: 250_000 });
    const by = new Map(out.rows.map((r) => [r.id, r]));
    expect(by.get("products")!.clearCents).toBe(815_000);
    expect(by.get("commissions")!.clearCents).toBe(55_000);
    expect(by.get("classes")!.clearCents).toBe(250_000);
    expect(out.bookingsLeftOutCents).toBe(150_500);
    expect(out.setAsideCents).toBe(300_000);
    expect(out.unsortedCents).toBe(5_000);
  });

  it("shares rent by floor space and the rest by hours, to the cent", () => {
    const out = spendingTwoWays({ lines: shares, expenses, settings, bookingsCents: 250_000 });
    const by = new Map(out.rows.map((r) => [r.id, r]));
    // Rent: 3000/1000 sq ft; internet and phone: 42/34/24 hours.
    expect(by.get("products")!.sharedCents).toBe(300_000 + 6_300);
    expect(by.get("classes")!.sharedCents).toBe(5_100);
    expect(by.get("commissions")!.sharedCents).toBe(100_000 + 3_600);
    const sharedTotal = out.rows.reduce((n, r) => n + r.sharedCents, 0);
    expect(sharedTotal).toBe(415_000);
    expect(out.shared.map((a) => [a.name, a.by])).toEqual([
      ["Rent", "space"],
      ["Internet", "time"],
      ["Phone", "time"],
    ]);
  });

  it("says whether each line reads the same both ways", () => {
    const out = spendingTwoWays({ lines: shares, expenses, settings, bookingsCents: 250_000 });
    const classes = out.rows.find((r) => r.id === "classes")!;
    // 250,000 of 1,120,000 on clear costs: 22.3% against 12.6% of revenue,
    // under the 10-point line; with shared costs, 255,100 of 1,535,000.
    expect(classes.clearShare).toBeCloseTo(0.2232, 3);
    expect(classes.verdictClear).toBe("even");
    expect(classes.verdictWithShared).toBe("even");
    expect(classes.agree).toBe(true);
    const products = out.rows.find((r) => r.id === "products")!;
    expect(products.agree).toBe(true);
    expect(out.insights).toEqual([
      "Every line's spending is about in step with its revenue, whichever way shared costs are split.",
    ]);
  });

  it("calls it too close when the two ways disagree", () => {
    const out = spendingTwoWays({
      lines: shares,
      expenses: [ex("Purchases", 100_000, "line", "products"), ex("Rent", 400_000, "shared")],
      settings: parseBalanceSettings({
        space: { products: 1, commissions: 3 },
        shared_by: { "n:Rent": "space" },
      }),
      bookingsCents: null,
    });
    const commissions = out.rows.find((r) => r.id === "commissions")!;
    expect(commissions.verdictClear).toBe("even");
    expect(commissions.verdictWithShared).toBe("heavy");
    expect(commissions.agree).toBe(false);
    expect(out.insights.some((s) => s.includes("Too close to call"))).toBe(true);
  });

  it("falls back to hours for space costs without floor space, and leaves shared out with neither", () => {
    const hoursOnly = parseBalanceSettings({
      hours: { products: 1, commissions: 1 },
      shared_by: { "n:Rent": "space" },
    });
    const one = spendingTwoWays({
      lines: shares,
      expenses: [ex("Rent", 1_001, "shared")],
      settings: hoursOnly,
      bookingsCents: null,
    });
    expect(one.spaceFellBackToTime).toBe(true);
    expect(one.rows.reduce((n, r) => n + r.sharedCents, 0)).toBe(1_001);
    const none = spendingTwoWays({
      lines: shares,
      expenses: [ex("Rent", 1_000, "shared")],
      settings: DEFAULT,
      bookingsCents: null,
    });
    expect(none.sharedLeftOutCents).toBe(1_000);
  });

  it("uses the books for the bookings line when there's no Bookings budget", () => {
    const out = spendingTwoWays({ lines: shares, expenses, settings, bookingsCents: null });
    expect(out.rows.find((r) => r.id === "classes")!.clearCents).toBe(150_500);
    expect(out.bookingsLeftOutCents).toBe(0);
    expect(out.bookingsCents).toBeNull();
  });
});

const DEFAULT = parseBalanceSettings({});
