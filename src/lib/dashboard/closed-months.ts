import { splitCents, type BooksExtra, type ClosedMonths } from "./lines";

export { BOOKS_EXTRA, CLOSED_MONTHS, type BooksExtra, type ClosedMonths } from "./lines";

/**
 * "The books are the master number for closed months" (revenue setting
 * `closed_months`). Pure, whole cents.
 *
 * With `shop` (the default) nothing changes: revenue is the shop's sales,
 * with the books' paid invoices and other income beside them where the
 * revenue setting counts them.
 *
 * With `books`, every COMPLETE month (in the workspace's timezone) that the
 * books have a profit and loss for, and that the range covers whole, takes
 * its revenue from the books: the month's income (Total Income, above the
 * operating line). The month in progress, any month the books don't have,
 * and a month the range only covers part of stay on the shop's figure.
 *
 * How a books month is shared among the business lines, in this order
 * (the precedence, so nothing is counted twice):
 *   1. Paid invoices in a line (by a person's choice for the invoice, its
 *      customer's default or its income account: `decideInvoice`) go to
 *      that line. They are inside the books' income already, so they are
 *      carved out of it, never added on top.
 *   2. The rest of the books' income is shared among the lines in the
 *      proportions the shop's own sales fell into them that month
 *      (`splitCents`, so the shares add up to the cent). The shop knows
 *      product from workshop; the books know the total.
 *   3. With no shop sales that month to share by (or no lines set up), the
 *      rest is "Other revenue from your books", beside the lines.
 *
 * The EXTRA: where the rest is more than the shop's sales in the lines that
 * month (the books took in more than the shop and the line-pointed invoices
 * explain), the revenue setting `books_extra` says where the difference goes:
 *   - `share` (the default): step 2 as written; every line scales up by the
 *     shop's split, so the extra lands in the shop's proportions.
 *   - `line`: each line takes exactly the shop's own sales and the extra
 *     goes to the one chosen line (also when the shop sold nothing).
 *   - `beside`: each line takes exactly the shop's own sales and the extra
 *     is its own amount beside the lines ("From your books, not through your
 *     shop"; also when the shop sold nothing).
 *   A chosen line that is no longer one of the lines falls back to `beside`
 *   (`extraRule`, `fallback`), so nothing is lost or put in a line by guesswork.
 * LESS than the shop (refunds booked in another month, deposits the books
 * hold back): the same for every choice. There is no extra; the rest is
 * shared by the shop's split, so every line scales DOWN together and the
 * month still adds up to the books' income. If line-pointed invoices alone
 * are more than the books' income, they still count whole and nothing else
 * is shared (the month is then a little above the books' income; invoices
 * are inside the income, so this only happens when the books disagree with
 * themselves).
 * Invoices the shop already counted, left out, or not sorted yet are inside
 * the books' income too and are never added again.
 * The books' OTHER income (below the operating line) is not in the month's
 * income at all: it still follows the "other income" switch, in a line or
 * beside them, in every month alike.
 */

/** What one month brings, before deciding where its revenue comes from. */
export type MonthFacts = {
  /** `YYYY-MM`. */
  month: string;
  /** The shop's revenue that month under the workspace's figure. */
  shop: number;
  /** The shop's revenue per line that month (lines with none may be missing). */
  shopLines: ReadonlyMap<string, number>;
  /** Paid invoices pointed at a line, per line, that month (only when invoices are counted). */
  invoiceLines: ReadonlyMap<string, number>;
  /** The books' income for the month; null when it doesn't come from the books. */
  books: number | null;
};

export type MonthFigure = {
  month: string;
  source: "books" | "shop";
  /** The shop's part: its sales in a shop month, nothing in a books month. */
  shop: number;
  /** The books' part: the month's income in a books month; placed invoices in a shop month. */
  books: number;
  /** shop + books: the month's revenue. */
  total: number;
  /** Per line; every line id present. */
  byLine: Map<string, number>;
  /**
   * Revenue in no line: a books month with no shop sales (or no lines) to
   * share it by, plus the extra under `beside` (which is `extraBeside`).
   */
  unplaced: number;
  /** The books' income above the shop's sales in the lines and the placed invoices; 0 in a shop month. */
  extra: number;
  /** The part of `unplaced` that is the extra, set beside the lines (`beside`, or a lost line). */
  extraBeside: number;
};

/** Where a books month's extra goes, as the revenue setting says (`books_extra`). */
export type ExtraRule = { to: BooksExtra; line: string | null };

export const SHARE_EXTRA: ExtraRule = { to: "share", line: null };

/** The rule actually applied: a chosen line that is gone falls back to beside the lines. */
export function extraRule(
  rule: ExtraRule,
  lineIds: readonly string[],
): ExtraRule & { fallback: boolean } {
  if (rule.to === "line" && (!rule.line || !lineIds.includes(rule.line))) {
    return { to: "beside", line: null, fallback: true };
  }
  return { to: rule.to, line: rule.to === "line" ? rule.line : null, fallback: false };
}

/** Which of the range's months come from the books. */
export function booksMonths(input: {
  closed: ClosedMonths;
  /** The months the range covers whole, `YYYY-MM`. */
  whole: readonly string[];
  /** The month in progress, `YYYY-MM`. */
  current: string;
  /** The books' income per month, where the books have a profit and loss. */
  income: ReadonlyMap<string, number>;
}): Set<string> {
  if (input.closed !== "books") return new Set();
  return new Set(input.whole.filter((m) => m < input.current && input.income.has(m)));
}

const add = (map: Map<string, number>, key: string, cents: number) =>
  map.set(key, (map.get(key) ?? 0) + cents);

/** One month's revenue and its lines, from the books or from the shop (see the rules above). */
export function monthFigure(
  facts: MonthFacts,
  lineIds: readonly string[],
  rule: ExtraRule = SHARE_EXTRA,
): MonthFigure {
  const byLine = new Map(lineIds.map((id) => [id, 0]));
  const known = new Set(lineIds);
  const placed = lineIds.reduce((sum, id) => sum + (facts.invoiceLines.get(id) ?? 0), 0);
  for (const id of lineIds) add(byLine, id, facts.invoiceLines.get(id) ?? 0);

  if (facts.books === null) {
    for (const [id, cents] of facts.shopLines) if (known.has(id)) add(byLine, id, cents);
    return {
      month: facts.month,
      source: "shop",
      shop: facts.shop,
      books: placed,
      total: facts.shop + placed,
      byLine,
      unplaced: 0,
      extra: 0,
      extraBeside: 0,
    };
  }

  // The books' income less what invoices already put in a line (never below nothing).
  const rest = Math.max(0, facts.books - placed);
  const weights = lineIds.map((id) => Math.max(0, facts.shopLines.get(id) ?? 0));
  const shopInLines = weights.reduce((a, b) => a + b, 0);
  const shareable = lineIds.length > 0 && shopInLines > 0;
  const extra = lineIds.length > 0 ? Math.max(0, rest - shopInLines) : rest;
  const applied = extraRule(rule, lineIds);
  let unplaced = 0;
  let extraBeside = 0;
  if (lineIds.length === 0) {
    unplaced = rest;
  } else if (applied.to === "share") {
    if (shareable) splitCents(rest, weights).forEach((cents, i) => add(byLine, lineIds[i], cents));
    else unplaced = rest;
  } else {
    // Each line keeps the shop's own sales (scaled down only when the books
    // hold less); the extra goes to the chosen line or beside them.
    const kept = rest - extra;
    if (kept > 0) splitCents(kept, weights).forEach((cents, i) => add(byLine, lineIds[i], cents));
    if (applied.to === "line" && applied.line) add(byLine, applied.line, extra);
    else unplaced = extraBeside = extra;
  }
  return {
    month: facts.month,
    source: "books",
    shop: 0,
    books: placed + rest,
    total: placed + rest,
    byLine,
    unplaced,
    extra,
    extraBeside,
  };
}

export type RangeRevenue = {
  months: MonthFigure[];
  /** Every month added up. */
  total: number;
  shop: number;
  books: number;
  byLine: Map<string, number>;
  unplaced: number;
  /** The books months' extra, added up, and how much of it sits beside the lines. */
  extra: number;
  extraBeside: number;
  /** Where the extra went: the rule as applied (a lost line reads beside, with `fallback`). */
  extraTo: ExtraRule & { fallback: boolean };
  /** The months from the books, and the ones on the shop's figure, in order. */
  fromBooks: string[];
  fromShop: string[];
};

/** A range's months worked out and added up: the total is the months' sum and the lines' sum. */
export function rangeRevenue(
  facts: readonly MonthFacts[],
  lineIds: readonly string[],
  rule: ExtraRule = SHARE_EXTRA,
): RangeRevenue {
  const months = facts.map((f) => monthFigure(f, lineIds, rule));
  const byLine = new Map(lineIds.map((id) => [id, 0]));
  for (const m of months) for (const [id, cents] of m.byLine) add(byLine, id, cents);
  const sum = (pick: (m: MonthFigure) => number) => months.reduce((s, m) => s + pick(m), 0);
  return {
    months,
    total: sum((m) => m.total),
    shop: sum((m) => m.shop),
    books: sum((m) => m.books),
    byLine,
    unplaced: sum((m) => m.unplaced),
    extra: sum((m) => m.extra),
    extraBeside: sum((m) => m.extraBeside),
    extraTo: extraRule(rule, lineIds),
    fromBooks: months.filter((m) => m.source === "books").map((m) => m.month),
    fromShop: months.filter((m) => m.source === "shop").map((m) => m.month),
  };
}

/**
 * The plain note for a range that mixes the two: "October and November are
 * from your books; December so far is your shop's sales." Null when every
 * month comes from the same place.
 */
export function mixNote(
  fromBooks: readonly string[],
  fromShop: readonly string[],
  monthWords: (month: string) => string,
  current: string,
): string | null {
  if (fromBooks.length === 0 || fromShop.length === 0) return null;
  const list = (months: readonly string[]) => {
    const names = months.map((m) => (m === current ? `${monthWords(m)} so far` : monthWords(m)));
    if (names.length <= 3) {
      return names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
    }
    return `${names[0]} to ${names.at(-1)}`;
  };
  const shopWords = fromShop.length === 1 ? "is your shop's sales" : "are your shop's sales";
  const bookWords = fromBooks.length === 1 ? "is from your books" : "are from your books";
  return `${list(fromBooks)} ${bookWords}; ${list(fromShop)} ${shopWords}.`;
}

/** The beside-the-lines amount for the extra, in words a person reads on the charts. */
export const EXTRA_BESIDE_NAME = "From your books, not through your shop";

/**
 * One line for the Money page's note, where a range has books months whose
 * income was more than the shop's sales: how much more, and where it went.
 * Null when there was no extra or there are no lines to speak of.
 */
export function extraNote(
  range: Pick<RangeRevenue, "extra" | "extraTo" | "fromBooks">,
  lineName: (id: string) => string | null,
  money: (cents: number) => string,
  hasLines: boolean,
): string | null {
  if (!hasLines || range.extra <= 0 || range.fromBooks.length === 0) return null;
  const head = `Your books took in ${money(range.extra)} more than your shop's sales ${
    range.fromBooks.length === 1 ? "that month" : "in those months"
  }`;
  const to = range.extraTo;
  if (to.to === "share") return `${head}; it's shared among your lines as your shop's sales were.`;
  const name = to.to === "line" && to.line ? lineName(to.line) : null;
  if (name) return `${head}; it all went to ${name}.`;
  if (to.fallback) {
    return `${head}. The line you chose for it is gone, so it's shown beside your lines until you choose again.`;
  }
  return `${head}; it's shown beside your lines, from your books, not through your shop.`;
}
