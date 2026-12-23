import { isPlanned, itemName, topSellerIds, type StockRow } from "./plan";

/**
 * Stock or debt (Stock → Stock or debt, owners and admins who see costs):
 * which items earn more on each dollar kept on the shelf than the dearest
 * debt costs, and so how much a month is worth putting into stock before the
 * rest goes to paying debt down. Pure, whole cents; nothing here is stored.
 *
 * The yearly return on a dollar held is the margin on a dollar of cost times
 * how many times a year that dollar comes back: one buy of the item (the
 * cover it's ordered for, else a whole case or its smallest order) lasts so
 * many days, so on average half of it plus the safety stock and the review
 * buffer sit on the shelf. How fast it sells cancels out of that, except
 * where a case or a minimum makes one buy last longer than its cover.
 */

export type Verdict = "protect" | "worth" | "below" | "unknown";

export const VERDICT_WORDS: Record<Verdict, string> = {
  protect: "Keep in stock first",
  worth: "Worth stocking",
  below: "Earns less than your debt costs",
  unknown: "Can't tell yet",
};

export type ReturnItem = {
  id: string;
  name: string;
  unitsPerDay: number;
  /** What it sells for and what it costs, in whole cents; null when not known. */
  priceCents: number | null;
  costCents: number | null;
  onHand: number;
  /** Units on sent orders still to arrive. */
  onOrder: number;
  coverageDays: number;
  reviewBufferDays: number;
  safetyUnits: number;
  /** Units one buy can't go under (a case, the smallest order). 1 = none. */
  smallestBuy: number;
  health: "out" | "under" | "healthy" | "over" | "nosales";
  excessUnits: number;
  isDeadStock: boolean;
  /** The engine's suggested order, raised to whole cases. */
  suggestedQty: number;
  /**
   * Its reorder date is within two weeks (`row.due`, the rule Everything's
   * "Order now" and the Stock page use). It counts what's on its way.
   */
  due: boolean;
  topSeller: boolean;
};

export type ItemReturn = ReturnItem & {
  verdict: Verdict;
  /** Why "can't tell yet", in plain words. */
  missing: string | null;
  marginCents: number | null;
  /** Yearly return on a dollar held, in basis points (2500 = 25%). */
  returnBp: number | null;
  /** Average days a unit sits on the shelf, buying as planned. */
  daysHeld: number | null;
  /** Margin a week brings in at the current rate. */
  weeklyMarginCents: number;
  /** What a month of sales costs to buy back. */
  monthlyBuyCents: number;
  /** Cash in stock above what the plan needs (overstock, or all of it when it stopped selling). */
  cashAboveNeedCents: number;
  /** The suggested order, at cost (it already counts what's on its way). */
  orderCents: number;
  /** What's on its way, at cost. */
  onOrderCents: number;
};

export type DebtRate = { name: string; rateBp: number; balanceCents: number };

export type StockOrDebt = {
  items: ItemReturn[];
  /** The dearest debt with a rate and something owed, or null. */
  dearest: DebtRate | null;
  /** Debts with something owed but no rate yet. */
  debtsWithoutRate: number;
  /** What a month of sales costs to buy back, for items that earn at least the debt rate. */
  monthlyBudgetCents: number;
  /** The same for items that earn less: the part that could go to debt instead. */
  monthlyBelowCents: number;
  /** Items worth stocking whose reorder date is within two weeks, out of stock first. */
  orderFirst: ItemReturn[];
  orderFirstCents: number;
  /** Margin lost a week while the "order first" items that are out stay out. */
  weeklyLostCents: number;
  /** Out or running low, but what's on its way covers them for now: nothing to order yet. */
  coming: ItemReturn[];
  /** Everything on its way, at cost: money already spoken for. */
  onOrderCents: number;
  /** Cash that selling down overstock and stopped items would free, once. */
  cashToFreeCents: number;
};

const ORDER_FIRST_LIMIT = 12;
const DAYS_IN_YEAR = 365;

const round = (value: number) => Math.round(value);

/** One item's figures. */
export function itemReturn(item: ReturnItem, dearestBp: number | null): ItemReturn {
  const rate = item.unitsPerDay > 0 ? item.unitsPerDay : 0;
  const cost = item.costCents !== null && item.costCents > 0 ? item.costCents : null;
  const margin = item.priceCents !== null && cost !== null ? item.priceCents - cost : null;
  const excessValue = cost === null ? 0 : cost * Math.max(0, item.excessUnits);
  const stoppedValue = cost === null || !item.isDeadStock ? 0 : cost * Math.max(0, item.onHand);
  const base = {
    ...item,
    marginCents: margin,
    weeklyMarginCents: margin === null ? 0 : round(Math.max(0, margin) * rate * 7),
    monthlyBuyCents: cost === null ? 0 : round(cost * rate * 30),
    cashAboveNeedCents: Math.max(excessValue, stoppedValue),
    orderCents: cost === null ? 0 : cost * Math.max(0, item.suggestedQty),
    onOrderCents: cost === null ? 0 : cost * Math.max(0, item.onOrder),
  };
  const missing =
    cost === null
      ? "No cost yet"
      : item.priceCents === null
        ? "No price"
        : rate === 0
          ? "No recent sales"
          : null;
  if (missing !== null || margin === null || cost === null) {
    return { ...base, verdict: "unknown", missing, returnBp: null, daysHeld: null };
  }
  const oneBuy = Math.max(item.smallestBuy, rate * Math.max(1, item.coverageDays));
  const daysHeld = oneBuy / rate / 2 + Math.max(0, item.safetyUnits) / rate + item.reviewBufferDays;
  const returnBp = round((margin / cost) * (DAYS_IN_YEAR / daysHeld) * 10_000);
  const beats = dearestBp === null || returnBp >= dearestBp;
  const verdict: Verdict = !beats ? "below" : item.topSeller ? "protect" : "worth";
  return { ...base, verdict, missing: null, returnBp, daysHeld: Math.round(daysHeld) };
}

/** The dearest debt that has a rate and something owed. */
export function dearestDebt(
  debts: {
    name: string;
    rateBp: number;
    needsRate: boolean;
    balance: number | null;
    status: string;
  }[],
): { dearest: DebtRate | null; withoutRate: number } {
  const owing = debts.filter((d) => d.status === "active" && (d.balance ?? 0) > 0);
  const rated = owing.filter((d) => !d.needsRate && d.rateBp > 0);
  const top = [...rated].sort((a, b) => b.rateBp - a.rateBp || a.name.localeCompare(b.name))[0];
  return {
    dearest: top ? { name: top.name, rateBp: top.rateBp, balanceCents: top.balance ?? 0 } : null,
    withoutRate: owing.filter((d) => d.needsRate).length,
  };
}

const VERDICT_ORDER: Record<Verdict, number> = { protect: 0, worth: 1, below: 2, unknown: 3 };

/** Every item's figures, the month's budget and what to order first. */
export function stockOrDebt(
  items: ReturnItem[],
  debts: Parameters<typeof dearestDebt>[0],
): StockOrDebt {
  const { dearest, withoutRate } = dearestDebt(debts);
  const figured = items
    .map((item) => itemReturn(item, dearest?.rateBp ?? null))
    .sort(
      (a, b) =>
        VERDICT_ORDER[a.verdict] - VERDICT_ORDER[b.verdict] ||
        b.weeklyMarginCents - a.weeklyMarginCents ||
        a.name.localeCompare(b.name),
    );
  const earns = figured.filter((i) => i.verdict === "protect" || i.verdict === "worth");
  const orderFirst = earns
    .filter((i) => i.due && i.suggestedQty > 0)
    .sort(
      (a, b) =>
        Number(b.health === "out") - Number(a.health === "out") ||
        Number(b.topSeller) - Number(a.topSeller) ||
        b.weeklyMarginCents - a.weeklyMarginCents,
    )
    .slice(0, ORDER_FIRST_LIMIT);
  const coming = figured
    .filter(
      (i) =>
        (i.health === "out" || i.health === "under") &&
        i.onOrder > 0 &&
        !(i.due && i.suggestedQty > 0),
    )
    .sort((a, b) => b.weeklyMarginCents - a.weeklyMarginCents);
  const sum = (list: ItemReturn[], pick: (i: ItemReturn) => number) =>
    list.reduce((total, i) => total + pick(i), 0);
  return {
    items: figured,
    dearest,
    debtsWithoutRate: withoutRate,
    monthlyBudgetCents: sum(earns, (i) => i.monthlyBuyCents),
    monthlyBelowCents: sum(
      figured.filter((i) => i.verdict === "below"),
      (i) => i.monthlyBuyCents,
    ),
    orderFirst,
    orderFirstCents: sum(orderFirst, (i) => i.orderCents),
    weeklyLostCents: sum(
      orderFirst.filter((i) => i.health === "out"),
      (i) => i.weeklyMarginCents,
    ),
    cashToFreeCents: sum(figured, (i) => i.cashAboveNeedCents),
    coming,
    onOrderCents: sum(figured, (i) => i.onOrderCents),
  };
}

/** The planned rows of the Stock screens, as this page's items. */
export function returnItems(rows: StockRow[], reviewBufferDays: number): ReturnItem[] {
  const top = topSellerIds(rows.filter(isPlanned));
  return rows.filter(isPlanned).map((row) => ({
    id: row.item.id,
    name: itemName(row.item),
    unitsPerDay: row.plan.unitsPerDay,
    priceCents: row.price === null ? null : Math.round(row.price * 100),
    costCents: row.cost.source === "none" ? null : row.cost.cost.cents,
    onHand: Number(row.item.on_hand ?? 0),
    onOrder: row.onOrder,
    coverageDays: row.coverageDays,
    reviewBufferDays,
    safetyUnits: Number(row.item.safety_stock ?? 0),
    smallestBuy: Math.max(1, row.casePack ?? 1, row.minimum),
    health: row.health.health,
    excessUnits: row.health.excessUnits,
    isDeadStock: row.plan.isDeadStock,
    suggestedQty: row.suggestedQty,
    due: row.due,
    topSeller: top.has(row.item.id),
  }));
}

/** "25%" from basis points, whole percents from 10% up. */
export const percentFromBp = (bp: number) => {
  const pct = bp / 100;
  return `${pct >= 10 || Number.isInteger(pct) ? Math.round(pct).toLocaleString("en-US") : pct.toFixed(1)}%`;
};
