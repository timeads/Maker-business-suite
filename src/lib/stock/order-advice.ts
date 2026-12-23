/**
 * Stock or debt, on a draft order (pure, no imports, so the order form can
 * use it as quantities are typed). The figures come from `stockOrDebt` on
 * the server; this only turns them into words beside each line and the
 * order's place in the month's stock budget.
 */

export type AdviceVerdict = "protect" | "worth" | "below" | "unknown";

export type LineAdvice = {
  verdict: AdviceVerdict;
  /** Yearly return on a dollar held, in basis points; null when it can't be told. */
  returnBp: number | null;
  /** Why it can't be told ("No cost yet"), else null. */
  missing: string | null;
  /** Units on other orders already sent and still to arrive. */
  onTheWay: number;
  /** Other draft orders carrying this item: their number and how many. */
  onDrafts: { number: number; qty: number }[];
};

export type OrderBudget = {
  /** The dearest debt with a rate and something owed. */
  debtName: string | null;
  debtBp: number | null;
  /** What a month of sales costs to buy back, for items that earn more than that debt costs. */
  monthlyBudgetCents: number;
  /** Items on orders sent so far this month, at cost. */
  sentThisMonthCents: number;
};

const pct = (bp: number) => {
  const value = bp / 100;
  return `${value >= 10 ? Math.round(value).toLocaleString("en-US") : value.toFixed(1)}%`;
};

const VERDICT_WORDS: Record<AdviceVerdict, string> = {
  protect: "Keep in stock first",
  worth: "Worth stocking",
  below: "Earns less than your debt costs",
  unknown: "Can't tell yet",
};

export type LineWords = {
  badge: string;
  tone: "good" | "open" | "waiting" | "closed";
  /** "Earns about 140% a year on what it costs to keep." */
  detail: string | null;
  /** Said only when it matters as typed. */
  warning: string | null;
  /** "78 already on their way on sent orders." */
  coming: string | null;
  /** "Also on draft order #12 (134)." */
  drafts: string | null;
};

/** The words beside one line, for the quantity typed now. */
export function lineWords(
  advice: LineAdvice,
  qty: number,
  suggested: number,
  budget: Pick<OrderBudget, "debtName" | "debtBp"> | null,
): LineWords {
  const tone =
    advice.verdict === "protect"
      ? "good"
      : advice.verdict === "worth"
        ? "open"
        : advice.verdict === "below"
          ? "waiting"
          : "closed";
  const debt =
    budget?.debtName && budget.debtBp !== null
      ? `${budget.debtName} at ${pct(budget.debtBp)}`
      : null;
  const detail =
    advice.returnBp === null
      ? null
      : `Earns about ${pct(advice.returnBp)} a year on what it costs to keep${
          advice.verdict === "below" && debt ? `, less than ${debt}` : ""
        }.`;
  const over = qty - Math.max(0, suggested);
  const warning =
    advice.verdict === "below" && qty > 0 && over > 0
      ? suggested > 0
        ? `${over} more than suggested: the extra would do more paying down your debt.`
        : "Not needed yet: the money would do more paying down your debt."
      : null;
  const coming =
    advice.onTheWay > 0
      ? `${advice.onTheWay.toLocaleString("en-US")} already on ${advice.onTheWay === 1 ? "its" : "their"} way on sent orders${
          suggested > 0 || qty > 0 ? " (the suggestion already counts them)" : ""
        }.`
      : null;
  const drafts =
    advice.onDrafts.length > 0
      ? `Also on draft ${advice.onDrafts.length === 1 ? "order" : "orders"} ${advice.onDrafts
          .map((d) => `#${d.number} (${d.qty.toLocaleString("en-US")})`)
          .join(", ")}: not counted until sent.`
      : null;
  return {
    badge: advice.missing ?? VERDICT_WORDS[advice.verdict],
    tone,
    detail,
    warning,
    coming,
    drafts,
  };
}

export type BudgetCheck = {
  /** This order and what's already been sent this month. */
  togetherCents: number;
  /** Left of the month's budget after both (below zero when over). */
  leftCents: number;
  over: boolean;
};

/** Where this order would leave the month's stock budget. */
export function budgetCheck(orderCents: number, budget: OrderBudget): BudgetCheck {
  const togetherCents = budget.sentThisMonthCents + Math.max(0, orderCents);
  const leftCents = budget.monthlyBudgetCents - togetherCents;
  return { togetherCents, leftCents, over: leftCents < 0 };
}
