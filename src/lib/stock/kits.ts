/**
 * Kits: an item sold as its own shop variant that is really other items put
 * together. The recipe (`stock_kit_parts`) is all that is stored; a kit's
 * sales are shared out to its parts here, on read, as demand only. Nothing
 * here touches a count, a receipt or the shop.
 */
import type { SaleRow } from "./plan";

/** One line of a kit's recipe: `quantity` of `part_item_id` in each `kit_item_id`. */
export type KitPart = { kit_item_id: string; part_item_id: string; quantity: number };

/**
 * Each kit sale as one row per part, `units × quantity`, on the same day.
 * Sales of items that are not kits give nothing. Pure.
 */
export function kitSales(sales: SaleRow[], parts: KitPart[]): SaleRow[] {
  if (parts.length === 0 || sales.length === 0) return [];
  const recipes = new Map<string, KitPart[]>();
  for (const part of parts) {
    const list = recipes.get(part.kit_item_id);
    if (list) list.push(part);
    else recipes.set(part.kit_item_id, [part]);
  }
  const out: SaleRow[] = [];
  for (const sale of sales) {
    const recipe = recipes.get(sale.stock_item_id);
    if (!recipe) continue;
    const units = Number(sale.units);
    if (!(units > 0)) continue;
    for (const part of recipe) {
      out.push({ stock_item_id: part.part_item_id, day: sale.day, units: units * part.quantity });
    }
  }
  return out;
}
