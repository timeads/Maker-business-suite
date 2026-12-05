import { michaelsPrice, michaelsQuantity } from "./mapping";

/**
 * What one live look sends to Michaels, worked out from facts only (pure).
 * TuftStock's rules, exactly:
 *  - stock is the shop's live "available" at the location that ships, less
 *    the units held back, never below zero; an item the shop keeps no count
 *    of is left alone;
 *  - the price is the shop's, to the cent; a missing or zero price is never
 *    sent;
 *  - only what changed goes, plus a regular re-send to put right anything
 *    changed on Michaels' side: stock every hour, prices every day.
 * Michaels sets both by the seller's own SKU, so a SKU listed twice is sent
 * once.
 */

export type SendListing = {
  sellerSku: string | null;
  listingStatus: string | null;
  itemId: string | null;
  /** What Michaels showed at this look (or the last that read it). */
  michaelsQty: number | null;
  michaelsPrice: string | null;
  lastQtySent: number | null;
  lastQtySentAt: string | null;
  lastPriceSent: string | null;
  lastPriceSentAt: string | null;
};

/** The shop's own figures for one item, read live. */
export type LiveFigures = {
  /** "available" at the shipping location; null when the shop keeps no count. */
  available: number | null;
  price: string | null;
};

export type SendCounts = {
  checked: number;
  /** Already right on Michaels, and sent recently. */
  same: number;
  /** Left alone: no live count (stock) or no price (prices). */
  skipped: number;
  due: number;
  sent: number;
  failed: number;
};

export type SendPlan = {
  stock: { sellerSkuNumber: string; availableQuantity: number }[];
  prices: { sellerSkuNumber: string; price: string }[];
  counts: { stock: SendCounts | null; prices: SendCounts | null };
};

export const STOCK_RESEND_MS = 60 * 60 * 1000;
export const PRICE_RESEND_MS = 24 * 60 * 60 * 1000;

const empty = (): SendCounts => ({ checked: 0, same: 0, skipped: 0, due: 0, sent: 0, failed: 0 });

const recent = (at: string | null, now: Date, within: number) => {
  const t = at ? Date.parse(at) : NaN;
  return Number.isFinite(t) && now.getTime() - t < within;
};

export function planSends(
  listings: SendListing[],
  live: Map<string, LiveFigures>,
  settings: { units_held_back: number; jobs: { stock: boolean; prices: boolean } },
  now: Date,
): SendPlan {
  const plan: SendPlan = {
    stock: [],
    prices: [],
    counts: {
      stock: settings.jobs.stock ? empty() : null,
      prices: settings.jobs.prices ? empty() : null,
    },
  };
  const { stock, prices } = plan.counts;
  const seen = new Set<string>();

  for (const listing of listings) {
    const sku = listing.sellerSku;
    if (!listing.itemId || !sku || seen.has(sku)) continue;
    if ((listing.listingStatus ?? "").toUpperCase() === "ARCHIVED") continue;
    seen.add(sku);
    const figures = live.get(listing.itemId) ?? null;

    if (stock) {
      stock.checked += 1;
      const available = figures?.available;
      if (available === null || available === undefined || !Number.isFinite(available)) {
        stock.skipped += 1;
      } else {
        const qty = michaelsQuantity(available, settings.units_held_back);
        const right =
          listing.lastQtySent === qty &&
          (listing.michaelsQty === null || listing.michaelsQty === qty) &&
          recent(listing.lastQtySentAt, now, STOCK_RESEND_MS);
        if (right) {
          stock.same += 1;
        } else {
          stock.due += 1;
          plan.stock.push({ sellerSkuNumber: sku, availableQuantity: qty });
        }
      }
    }

    if (prices) {
      prices.checked += 1;
      const price = michaelsPrice(figures?.price);
      if (!price) {
        prices.skipped += 1;
      } else {
        const shown = michaelsPrice(listing.michaelsPrice);
        const right =
          michaelsPrice(listing.lastPriceSent) === price &&
          (shown === null || shown === price) &&
          recent(listing.lastPriceSentAt, now, PRICE_RESEND_MS);
        if (right) {
          prices.same += 1;
        } else {
          prices.due += 1;
          plan.prices.push({ sellerSkuNumber: sku, price });
        }
      }
    }
  }
  return plan;
}
