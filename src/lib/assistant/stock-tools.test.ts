import { describe, expect, it } from "vitest";
import type { StockRow } from "../stock/plan";
import { pickReorderRows, reorderRowFacts, STOCK_TOOLS } from "./stock-tools";
import { toolsFor } from "./tools";

const member = (has: string[]) => ({
  manager: false,
  can: (module: string) => has.includes(module),
  onPlan: () => true,
});

const row = (over: Record<string, unknown>, plan: Record<string, unknown> = {}) =>
  ({
    name: "Yarn · Red",
    item: { sku: "Y-R", on_hand: 5, hidden: false, unit_cost: 3.5, own_cost: 4, price: 12 },
    supplier: { name: "Mill" },
    plan: { unitsPerDay: 0.4567, stockOutDate: null, reorderDate: null, isOverdue: false },
    suggestedQty: 24,
    onOrder: 0,
    due: true,
    closure: null,
    unitCost: 3.5,
    cost: { cents: 350 },
    price: 12,
    ...over,
    ...(Object.keys(plan).length
      ? {
          plan: {
            unitsPerDay: 1,
            stockOutDate: null,
            reorderDate: null,
            isOverdue: false,
            ...plan,
          },
        }
      : {}),
  }) as unknown as StockRow;

describe("Stock for the assistant", () => {
  it("is offered only to people who have Stock", () => {
    const names = (has: string[]) => toolsFor(member(has)).map((tool) => tool.name);
    for (const tool of STOCK_TOOLS) {
      expect(names(["stock"])).toContain(tool.name);
      expect(names(["helpdesk"])).not.toContain(tool.name);
    }
  });

  it("hands over no cost, price or value", () => {
    const facts = reorderRowFacts(row({}));
    expect(facts).toMatchObject({ name: "Yarn · Red", supplier: "Mill", sales_per_day: 0.46 });
    expect(JSON.stringify(facts)).not.toMatch(/cost|price|3\.5|350|12/);
  });

  it("picks out of stock items by name", () => {
    const rows = [
      row({ name: "B", item: { on_hand: 0, hidden: false, tracked: true } }),
      row({ name: "A", item: { on_hand: 0, hidden: false, tracked: true } }),
      row({ name: "C", item: { on_hand: 3, hidden: false, tracked: true } }),
    ];
    expect(pickReorderRows(rows, "out_of_stock", "2026-12-04").map((r) => r.name)).toEqual([
      "A",
      "B",
    ]);
  });
});
