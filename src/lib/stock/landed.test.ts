import { describe, expect, it } from "vitest";
import { orderLanded, shareCents, shelfCosts, toCents, type LandedOrder } from "./landed";

const order = (over: Partial<LandedOrder> = {}): LandedOrder => ({
  id: "o1",
  reference: "KA-1",
  number: 1,
  madeAt: "2026-12-11T00:00:00Z",
  shippingCents: 0,
  lines: [],
  ...over,
});
const line = (
  id: string,
  qty: number,
  unitCents: number,
  grams: number | null,
  qtyReceived = qty,
) => ({ id, stockItemId: `item-${id}`, qty, qtyReceived, unitCents, grams });

describe("sharing shipping to the cent", () => {
  it("adds up exactly, the odd cents to the largest remainders", () => {
    expect(shareCents(100, [1, 1, 1])).toEqual([34, 33, 33]);
    expect(shareCents(87882, [504])).toEqual([87882]);
    expect(shareCents(1000, [3, 1])).toEqual([750, 250]);
    expect(shareCents(0, [1, 2])).toEqual([0, 0]);
    expect(shareCents(500, [0, 0])).toEqual([0, 0]);
  });
});

describe("cost on the shelf for one order", () => {
  it("is the supplier's price plus the shipping for one (a single-product order)", () => {
    // 504 cones of wool at $6.40, $878.82 of freight on the invoice.
    const { by, lines } = orderLanded(
      order({ shippingCents: 87882, lines: [line("wool", 504, 640, 454)] }),
    );
    expect(by).toBe("weight");
    expect(lines.get("wool")).toEqual({
      shippingCents: 87882,
      shippingEachCents: 174,
      eachCents: 814,
    });
  });

  it("shares by weight: a heavy item carries more of the freight", () => {
    const { lines } = orderLanded(
      order({
        shippingCents: 10000,
        // 10 machines at 2,722 g and 100 cones at 454 g.
        lines: [line("machine", 10, 9200, 2722), line("cone", 100, 640, 454)],
      }),
    );
    const machine = lines.get("machine")!;
    const cone = lines.get("cone")!;
    expect(machine.shippingCents + cone.shippingCents).toBe(10000);
    expect(machine.shippingCents).toBe(3748); // 27,220 of 72,620 g
    expect(machine.eachCents).toBe(9575);
    expect(cone.eachCents).toBe(703);
  });

  it("shares by units when any item has no weight, and says so", () => {
    const { by, lines } = orderLanded(
      order({ shippingCents: 3000, lines: [line("a", 10, 100, null), line("b", 20, 100, 500)] }),
    );
    expect(by).toBe("units");
    expect(lines.get("a")!.shippingCents).toBe(1000);
    expect(lines.get("b")!.shippingCents).toBe(2000);
  });

  it("is the supplier's price alone with no shipping written", () => {
    const { by, lines } = orderLanded(order({ lines: [line("a", 3, 750, 454)] }));
    expect(by).toBe("none");
    expect(lines.get("a")!.eachCents).toBe(750);
  });
});

describe("each item's cost on the shelf", () => {
  it("comes from the latest order it arrived on, not one still on its way", () => {
    const august = order({
      id: "aug",
      reference: "KA-AUG",
      madeAt: "2026-08-01T00:00:00Z",
      shippingCents: 35625,
      lines: [line("wool", 216, 640, 454)],
    });
    const december = order({
      id: "dec",
      reference: "KA-DEC",
      madeAt: "2026-12-11T00:00:00Z",
      shippingCents: 87882,
      lines: [line("wool", 504, 640, 454)],
    });
    const coming = order({
      id: "jan",
      reference: "KA-JAN",
      madeAt: "2027-01-05T00:00:00Z",
      shippingCents: 50000,
      lines: [line("wool", 100, 640, 454, 0)],
    });
    const costs = shelfCosts([august, coming, december]);
    expect(costs.get("item-wool")).toMatchObject({
      eachCents: 814,
      supplierCents: 640,
      shippingEachCents: 174,
      by: "weight",
      order: { reference: "KA-DEC" },
    });
  });

  it("reads money as cents", () => {
    expect(toCents("7.50")).toBe(750);
    expect(toCents(878.82)).toBe(87882);
    expect(toCents(null)).toBeNull();
    expect(toCents("-1")).toBeNull();
  });
});
