import { ReconnectRequiredError } from "../connections/types";
import { confirmOrders, markShipped } from "./api";
import { MichaelsApiError, type MichaelsClient } from "./client";
import type { MichaelsSettings } from "./config";
import { epochToDate, toInt } from "./mapping";
import {
  allocateShipmentItems,
  buildShopOrderInput,
  cleanTrackingNumber,
  isShopOrderFor,
  toMichaelsCarrier,
  type OpenMichaelsLine,
  type VariantResolver,
} from "./orders-in";
import {
  ShopRefusedError,
  ShopUnsureError,
  writeOutcome,
  type ShopFulfilment,
  type ShopOrderRef,
} from "./shop-orders";
import type { MichaelsOrder } from "./types";

/**
 * One look's order work (TuftStock's `orders.ts` and `fulfillment.ts`):
 *  1. find each recent Michaels order in the shop and link it (a read; done
 *     whatever the switches say);
 *  2. bring each open order placed since the orders start time into the shop,
 *     once, all or nothing, after the database's claim;
 *  3. confirm linked orders that wait for it on Michaels;
 *  4. tell Michaels each new shop fulfilment of a linked order, once.
 * Whether 2-4 may happen is the database's answer (`blocked`), asked once a
 * look and again under each order's or shipment's own claim.
 */

export type OrderJob = "bring_in" | "confirm" | "tracking";
export type Blocked = Record<OrderJob, string | null>;

export type StoredOrder = {
  order_number: string;
  shop_order_id: string | null;
  import_state: "claimed" | "failed" | "unsure" | null;
  import_tries: number;
  import_error: string | null;
};

export type OrderShop = {
  search(orderNumber: string): Promise<ShopOrderRef[]>;
  create(
    order: Record<string, unknown>,
    options: Record<string, unknown>,
  ): Promise<{ id: string; name: string }>;
  /** Only when the shop lets us make customer records. */
  createCustomer?: (buyer: {
    firstName: string | null;
    lastName: string | null;
  }) => Promise<string>;
  fulfilments(orderId: string): Promise<ShopFulfilment[] | null>;
};

export type OrderDb = {
  blocked(): Promise<Blocked>;
  stored(orderNumbers: string[]): Promise<StoredOrder[]>;
  link(orderNumber: string, shopOrderId: string, shopOrderName: string): Promise<boolean>;
  beginImport(orderNumber: string): Promise<string | null>;
  finishImport(
    orderNumber: string,
    outcome: "done" | "failed" | "unsure",
    made: { id: string; name: string } | null,
    error: string | null,
  ): Promise<void>;
  noteConfirms(rows: { order_number: string; error: string | null }[]): Promise<void>;
  beginShipment(row: {
    orderNumber: string;
    fulfillmentId: string;
    carrier: string;
    tracking: string;
    items: { order_item_id: string; quantity: number }[];
  }): Promise<{ id?: string; blocked?: string; state?: string; tries?: number }>;
  finishShipment(
    id: string,
    outcome: "sent" | "failed" | "unsure",
    error: string | null,
  ): Promise<void>;
  shipmentSeen(row: {
    orderNumber: string;
    fulfillmentId: string;
    carrier: string | null;
    tracking: string;
  }): Promise<void>;
  flag(seen: string[], flags: { order_number: string; words: string }[]): Promise<void>;
};

export type OrderWorkDeps = {
  client: MichaelsClient;
  settings: MichaelsSettings;
  now: Date;
  timeZone: string;
  /** Null when the shop isn't connected or won't let us read its orders. */
  shop: OrderShop | null;
  /** Why there is no shop, in words, when `shop` is null. */
  noShop?: string;
  db: OrderDb;
};

export type OrderWorkCounts = {
  blocked: Blocked;
  searched: number;
  linked: number;
  created: number;
  create_failed: number;
  create_unsure: number;
  confirmed: number;
  confirm_failed: number;
  shipped: number;
  ship_failed: number;
  ship_unsure: number;
  already_on_michaels: number;
  needs_a_person: number;
};

const OPEN = new Set(["PENDING_CONFIRMATION", "READY_TO_SHIP", "PARTIAL_FULFILLED"]);
const SHIPPABLE = new Set(["READY_TO_SHIP", "PARTIAL_FULFILLED"]);
/** An order placed before the start time and still not in the shop after this long is worth a look. */
export const MISSING_GRACE_MS = 2 * 60 * 60 * 1000;
/** Searches of the shop a look may make for orders not linked yet. */
export const SHOP_SEARCHES_PER_LOOK = 80;

const BLOCKED_NONE: Blocked = {
  bring_in: "watch_only",
  confirm: "watch_only",
  tracking: "watch_only",
};

const ASKED_NO_ANSWER =
  "We asked your shop to make this order but didn't hear back. Look for it in your shop: if it isn't there, press Try again.";

/** Michaels said no (its own answer), as opposed to no clear answer. */
const michaelsRefused = (e: unknown): boolean =>
  e instanceof MichaelsApiError &&
  e.code !== "NETWORK" &&
  e.code !== "BAD_RESPONSE" &&
  e.httpStatus < 500;

export async function runOrderWork(
  deps: OrderWorkDeps,
  orders: MichaelsOrder[],
  resolve: VariantResolver,
  shopSkuFor: (sellerSku: string | null, skuNumber: string | null) => string | null,
): Promise<{ counts: OrderWorkCounts; problems: string[] }> {
  const { client, settings, now, timeZone, shop, db } = deps;
  const counts: OrderWorkCounts = {
    blocked: BLOCKED_NONE,
    searched: 0,
    linked: 0,
    created: 0,
    create_failed: 0,
    create_unsure: 0,
    confirmed: 0,
    confirm_failed: 0,
    shipped: 0,
    ship_failed: 0,
    ship_unsure: 0,
    already_on_michaels: 0,
    needs_a_person: 0,
  };
  const problems: string[] = [];
  const flags = new Map<string, string>();
  const flag = (orderNumber: string, words: string) => {
    if (!flags.has(orderNumber)) flags.set(orderNumber, words.slice(0, 500));
  };

  const blocked = await db.blocked();
  counts.blocked = blocked;
  const ordersFrom = settings.orders_from ? Date.parse(settings.orders_from) : NaN;
  const stored = new Map(
    (await db.stored(orders.map((o) => o.orderNumber))).map((s) => [s.order_number, s]),
  );
  if (!shop && deps.noShop && (blocked.bring_in === null || blocked.tracking === null)) {
    problems.push(deps.noShop);
  }

  let shopDown = false;
  const toConfirm: string[] = [];

  for (const o of orders) {
    const rec = stored.get(o.orderNumber);
    let shopId = rec?.shop_order_id ?? null;
    const open = OPEN.has(o.status);

    // 1. Is it in the shop already? (Ours, or another app's.)
    if (!shopId && shop && !shopDown && counts.searched < SHOP_SEARCHES_PER_LOOK) {
      try {
        counts.searched += 1;
        const hit = (await shop.search(o.orderNumber)).find((h) =>
          isShopOrderFor(h, o.orderNumber),
        );
        if (hit) {
          await db.link(o.orderNumber, hit.id, hit.name);
          shopId = hit.id;
          counts.linked += 1;
        }
      } catch (e) {
        if (e instanceof ReconnectRequiredError) throw e;
        shopDown = true;
        problems.push(
          `Your shop wouldn't let us look for orders just now${e instanceof Error ? ` (${e.message.slice(0, 120)})` : ""}.`,
        );
      }
    }

    // 2. Bring it in.
    if (open && !shopId && !shopDown) {
      const state = rec?.import_state ?? null;
      if (state === "claimed" || state === "unsure") {
        flag(
          o.orderNumber,
          rec?.import_error ? `${ASKED_NO_ANSWER} (${rec.import_error})` : ASKED_NO_ANSWER,
        );
      } else if (state === "failed" && (rec?.import_tries ?? 0) >= 3) {
        flag(
          o.orderNumber,
          `Your shop turned this order down three times${rec?.import_error ? `: ${rec.import_error}` : "."} Put it right, then press Try again.`,
        );
      } else if (blocked.bring_in === null && shop) {
        const built = buildShopOrderInput(o, resolve, timeZone);
        if (!built.ok) {
          flag(o.orderNumber, `Couldn't bring this order into your shop. ${built.error}`);
        } else {
          const reason = await db.beginImport(o.orderNumber);
          if (reason === null) {
            let order = built.order;
            if (built.buyer && shop.createCustomer) {
              // Best effort: a customer record from the buyer's name. Never
              // let it stop the order.
              try {
                order = {
                  ...order,
                  customer: { toAssociate: { id: await shop.createCustomer(built.buyer) } },
                };
              } catch {
                /* the order goes without one */
              }
            }
            try {
              const made = await shop.create(order, built.options);
              await db.finishImport(o.orderNumber, "done", made, null);
              shopId = made.id;
              counts.created += 1;
            } catch (e) {
              const out = writeOutcome(e);
              if (out instanceof ShopUnsureError) {
                await db.finishImport(o.orderNumber, "unsure", null, out.message);
                counts.create_unsure += 1;
                flag(o.orderNumber, ASKED_NO_ANSWER);
              } else {
                const words =
                  out instanceof ShopRefusedError
                    ? out.message
                    : "Your shop needs reconnecting under Connections.";
                await db.finishImport(o.orderNumber, "failed", null, words);
                counts.create_failed += 1;
                flag(
                  o.orderNumber,
                  `Couldn't bring this order into your shop. ${words} We'll try again at the next look.`,
                );
                if (out instanceof ReconnectRequiredError) throw out;
              }
            }
          } else if (reason === "before_start") {
            const placed = epochToDate(o.createdTime)?.getTime() ?? now.getTime();
            if (now.getTime() - placed > MISSING_GRACE_MS) {
              flag(
                o.orderNumber,
                "Placed before the suite took over Michaels orders, and it isn't in your shop. If the other app won't bring it in, press Bring it in.",
              );
            }
          } else if (reason === "claimed" || reason === "unsure") {
            flag(o.orderNumber, ASKED_NO_ANSWER);
          }
        }
      }
    }

    // 3. Confirm it on Michaels.
    if (shopId && o.status === "PENDING_CONFIRMATION" && blocked.confirm === null) {
      toConfirm.push(o.orderNumber);
    }

    // 4. Tell Michaels about each new shipment.
    if (shopId && SHIPPABLE.has(o.status) && shop && !shopDown) {
      let fulfilments: ShopFulfilment[] | null;
      try {
        fulfilments = await shop.fulfilments(shopId);
      } catch (e) {
        if (e instanceof ReconnectRequiredError) throw e;
        shopDown = true;
        problems.push("Your shop wouldn't show us an order's shipments just now.");
        continue;
      }
      if (!fulfilments) {
        flag(o.orderNumber, "Your shop no longer has the order this was linked to.");
        continue;
      }
      const onMichaels = new Set(
        (o.shipments ?? [])
          .map((s) => cleanTrackingNumber(s.trackingNumber))
          .filter((t): t is string => t !== null),
      );
      const lines: OpenMichaelsLine[] = (o.orderLines ?? []).map((l) => ({
        orderItemId: String(l.orderItemId),
        shopSku:
          shopSkuFor(l.sellerSkuNumber ?? null, l.skuNumber ?? null) ?? l.sellerSkuNumber ?? null,
        quantity: toInt(l.quantity),
        fulfilledQuantity: toInt(l.fulfilledQuantity),
      }));

      for (const f of fulfilments) {
        if (f.status !== "SUCCESS") continue;
        const info = f.trackingInfo[0];
        const tracking = cleanTrackingNumber(info?.number);
        const carrier = toMichaelsCarrier(info?.company);
        if (tracking && onMichaels.has(tracking)) {
          await db.shipmentSeen({
            orderNumber: o.orderNumber,
            fulfillmentId: f.id,
            carrier: carrier ?? info?.company ?? null,
            tracking,
          });
          counts.already_on_michaels += 1;
          continue;
        }
        // Shipments made before the start time were another app's to report.
        const made = Date.parse(f.createdAt);
        if (!Number.isFinite(ordersFrom) || !Number.isFinite(made) || made < ordersFrom) continue;
        if (blocked.tracking !== null) continue;
        if (!tracking || !carrier) {
          flag(
            o.orderNumber,
            `A shipment in your shop has ${!tracking ? "no tracking number Michaels can take" : `the carrier "${info?.company ?? ""}"`}. Michaels only takes UPS, USPS or FedEx: mark it shipped on Michaels by hand.`,
          );
          continue;
        }
        const { items, unallocated } = allocateShipmentItems(f.lines, lines);
        if (unallocated.length > 0 || items.length === 0) {
          flag(
            o.orderNumber,
            `What went in a shipment doesn't match the Michaels order (${unallocated.join(", ") || "nothing left to ship"}). Mark it shipped on Michaels by hand.`,
          );
          continue;
        }
        const begun = await db.beginShipment({
          orderNumber: o.orderNumber,
          fulfillmentId: f.id,
          carrier,
          tracking,
          items: items.map((i) => ({ order_item_id: i.orderItemId, quantity: i.quantity })),
        });
        if (!begun.id) {
          if (begun.state === "unsure" || begun.state === "sending") {
            flag(
              o.orderNumber,
              `We couldn't tell whether Michaels got tracking ${tracking}. Check the order on Michaels; if it isn't there, press Send it again.`,
            );
          } else if (begun.state === "failed") {
            flag(
              o.orderNumber,
              `Michaels turned tracking ${tracking} down three times. Mark it shipped on Michaels by hand, or press Send it again.`,
            );
          }
          continue;
        }
        try {
          await markShipped(client, o.orderNumber, {
            trackingNumber: tracking,
            carrier,
            shipmentItemList: items,
          });
          await db.finishShipment(begun.id, "sent", null);
          counts.shipped += 1;
          // A later shipment in this same look must see these units as gone.
          for (const it of items) {
            const line = lines.find((l) => l.orderItemId === it.orderItemId);
            if (line) line.fulfilledQuantity += it.quantity;
          }
        } catch (e) {
          const words = e instanceof Error ? e.message.slice(0, 300) : "It didn't go";
          if (michaelsRefused(e)) {
            await db.finishShipment(begun.id, "failed", words);
            counts.ship_failed += 1;
            flag(o.orderNumber, `Michaels didn't take tracking ${tracking}: ${words}`);
            if (e instanceof MichaelsApiError && e.isAuthError) {
              problems.push(
                e.isPermissionError
                  ? "This API key isn't allowed to mark orders shipped. Give it Full Access to Order in the Michaels Developer Account Center."
                  : "Michaels didn't accept the API key.",
              );
              break;
            }
          } else {
            await db.finishShipment(begun.id, "unsure", words);
            counts.ship_unsure += 1;
            flag(
              o.orderNumber,
              `We couldn't tell whether Michaels got tracking ${tracking}. The next look checks the order on Michaels.`,
            );
          }
        }
      }
    }
  }

  if (toConfirm.length > 0) {
    try {
      const failures = await confirmOrders(client, toConfirm);
      const failed = new Map(failures.map((f) => [f.orderNumber, f.error]));
      await db.noteConfirms(
        toConfirm.map((n) => ({ order_number: n, error: failed.get(n) ?? null })),
      );
      for (const n of toConfirm) {
        if (failed.has(n)) {
          counts.confirm_failed += 1;
          flag(n, `Michaels didn't take the confirm: ${failed.get(n)}`);
        } else {
          counts.confirmed += 1;
        }
      }
    } catch (e) {
      counts.confirm_failed += toConfirm.length;
      problems.push(
        e instanceof MichaelsApiError && e.isPermissionError
          ? "This API key isn't allowed to confirm orders. Give it Full Access to Order in the Michaels Developer Account Center."
          : `Couldn't confirm orders on Michaels${e instanceof Error ? `: ${e.message.slice(0, 200)}` : ""}.`,
      );
    }
  }

  counts.needs_a_person = flags.size;
  await db.flag(
    orders.map((o) => o.orderNumber),
    [...flags.entries()].map(([order_number, words]) => ({ order_number, words })),
  );
  return { counts, problems };
}
