/**
 * What an item costs on the shelf: what the supplier charged for it, plus its
 * share of the order's shipping. Shipping is shared by weight (each line's
 * units × what one weighs in the shop), the owner's choice; if any line on the
 * order has no weight, by units instead, and the answer says so. Pure, whole
 * cents, nothing stored: worked out on read from the orders themselves.
 */

export type LandedLine = {
  id: string;
  stockItemId: string | null;
  /** Units ordered: the shipping on an order is for everything on it. */
  qty: number;
  qtyReceived: number;
  /** What the supplier charges for one, in cents. */
  unitCents: number;
  /** What one weighs in the shop, in grams; null when the shop has none. */
  grams: number | null;
};

export type LandedOrder = {
  id: string;
  reference: string;
  number: number;
  /** When it was made, for "the latest order" (ISO). */
  madeAt: string;
  shippingCents: number;
  lines: LandedLine[];
};

export type SharedBy = "weight" | "units" | "none";

export type LineLanded = {
  /** This line's share of the order's shipping, in cents. */
  shippingCents: number;
  /** Shipping for one unit, to the nearest cent. */
  shippingEachCents: number;
  /** The supplier's price plus shipping for one unit, to the nearest cent. */
  eachCents: number;
};

/**
 * Shares `totalCents` out in proportion to `weights`, to the cent: each gets
 * the whole cents of its share, and the cents left over go to the largest
 * remainders (the earlier line first on a tie), so the shares add up exactly.
 */
export function shareCents(totalCents: number, weights: readonly number[]): number[] {
  const sum = weights.reduce((a, b) => a + b, 0);
  if (!(totalCents > 0) || !(sum > 0)) return weights.map(() => 0);
  const exact = weights.map((w) => (totalCents * w) / sum);
  const shares = exact.map((x) => Math.floor(x));
  let left = totalCents - shares.reduce((a, b) => a + b, 0);
  const order = exact
    .map((x, i) => ({ i, rest: x - Math.floor(x) }))
    .sort((a, b) => b.rest - a.rest || a.i - b.i);
  for (const { i } of order) {
    if (left <= 0) break;
    shares[i] += 1;
    left -= 1;
  }
  return shares;
}

/** a ÷ b to the nearest whole number, half up (both positive). */
const divideRound = (a: number, b: number) => Math.floor((2 * a + b) / (2 * b));

/** Every line of one order with its share of the shipping, and how it was shared. */
export function orderLanded(order: LandedOrder): { by: SharedBy; lines: Map<string, LineLanded> } {
  const lines = order.lines.filter((l) => l.qty > 0);
  const shipping = Math.max(0, Math.round(order.shippingCents));
  const weighed = lines.every((l) => l.grams !== null && l.grams > 0);
  const by: SharedBy = shipping === 0 || lines.length === 0 ? "none" : weighed ? "weight" : "units";
  const shares =
    by === "weight"
      ? shareCents(
          shipping,
          lines.map((l) => l.qty * (l.grams ?? 0)),
        )
      : by === "units"
        ? shareCents(
            shipping,
            lines.map((l) => l.qty),
          )
        : lines.map(() => 0);
  const out = new Map<string, LineLanded>();
  lines.forEach((line, i) => {
    const share = shares[i] ?? 0;
    const each = divideRound(line.unitCents * line.qty + share, line.qty);
    out.set(line.id, {
      shippingCents: share,
      shippingEachCents: divideRound(share, line.qty),
      eachCents: each,
    });
  });
  return { by, lines: out };
}

export type ShelfCost = {
  stockItemId: string;
  /** The supplier's price plus shipping, for one, in cents. */
  eachCents: number;
  supplierCents: number;
  shippingEachCents: number;
  by: SharedBy;
  order: { id: string; reference: string; number: number };
};

/**
 * Each item's cost on the shelf from the latest order it arrived on (any of
 * it checked in). An order with no shipping written on it still answers, with
 * `by: "none"`, so a person can see why it is the supplier's price alone.
 */
export function shelfCosts(orders: readonly LandedOrder[]): Map<string, ShelfCost> {
  const newest = [...orders].sort((a, b) => b.madeAt.localeCompare(a.madeAt));
  const out = new Map<string, ShelfCost>();
  for (const order of newest) {
    const landed = orderLanded(order);
    for (const line of order.lines) {
      if (!line.stockItemId || out.has(line.stockItemId) || line.qtyReceived <= 0) continue;
      const figure = landed.lines.get(line.id);
      if (!figure) continue;
      out.set(line.stockItemId, {
        stockItemId: line.stockItemId,
        eachCents: figure.eachCents,
        supplierCents: line.unitCents,
        shippingEachCents: figure.shippingEachCents,
        by: landed.by,
        order: { id: order.id, reference: order.reference, number: order.number },
      });
    }
  }
  return out;
}

/** "12.34" or 12.34 → 1234 cents; null for anything that isn't a sum of money. */
export function toCents(value: number | string | null | undefined): number | null {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : null;
}

export const SHARED_BY_WORDS: Record<SharedBy, string> = {
  weight: "shipping shared by weight",
  units: "shipping shared by units (some items have no weight in your shop)",
  none: "no shipping written on that order",
};
