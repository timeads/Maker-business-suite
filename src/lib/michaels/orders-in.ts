import { localDay, zoneLabel } from "../bookings/slots";
import { centsText, epochToDate, foldSku, toCents, toInt } from "./mapping";
import type { MichaelsOrder, MichaelsShipCarrier } from "./types";

/**
 * Michaels orders into the shop, and shipments back (pure; ported from
 * TuftStock with its tests). No I/O: the run reads, calls these, then writes.
 *
 * An order is made in the shop exactly as TuftStock and CedCommerce made
 * theirs (checked on their imports in the owner's shop), so reports, search
 * and the "is it in the shop already?" check work across the switch:
 * `sourceIdentifier` = the Michaels order number, the note
 * "Source Order ID: <number>", the attribute channel=michael, and the tags
 * "Michaels" and "michaels:<number>". No `sourceName`: the shop only credits
 * custom source names to registered sales channels.
 */

export const MICHAELS_ORDER_TAG = "Michaels";
export const michaelsOrderTag = (orderNumber: string) => `michaels:${orderNumber}`;

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Is this shop order the given Michaels order? Matches ours, TuftStock's and
 * CedCommerce's: all set the source identifier to the order number and put
 * "Source Order ID: <number>" in the note; ours also carry the tag. The
 * shop's search is fuzzy, so every hit is checked with this.
 */
export function isShopOrderFor(
  node: { tags?: string[] | null; note?: string | null; sourceIdentifier?: string | null },
  orderNumber: string,
): boolean {
  if (node.sourceIdentifier === orderNumber) return true;
  const tag = michaelsOrderTag(orderNumber).toLowerCase();
  if (node.tags?.some((t) => t.toLowerCase() === tag)) return true;
  return new RegExp(`(^|[^A-Za-z0-9-])${escapeRegex(orderNumber)}($|[^A-Za-z0-9-])`).test(
    node.note ?? "",
  );
}

/** Michaels line → the shop variant it sells (an Admin API id), or null. */
export type VariantResolver = (sellerSku: string | null, skuNumber: string | null) => string | null;

export type ShopOrderInput =
  | {
      ok: true;
      order: Record<string, unknown>;
      options: Record<string, unknown>;
      /** The buyer's name, for a customer record (best effort, never stored by us). */
      buyer: { firstName: string | null; lastName: string | null } | null;
    }
  | { ok: false; error: string };

const money = (cents: number) => ({
  shopMoney: { amount: centsText(cents), currencyCode: "USD" },
});
const text = (v: unknown, max = 255): string | undefined =>
  typeof v === "string" && v.trim() ? v.trim().slice(0, max) : undefined;

/**
 * What to ask the shop to make for one Michaels order. All or nothing: one
 * line with no matching variant and nothing is made (a person pairs it).
 */
export function buildShopOrderInput(
  order: MichaelsOrder,
  resolve: VariantResolver,
  timeZone: string,
): ShopOrderInput {
  const lines = order.orderLines ?? [];
  if (lines.length === 0)
    return { ok: false, error: "Michaels sent this order without any lines." };
  if (order.currency && order.currency !== "USD") {
    return { ok: false, error: `It was paid in ${order.currency}, which isn't handled.` };
  }

  const unmatched: string[] = [];
  let subtotal = 0;
  const lineItems = lines.map((l) => {
    const variantId = resolve(l.sellerSkuNumber ?? null, l.skuNumber ?? null);
    if (!variantId) unmatched.push(l.sellerSkuNumber || `Michaels SKU ${l.skuNumber ?? "?"}`);
    const quantity = toInt(l.quantity);
    const price = toCents(l.price) ?? 0;
    subtotal += price * quantity;
    return {
      variantId: variantId ?? undefined,
      // Must be set: otherwise the shop marks the line "doesn't need
      // shipping" and won't buy a label for it (TuftStock's first live
      // import, 2026-11-09).
      requiresShipping: true,
      quantity,
      priceSet: money(price),
      properties: [{ name: "Michaels item ID", value: String(l.orderItemId) }],
    };
  });
  if (unmatched.length > 0) {
    const names = [...new Set(unmatched)];
    return {
      ok: false,
      error: `Not matched to anything in your shop: ${names.slice(0, 8).join(", ")}${names.length > 8 ? "…" : ""}. Pair ${names.length === 1 ? "it" : "them"} on the Listings tab.`,
    };
  }
  if (lineItems.some((li) => li.quantity <= 0)) {
    return { ok: false, error: "A line has a quantity of 0." };
  }
  if (lineItems.some((li) => (toCents(li.priceSet.shopMoney.amount) ?? -1) < 0)) {
    return { ok: false, error: "A line has a price below zero." };
  }

  const tax = Math.max(0, toCents(order.estimatedTax) ?? 0);
  const shipping = Math.max(0, toCents(order.shippingHandlingCharge) ?? 0);
  const discount = Math.max(0, toCents(order.totalDiscount) ?? 0);
  const address2 = [order.address2, order.suite, order.postBox]
    .map((p) => text(p))
    .filter(Boolean)
    .join(", ");
  const promise = epochToDate(order.promiseShipDate);
  const placed = epochToDate(order.createdTime);
  const userId = order.userId === null || order.userId === undefined ? "" : String(order.userId);

  const input: Record<string, unknown> = {
    currency: "USD",
    financialStatus: "PAID",
    processedAt: placed?.toISOString(),
    sourceIdentifier: order.orderNumber,
    tags: [MICHAELS_ORDER_TAG, michaelsOrderTag(order.orderNumber)],
    note: `Source Order ID: ${order.orderNumber}`,
    customAttributes: [
      { key: "channel", value: "michael" },
      ...(userId.trim() ? [{ key: "userId", value: userId.trim().slice(0, 80) }] : []),
      ...(promise
        ? [
            {
              key: "promiseShipDate",
              value: `${localDay(promise, timeZone)} ${zoneLabel(timeZone, promise)}`,
            },
          ]
        : []),
    ],
    shippingAddress: {
      firstName: text(order.firstName),
      lastName: text(order.lastName),
      address1: text(order.address1),
      address2: address2 || undefined,
      city: text(order.city),
      provinceCode: text(order.state, 10),
      zip: text(order.zipCode, 20),
      countryCode: text(order.countryCode, 2) ?? "US",
      phone: text(order.phone, 40),
    },
    lineItems,
    // The shipping line TuftStock and CedCommerce wrote, so reports group them.
    shippingLines: [
      { title: "STANDARD", code: "STANDARD", source: "michael", priceSet: money(shipping) },
    ],
    // No customer here: the shop's customer upsert needs an email, which
    // Michaels never shares, and the shop refused every order that tried
    // (TuftStock, 2026-11-09). A customer record is made apart, best effort.
  };

  // Michaels collects and pays the marketplace's sales tax, so the tax line
  // is the channel's: written on the order, not owed by the business.
  if (tax > 0) {
    const rate = subtotal > 0 ? Math.round((tax * 10_000) / subtotal) / 10_000 : 0;
    input.taxLines = [
      {
        title: "Michaels marketplace tax",
        rate: String(rate),
        priceSet: money(tax),
        channelLiable: true,
      },
    ];
  }
  if (discount > 0) {
    input.discountCode = {
      itemFixedDiscountCode: { code: "MICHAELS", amountSet: money(discount) },
    };
  }

  const firstName = text(order.firstName) ?? null;
  const lastName = text(order.lastName) ?? null;
  return {
    ok: true,
    order: input,
    buyer: firstName || lastName ? { firstName, lastName } : null,
    options: {
      // A paid order never fails on the shop's stock rule: it is made, and
      // the count may go below zero (the same rule as bookings).
      inventoryBehaviour: "DECREMENT_IGNORING_POLICY",
      // Michaels emails the buyer itself, and we have no email anyway.
      sendReceipt: false,
      sendFulfillmentReceipt: false,
    },
  };
}

// ---------------------------------------------------------------------------
// Shipments: the shop → Michaels
// ---------------------------------------------------------------------------

/** The shop's free-text carrier as one /order/shipped takes, or null. */
export function toMichaelsCarrier(company: string | null | undefined): MichaelsShipCarrier | null {
  const c = (company ?? "").toLowerCase().replace(/[^a-z]/g, "");
  if (c.startsWith("ups")) return "UPS";
  if (c.startsWith("usps") || c === "unitedstatespostalservice") return "USPS";
  if (c.startsWith("fedex")) return "FEDEX";
  return null;
}

/** A tracking number Michaels takes ([0-9a-zA-Z_-]{1,64}), spaces dropped; else null. */
export function cleanTrackingNumber(n: string | null | undefined): string | null {
  const t = (n ?? "").replace(/\s+/g, "");
  return /^[0-9a-zA-Z_-]{1,64}$/.test(t) ? t : null;
}

export type OpenMichaelsLine = {
  orderItemId: string;
  /** The shop SKU this Michaels line sells (through the listing map). */
  shopSku: string | null;
  quantity: number;
  /** Units Michaels already has as shipped. */
  fulfilledQuantity: number;
};

/**
 * One shop fulfilment's SKUs and quantities as Michaels shipment items,
 * filling each Michaels line's unshipped units in order. What doesn't fit is
 * handed back for a person.
 */
export function allocateShipmentItems(
  shipped: { sku: string | null; quantity: number }[],
  lines: OpenMichaelsLine[],
): { items: { orderItemId: string; quantity: number }[]; unallocated: string[] } {
  const remaining = new Map(
    lines.map((l) => [l.orderItemId, Math.max(0, l.quantity - l.fulfilledQuantity)]),
  );
  const out = new Map<string, number>();
  const unallocated: string[] = [];
  for (const s of shipped) {
    let qty = s.quantity;
    for (const l of lines) {
      if (qty <= 0) break;
      if (!s.sku || !l.shopSku || foldSku(l.shopSku) !== foldSku(s.sku)) continue;
      const left = remaining.get(l.orderItemId) ?? 0;
      const take = Math.min(left, qty);
      if (take <= 0) continue;
      remaining.set(l.orderItemId, left - take);
      out.set(l.orderItemId, (out.get(l.orderItemId) ?? 0) + take);
      qty -= take;
    }
    if (qty > 0) unallocated.push(`${s.sku ?? "(no SKU)"} ×${qty}`);
  }
  return {
    items: [...out.entries()].map(([orderItemId, quantity]) => ({ orderItemId, quantity })),
    unallocated,
  };
}
