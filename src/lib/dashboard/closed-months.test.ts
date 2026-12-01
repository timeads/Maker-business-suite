import { describe, expect, it } from "vitest";
import {
  booksMonths,
  extraNote,
  extraRule,
  mixNote,
  monthFigure,
  rangeRevenue,
  type ExtraRule,
  type MonthFacts,
} from "./closed-months";
import { parseRevenueSettings, revenueSettingsSchema } from "./lines";

// Made-up figures in whole cents: nothing here is a real business's.
const LINES = ["goods", "classes"];
const facts = (
  month: string,
  shop: Record<string, number>,
  books: number | null,
  invoices: Record<string, number> = {},
): MonthFacts => ({
  month,
  shop: Object.values(shop).reduce((a, b) => a + b, 0),
  shopLines: new Map(Object.entries(shop)),
  invoiceLines: new Map(Object.entries(invoices)),
  books,
});

describe("closed months from the books", () => {
  it("defaults to the shop, so nothing changes until a person switches it", () => {
    expect(parseRevenueSettings({ version: 1 }).closed_months).toBe("shop");
    expect(parseRevenueSettings({ version: 1, closed_months: "books" }).closed_months).toBe(
      "books",
    );
    expect(
      booksMonths({
        closed: "shop",
        whole: ["2026-09"],
        current: "2026-11",
        income: new Map([["2026-09", 100]]),
      }).size,
    ).toBe(0);
  });

  it("takes only complete, whole months the books have", () => {
    const picked = booksMonths({
      closed: "books",
      whole: ["2026-08", "2026-09", "2026-10", "2026-11"],
      current: "2026-11",
      income: new Map([
        ["2026-08", 1],
        ["2026-10", 1],
        ["2026-11", 1],
      ]),
    });
    // September isn't in the books; November is still going.
    expect([...picked]).toEqual(["2026-08", "2026-10"]);
  });

  it("shares a books month by the shop's own split, to the cent", () => {
    const m = monthFigure(facts("2026-10", { goods: 6000, classes: 3000 }, 10001), LINES);
    expect(m.source).toBe("books");
    expect(m.total).toBe(10001);
    expect([...m.byLine.values()].reduce((a, b) => a + b, 0)).toBe(10001);
    expect(m.byLine.get("goods")).toBe(6667);
    expect(m.byLine.get("classes")).toBe(3334);
    expect(m.unplaced).toBe(0);
  });

  it("puts invoices pointed at a line first, out of the books' income, never on top", () => {
    const m = monthFigure(
      facts("2026-10", { goods: 5000, classes: 5000 }, 20000, { classes: 4000 }),
      LINES,
    );
    expect(m.total).toBe(20000);
    expect(m.byLine.get("classes")).toBe(4000 + 8000);
    expect(m.byLine.get("goods")).toBe(8000);
  });

  it("keeps a books month whose shop sold nothing beside the lines", () => {
    const m = monthFigure(facts("2026-10", {}, 7000), LINES);
    expect(m.unplaced).toBe(7000);
    expect(m.total).toBe(7000);
    expect([...m.byLine.values()]).toEqual([0, 0]);
  });

  it("leaves a shop month as before: the shop's sales plus invoices in their lines", () => {
    const m = monthFigure(facts("2026-11", { goods: 900 }, null, { classes: 100 }), LINES);
    expect(m).toMatchObject({ source: "shop", shop: 900, books: 100, total: 1000, unplaced: 0 });
    expect(Object.fromEntries(m.byLine)).toEqual({ goods: 900, classes: 100 });
  });

  it("adds a range up so the total is the months' sum and the lines' sum", () => {
    const all = [
      facts("2026-09", { goods: 1234, classes: 777 }, 3333, { goods: 100 }),
      facts("2026-10", {}, 4000),
      facts("2026-11", { goods: 501, classes: 499 }, null, { classes: 50 }),
    ];
    const r = rangeRevenue(all, LINES);
    const lines = [...r.byLine.values()].reduce((a, b) => a + b, 0);
    expect(r.total).toBe(r.months.reduce((s, m) => s + m.total, 0));
    expect(r.total).toBe(lines + r.unplaced);
    expect(r.total).toBe(r.shop + r.books);
    expect(r.total).toBe(3333 + 4000 + 1000 + 50);
    expect(r.fromBooks).toEqual(["2026-09", "2026-10"]);
    expect(r.fromShop).toEqual(["2026-11"]);
  });

  it("says when a range mixes the books and the shop", () => {
    const words = (m: string) =>
      ({ "2026-09": "September", "2026-10": "October", "2026-11": "November" })[m] ?? m;
    expect(mixNote(["2026-09", "2026-10"], ["2026-11"], words, "2026-11")).toBe(
      "September and October are from your books; November so far is your shop's sales.",
    );
    expect(mixNote(["2026-09"], [], words, "2026-11")).toBeNull();
    expect(mixNote([], ["2026-11"], words, "2026-11")).toBeNull();
  });
});

describe("where the books' extra goes", () => {
  const SHARE: ExtraRule = { to: "share", line: null };
  const TO_GOODS: ExtraRule = { to: "line", line: "goods" };
  const BESIDE: ExtraRule = { to: "beside", line: null };
  const RULES = [SHARE, TO_GOODS, BESIDE];
  const linesSum = (m: { byLine: Map<string, number> }) =>
    [...m.byLine.values()].reduce((a, b) => a + b, 0);

  it("defaults to sharing, so nothing changes until a person chooses", () => {
    const settings = parseRevenueSettings({ version: 1, closed_months: "books" });
    expect(settings.books_extra).toBe("share");
    expect(settings.books_extra_line).toBeNull();
    // Sharing is exactly what a books month did before the setting.
    const f = facts("2026-10", { goods: 2700, classes: 700 }, 4600, { classes: 50 });
    expect(monthFigure(f, LINES, SHARE)).toEqual(monthFigure(f, LINES));
  });

  it("checks the chosen line is one of the lines", () => {
    const base = {
      version: 1,
      closed_months: "books",
      lines: [
        { id: "goods", name: "Goods" },
        { id: "classes", name: "Classes" },
      ],
      default_line: "goods",
    };
    expect(revenueSettingsSchema.safeParse({ ...base, books_extra: "line" }).success).toBe(false);
    expect(
      revenueSettingsSchema.safeParse({ ...base, books_extra: "line", books_extra_line: "nope" })
        .success,
    ).toBe(false);
    expect(
      revenueSettingsSchema.safeParse({ ...base, books_extra: "line", books_extra_line: "goods" })
        .success,
    ).toBe(true);
    expect(revenueSettingsSchema.safeParse({ ...base, books_extra: "beside" }).success).toBe(true);
    expect(revenueSettingsSchema.safeParse({ ...base, books_extra: "most" }).success).toBe(false);
  });

  // The worked example: the shop sold 3,000 (2,000 goods, 1,000 classes), an
  // invoice put 500 in classes, and the books took in 5,000. The extra is
  // 5,000 − 500 − 3,000 = 1,500.
  const example = facts("2026-10", { goods: 200000, classes: 100000 }, 500000, { classes: 50000 });

  it("shares the extra by the shop's split", () => {
    const m = monthFigure(example, LINES, SHARE);
    expect(m.extra).toBe(150000);
    expect(Object.fromEntries(m.byLine)).toEqual({ goods: 300000, classes: 50000 + 150000 });
    expect(m.unplaced).toBe(0);
  });

  it("puts the whole extra in the chosen line, each line keeping the shop's own sales", () => {
    const m = monthFigure(example, LINES, TO_GOODS);
    expect(Object.fromEntries(m.byLine)).toEqual({ goods: 200000 + 150000, classes: 150000 });
    expect(m).toMatchObject({ total: 500000, unplaced: 0, extra: 150000, extraBeside: 0 });
  });

  it("sets the extra beside the lines, each line keeping the shop's own sales", () => {
    const m = monthFigure(example, LINES, BESIDE);
    expect(Object.fromEntries(m.byLine)).toEqual({ goods: 200000, classes: 150000 });
    expect(m).toMatchObject({
      total: 500000,
      unplaced: 150000,
      extra: 150000,
      extraBeside: 150000,
    });
  });

  it("falls back to beside the lines when the chosen line is gone", () => {
    const gone: ExtraRule = { to: "line", line: "wholesale" };
    expect(extraRule(gone, LINES)).toEqual({ to: "beside", line: null, fallback: true });
    expect(monthFigure(example, LINES, gone)).toEqual(monthFigure(example, LINES, BESIDE));
    expect(rangeRevenue([example], LINES, gone).extraTo.fallback).toBe(true);
  });

  it("gives a month the shop sold nothing in to the chosen line or beside, all of it", () => {
    const empty = facts("2026-08", {}, 7000);
    expect(monthFigure(empty, LINES, SHARE)).toMatchObject({ unplaced: 7000, extraBeside: 0 });
    const toGoods = monthFigure(empty, LINES, TO_GOODS);
    expect(toGoods).toMatchObject({ unplaced: 0, extra: 7000 });
    expect(toGoods.byLine.get("goods")).toBe(7000);
    expect(monthFigure(empty, LINES, BESIDE)).toMatchObject({ unplaced: 7000, extraBeside: 7000 });
  });

  it("scales every line down by the shop's split when the books hold less, whatever the choice", () => {
    // The shop sold 3,000; the books took in 2,401 (a refund booked the month after).
    const less = facts("2026-10", { goods: 200000, classes: 100000 }, 240100);
    const shared = monthFigure(less, LINES, SHARE);
    expect(Object.fromEntries(shared.byLine)).toEqual({ goods: 160067, classes: 80033 });
    expect(shared.extra).toBe(0);
    for (const rule of RULES) {
      const m = monthFigure(less, LINES, rule);
      expect(m.byLine).toEqual(shared.byLine);
      expect(m).toMatchObject({ total: 240100, unplaced: 0, extra: 0, extraBeside: 0 });
    }
    // Invoices in a line alone more than the books' income: they still count whole.
    const over = monthFigure(
      facts("2026-10", { goods: 100 }, 300, { classes: 500 }),
      LINES,
      BESIDE,
    );
    expect(Object.fromEntries(over.byLine)).toEqual({ goods: 0, classes: 500 });
    expect(over.total).toBe(500);
  });

  it("adds up to the cent under every choice, in a range mixing books and shop months", () => {
    const all = [
      facts("2026-07", {}, 4999),
      facts("2026-08", { goods: 1234, classes: 777 }, 9999, { goods: 101 }),
      facts("2026-09", { goods: 333, classes: 334 }, 501, { classes: 7 }),
      facts("2026-10", { goods: 1, classes: 2 }, 100003),
      facts("2026-11", { goods: 501, classes: 499 }, null, { classes: 50 }),
    ];
    const totals = new Set<number>();
    for (const rule of RULES) {
      const r = rangeRevenue(all, LINES, rule);
      expect(r.total).toBe(r.months.reduce((s, m) => s + m.total, 0));
      expect(r.total).toBe(linesSum(r) + r.unplaced);
      expect(r.total).toBe(r.shop + r.books);
      for (const m of r.months) expect(m.total).toBe(linesSum(m) + m.unplaced);
      expect(r.extraBeside).toBe(rule.to === "beside" ? r.extra : 0);
      totals.add(r.total);
      // The month still on the shop's figure is the same whatever the choice.
      expect(Object.fromEntries(r.months.at(-1)!.byLine)).toEqual({ goods: 501, classes: 549 });
    }
    // The choice moves revenue between the lines, never the total.
    expect([...totals]).toEqual([4999 + 9999 + 501 + 100003 + 1050]);
  });

  it("says where the extra went", () => {
    const money = (cents: number) => `$${(cents / 100).toFixed(0)}`;
    const name = (id: string) => (id === "goods" ? "Goods" : null);
    const say = (rule: ExtraRule) =>
      extraNote(rangeRevenue([example], LINES, rule), name, money, true);
    expect(say(SHARE)).toBe(
      "Your books took in $1500 more than your shop's sales that month; it's shared among your lines as your shop's sales were.",
    );
    expect(say(TO_GOODS)).toMatch(/; it all went to Goods\.$/);
    expect(say(BESIDE)).toMatch(/shown beside your lines, from your books, not through your shop/);
    expect(say({ to: "line", line: "gone" })).toMatch(/The line you chose for it is gone/);
    const none = rangeRevenue([facts("2026-10", { goods: 100 }, 100)], LINES, BESIDE);
    expect(extraNote(none, name, money, true)).toBeNull();
    expect(extraNote(rangeRevenue([example], LINES, SHARE), name, money, false)).toBeNull();
  });
});
