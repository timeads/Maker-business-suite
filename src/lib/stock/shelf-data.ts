import type { SupabaseClient } from "@supabase/supabase-js";
import { shelfCosts, toCents, type LandedOrder, type ShelfCost } from "./landed";

/**
 * Orders that brought something in, with what each line cost, how much of it
 * arrived and what one of it weighs: what `shelfCosts` needs. Read as the
 * member (row-level security decides), so only owners and admins, who see
 * costs, should call it. Allowed to fail as a whole: the caller shows nothing.
 */
export async function loadLandedOrders(
  supabase: SupabaseClient,
  tenantId: string,
): Promise<LandedOrder[]> {
  const { data, error } = await supabase
    .from("purchase_orders")
    .select(
      "id, number, reference, created_at, shipping_cost, status, purchase_order_lines(id, stock_item_id, qty_ordered, qty_received, unit_cost, stock_items(weight_grams))",
    )
    .eq("tenant_id", tenantId)
    .in("status", ["ordered", "partial", "closed"])
    .order("created_at", { ascending: false })
    .limit(400);
  if (error) throw new Error(error.message);
  type Row = {
    id: string;
    number: number;
    reference: string | null;
    created_at: string;
    shipping_cost: number | string | null;
    purchase_order_lines: {
      id: string;
      stock_item_id: string | null;
      qty_ordered: number;
      qty_received: number;
      unit_cost: number | string | null;
      stock_items: { weight_grams: number | null } | null;
    }[];
  };
  return ((data ?? []) as unknown as Row[]).map((o) => ({
    id: o.id,
    number: o.number,
    reference: o.reference ?? `Order ${o.number}`,
    madeAt: o.created_at,
    shippingCents: toCents(o.shipping_cost) ?? 0,
    lines: (o.purchase_order_lines ?? []).map((l) => ({
      id: l.id,
      stockItemId: l.stock_item_id,
      qty: l.qty_ordered,
      qtyReceived: l.qty_received,
      unitCents: toCents(l.unit_cost) ?? 0,
      grams: l.stock_items?.weight_grams ?? null,
    })),
  }));
}

export type ShelfRow = ShelfCost & {
  title: string;
  sku: string | null;
  /** The cost the shop has now, in cents; null when it has none. */
  shopCents: number | null;
  canSend: boolean;
};

/** Every item that has arrived on an order, its cost on the shelf beside the shop's. */
export async function loadShelfRows(
  supabase: SupabaseClient,
  tenantId: string,
): Promise<ShelfRow[]> {
  const costs = shelfCosts(await loadLandedOrders(supabase, tenantId));
  const ids = [...costs.keys()];
  const rows: ShelfRow[] = [];
  for (let i = 0; i < ids.length; i += 200) {
    const { data, error } = await supabase
      .from("stock_items")
      .select("id, title, variant_title, sku, unit_cost, inventory_item_id, hidden")
      .eq("tenant_id", tenantId)
      .in("id", ids.slice(i, i + 200));
    if (error) throw new Error(error.message);
    for (const item of (data ?? []) as {
      id: string;
      title: string;
      variant_title: string | null;
      sku: string | null;
      unit_cost: number | string | null;
      inventory_item_id: string | null;
      hidden: boolean | null;
    }[]) {
      const cost = costs.get(item.id);
      if (!cost || item.hidden) continue;
      rows.push({
        ...cost,
        title: [item.title, item.variant_title].filter(Boolean).join(" · "),
        sku: item.sku,
        shopCents: toCents(item.unit_cost),
        canSend: Boolean(item.inventory_item_id),
      });
    }
  }
  return rows.sort((a, b) => a.title.localeCompare(b.title));
}

/** "$8.14" from cents. */
export const centsWords = (cents: number) =>
  `$${Math.floor(cents / 100).toLocaleString("en-US")}.${String(cents % 100).padStart(2, "0")}`;
