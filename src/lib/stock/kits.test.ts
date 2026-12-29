import { describe, expect, it } from "vitest";
import { kitSales, type KitPart } from "./kits";

const recipe: KitPart[] = [
  { kit_item_id: "kit", part_item_id: "machine", quantity: 1 },
  { kit_item_id: "kit", part_item_id: "frame", quantity: 1 },
  { kit_item_id: "kit", part_item_id: "cloth", quantity: 1 },
];

describe("kit sales", () => {
  it("turns one kit sale into a row per part on the same day", () => {
    const rows = kitSales([{ stock_item_id: "kit", day: "2026-12-01", units: 2 }], recipe);
    expect(rows).toEqual([
      { stock_item_id: "machine", day: "2026-12-01", units: 2 },
      { stock_item_id: "frame", day: "2026-12-01", units: 2 },
      { stock_item_id: "cloth", day: "2026-12-01", units: 2 },
    ]);
  });

  it("doubles the units for a part used twice", () => {
    const rows = kitSales(
      [{ stock_item_id: "kit", day: "2026-12-01", units: "3" }],
      [{ kit_item_id: "kit", part_item_id: "cloth", quantity: 2 }],
    );
    expect(rows).toEqual([{ stock_item_id: "cloth", day: "2026-12-01", units: 6 }]);
  });

  it("adds up two kits that share a part", () => {
    const rows = kitSales(
      [
        { stock_item_id: "kit", day: "2026-12-01", units: 1 },
        { stock_item_id: "old-kit", day: "2026-12-01", units: 4 },
        { stock_item_id: "frame", day: "2026-12-01", units: 9 },
      ],
      [...recipe, { kit_item_id: "old-kit", part_item_id: "frame", quantity: 1 }],
    );
    const frame = rows
      .filter((row) => row.stock_item_id === "frame")
      .reduce((n, row) => n + Number(row.units), 0);
    expect(frame).toBe(5);
  });

  it("gives nothing without recipes", () => {
    expect(kitSales([{ stock_item_id: "kit", day: "2026-12-01", units: 2 }], [])).toEqual([]);
  });
});
