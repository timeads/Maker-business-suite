import type Anthropic from "@anthropic-ai/sdk";
import { localDay } from "../bookings/slots";
import type { ModuleKey } from "../modules";
import { loadIncoming, loadStock } from "../stock/data";
import { isListed, isPlanned, itemName, type StockRow } from "../stock/plan";
import { loadIncomingForItems, memberReader } from "../stock/restock";
import type { ToolContext, ToolOutcome } from "./tools";

/**
 * Stock for the assistant: read only, with the member's own session, offered
 * only to people who have Stock. Every figure comes from the same loaders and
 * engine the Stock pages use (`loadStock`, `loadIncoming`,
 * `loadIncomingForItems`); nothing is worked out a second way. No costs,
 * prices or values are handed over, whoever asks.
 */

export const STOCK_TOOL_MODULE: Record<string, ModuleKey> = {
  find_stock_items: "stock",
  stock_reorder_list: "stock",
  incoming_stock_orders: "stock",
};

export const STOCK_TOOLS: Anthropic.Tool[] = [
  {
    name: "find_stock_items",
    description:
      "Finds items in Stock by words in their name or their SKU. For each: how many are on the shelf, whether it is kept in stock, and what is on order for it (units, whether it has shipped, the expected day and whether it's late). Use it for 'do we have…', 'how many … left' and 'when is … back'.",
    input_schema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Words from the item's name, or its SKU." },
      },
      required: ["query"],
      additionalProperties: false,
    },
  },
  {
    name: "stock_reorder_list",
    description:
      "The reorder list from Stock's own sums. `order_now`: items whose order-by day is within two weeks or past, with how many to order; `running_out`: items expected to sell out within 30 days; `out_of_stock`: items with none on the shelf. Each row has the supplier, on-hand count, sales per day, sell-out day, order-by day, suggested order, units already on order and any supplier closure that moved the date.",
    input_schema: {
      type: "object",
      properties: {
        which: { type: "string", enum: ["order_now", "running_out", "out_of_stock"] },
      },
      required: ["which"],
      additionalProperties: false,
    },
  },
  {
    name: "incoming_stock_orders",
    description:
      "Purchase orders that are on their way: each order's reference, supplier, units still to check in, whether it has shipped or arrived, the expected day and whether it's late. Oldest expected first.",
    input_schema: { type: "object", properties: {}, additionalProperties: false },
  },
];

const json = (value: unknown) => JSON.stringify(value);
const fail = (message: string): ToolOutcome => ({ content: message, isError: true });

const isoDay = (date: Date | null) =>
  date
    ? `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`
    : null;

/** One reorder row as the assistant reads it: no costs, prices or values. */
export function reorderRowFacts(row: StockRow) {
  return {
    name: row.name,
    sku: row.item.sku,
    supplier: row.supplier?.name ?? null,
    on_hand: row.item.on_hand,
    sales_per_day: Math.round(row.plan.unitsPerDay * 100) / 100,
    sell_out_day: isoDay(row.plan.stockOutDate),
    order_by_day: isoDay(row.plan.reorderDate),
    overdue: row.plan.isOverdue,
    suggested_order: row.suggestedQty,
    on_order: row.onOrder,
    supplier_closure: row.closure
      ? `${row.closure.name} (${row.closure.startsOn} to ${row.closure.endsOn})`
      : null,
  };
}

/** Which rows a reorder question means, in the order to read them. Pure. */
export function pickReorderRows(
  rows: StockRow[],
  which: "order_now" | "running_out" | "out_of_stock",
  today: string,
): StockRow[] {
  const by = (day: (row: StockRow) => Date | null) => (a: StockRow, b: StockRow) =>
    (day(a)?.getTime() ?? Infinity) - (day(b)?.getTime() ?? Infinity);
  if (which === "order_now") {
    return rows
      .filter((row) => isPlanned(row) && row.due && row.suggestedQty > 0)
      .sort(by((row) => row.plan.reorderDate));
  }
  if (which === "running_out") {
    const [y, m, d] = today.split("-").map(Number);
    const limit = new Date(y, m - 1, d + 30).getTime();
    return rows
      .filter(
        (row) =>
          isPlanned(row) &&
          row.item.on_hand > 0 &&
          row.plan.stockOutDate !== null &&
          row.plan.stockOutDate.getTime() <= limit,
      )
      .sort(by((row) => row.plan.stockOutDate));
  }
  return rows
    .filter((row) => isListed(row) && row.item.on_hand <= 0)
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Runs one of the Stock tools, or returns null when `name` isn't one. */
export async function runStockTool(
  name: string,
  args: Record<string, unknown>,
  ctx: ToolContext,
): Promise<ToolOutcome | null> {
  if (!STOCK_TOOL_MODULE[name]) return null;
  if (!ctx.can("stock")) return fail(`There is no tool called ${name}.`);
  const tenant = ctx.tenant;
  try {
    if (name === "find_stock_items") {
      const query = String(args.query ?? "")
        .replace(/[%_,()\\*]/g, " ")
        .trim()
        .slice(0, 80);
      if (query.length < 2) return fail("Give at least two characters to search for.");
      const { data, error } = await ctx.supabase
        .from("stock_items")
        .select("id, title, variant_title, sku, on_hand, hidden, dont_reorder, product_status")
        .eq("tenant_id", tenant.id)
        .or(`title.ilike.%${query}%,variant_title.ilike.%${query}%,sku.ilike.%${query}%`)
        .order("title")
        .limit(20);
      if (error) return fail("Stock couldn't be searched just now.");
      const items = (data ?? []) as {
        id: string;
        title: string;
        variant_title: string | null;
        sku: string | null;
        on_hand: number;
        hidden: boolean;
        dont_reorder: boolean | null;
        product_status: string | null;
      }[];
      const today = localDay(new Date(), tenant.timezone);
      const incoming = await loadIncomingForItems(
        memberReader(ctx.supabase, tenant.id),
        items.map((item) => ({
          id: item.id,
          name: itemName(item),
          sku: item.sku,
          onHand: item.on_hand,
        })),
        today,
      );
      return {
        content: json({
          today,
          items: items.map((item) => {
            const more = incoming.get(item.id);
            return {
              name: itemName(item),
              sku: item.sku,
              on_hand: item.on_hand,
              kept_in_stock:
                !item.hidden && !item.dont_reorder && item.product_status !== "ARCHIVED",
              on_order: more
                ? {
                    units: more.incoming,
                    stage: more.stage,
                    expected_day: more.expected,
                    late: more.late,
                  }
                : null,
            };
          }),
          note: items.length === 0 ? "No item matches those words." : undefined,
        }),
      };
    }

    if (name === "stock_reorder_list") {
      const which =
        args.which === "running_out" || args.which === "out_of_stock" ? args.which : "order_now";
      const { rows, today } = await loadStock(ctx.supabase, tenant);
      const picked = pickReorderRows(rows, which, today);
      return {
        content: json({
          today,
          count: picked.length,
          items: picked.slice(0, 40).map(reorderRowFacts),
          note:
            picked.length > 40
              ? `Showing the first 40 of ${picked.length}; the full list is on the Stock page.`
              : picked.length === 0
                ? "Nothing on this list."
                : undefined,
        }),
      };
    }

    const { incoming } = await loadIncoming(ctx.supabase, tenant);
    return {
      content: json({
        orders: incoming.slice(0, 40).map((order) => ({
          reference: order.reference ?? `PO ${order.number}`,
          supplier: order.supplierName,
          units_to_check_in: order.units,
          stage: order.stage,
          expected_day: order.expected,
          late: order.late,
          days_late: order.late ? order.daysLate : undefined,
          ordered_on: order.orderedOn,
          parcels: order.shipments.length,
        })),
        note: incoming.length === 0 ? "No orders on their way." : undefined,
      }),
    };
  } catch {
    return fail("Stock couldn't be read just now.");
  }
}
