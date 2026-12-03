import type { SupabaseClient } from "@supabase/supabase-js";
import { withTenant } from "../../supabase/admin";
import { humanize, matchCustomer, normalEmail, ordersFor, type OrderRow } from "../customer";
import { MAX_ORDERS, type ChatOrder } from "./answer";

/**
 * A signed-in customer's recent orders for Claude's chat answer. Read only
 * for a chat whose email the shop vouched for (`chats.verified_email`), from
 * what the shop sync already stored (`orders`, `order_lines`, `customers`,
 * `shipping_orders`, `shipments`), naming the workspace through `withTenant`.
 * No call to the shop. What goes on is the order's name, date, items, payment
 * and fulfilment, parcels (carrier, tracking number, date) and pickup state:
 * never an address, phone, total, payment detail or another customer's order.
 */

type LineRow = { order_id: string; title: string; quantity: number; variant_title: string | null };
type ShipRow = {
  id: string;
  order_id: string;
  pickup: boolean | null;
  pickup_ready_at: string | null;
  picked_up_at: string | null;
};
type ParcelRow = {
  shipping_order_id: string | null;
  carrier: string;
  tracking_number: string;
  shipped_at: string;
  voided_at: string | null;
};

/** "Dec 3, 2026" on the workspace's clocks. */
export function dayWords(iso: string, timeZone: string): string {
  const when = new Date(iso);
  if (Number.isNaN(when.getTime())) return "";
  try {
    return when.toLocaleDateString("en-US", {
      timeZone,
      month: "short",
      day: "numeric",
      year: "numeric",
    });
  } catch {
    return when.toISOString().slice(0, 10);
  }
}

/** The orders as Claude reads them. Pure. */
export function chatOrdersFrom(
  orders: Pick<
    OrderRow,
    "id" | "name" | "processed_at" | "financial_status" | "fulfillment_status" | "cancelled_at"
  >[],
  lines: LineRow[],
  ships: ShipRow[],
  parcels: ParcelRow[],
  timeZone: string,
): ChatOrder[] {
  return orders.slice(0, MAX_ORDERS).map((order) => {
    const mine = ships.filter((ship) => ship.order_id === order.id);
    const pickup = mine.some((ship) => ship.pickup === true);
    const collected = mine.some((ship) => ship.picked_up_at);
    const ready = mine.some((ship) => ship.pickup_ready_at);
    const shipIds = new Set(mine.map((ship) => ship.id));
    return {
      name: (order.name ?? "").trim() || "Order",
      placed: dayWords(order.processed_at, timeZone),
      items: lines
        .filter((line) => line.order_id === order.id)
        .slice(0, 30)
        .map((line) => ({
          title: line.title.slice(0, 120),
          quantity: line.quantity,
          variant: line.variant_title ? line.variant_title.slice(0, 80) : null,
        })),
      paid: humanize(order.financial_status) || null,
      fulfilment: humanize(order.fulfillment_status) || null,
      cancelled: Boolean(order.cancelled_at),
      pickup,
      pickupState: pickup ? (collected ? "collected" : ready ? "ready" : "not ready") : null,
      parcels: parcels
        .filter(
          (parcel) =>
            !parcel.voided_at &&
            parcel.shipping_order_id !== null &&
            shipIds.has(parcel.shipping_order_id) &&
            parcel.tracking_number.trim() !== "",
        )
        .slice(0, 5)
        .map((parcel) => ({
          carrier: parcel.carrier.slice(0, 40),
          tracking: parcel.tracking_number.slice(0, 60),
          shipped: dayWords(parcel.shipped_at, timeZone),
        })),
    };
  });
}

const exactly = (email: string) => email.replace(/[\\%_]/g, (c) => `\\${c}`);
const ORDER =
  "id, provider, external_id, name, email, customer_external_id, processed_at, total, currency, financial_status, fulfillment_status, cancelled_at, is_test";

/** The verified customer's recent orders, newest first ([] when the shop has none). */
export async function loadChatOrders(
  admin: SupabaseClient,
  tenantId: string,
  verifiedEmail: string,
  timeZone: string,
): Promise<ChatOrder[]> {
  const email = normalEmail(verifiedEmail);
  if (!email) return [];
  return withTenant(
    tenantId,
    async (scope) => {
      const [{ data: customerRows }, { data: byEmail }] = await Promise.all([
        scope.select("customers", "external_id, email").ilike("email", exactly(email)).limit(5),
        scope
          .select("orders", ORDER)
          .ilike("email", exactly(email))
          .order("processed_at", { ascending: false })
          .limit(MAX_ORDERS * 4),
      ]);
      const customerIds = matchCustomer(
        email,
        (customerRows ?? []) as unknown as { external_id: string; email: string | null }[],
      ).map((customer) => customer.external_id);
      const { data: byCustomer } =
        customerIds.length > 0
          ? await scope
              .select("orders", ORDER)
              .in("customer_external_id", customerIds)
              .order("processed_at", { ascending: false })
              .limit(MAX_ORDERS * 4)
          : { data: [] };
      const orders = ordersFor(
        email,
        customerIds,
        [...(byEmail ?? []), ...(byCustomer ?? [])].map((row) => ({
          ...(row as unknown as OrderRow),
          order_lines: null,
        })),
      ).slice(0, MAX_ORDERS);
      if (orders.length === 0) return [];
      const ids = orders.map((order) => order.id);
      // Shipping's part may fail on its own (a workspace without it): the orders still go.
      const soft = async <T>(run: () => PromiseLike<{ data: unknown }>): Promise<T[]> => {
        try {
          return ((await run()).data ?? []) as T[];
        } catch {
          return [];
        }
      };
      const [lines, ships] = await Promise.all([
        soft<LineRow>(() =>
          scope
            .select("order_lines", "order_id, title, quantity, variant_title")
            .in("order_id", ids)
            .limit(200),
        ),
        soft<ShipRow>(() =>
          scope
            .select("shipping_orders", "id, order_id, pickup, pickup_ready_at, picked_up_at")
            .in("order_id", ids),
        ),
      ]);
      const parcels =
        ships.length > 0
          ? await soft<ParcelRow>(() =>
              scope
                .select(
                  "shipments",
                  "shipping_order_id, carrier, tracking_number, shipped_at, voided_at",
                )
                .in(
                  "shipping_order_id",
                  ships.map((ship) => ship.id),
                )
                .order("shipped_at"),
            )
          : [];
      return chatOrdersFrom(orders, lines, ships, parcels, timeZone);
    },
    admin,
  );
}
