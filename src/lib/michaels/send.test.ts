import { describe, expect, it } from "vitest";
import { planSends, type LiveFigures, type SendListing } from "./send";

// Made-up SKUs and figures: nothing here is a real seller's.
const now = new Date("2027-03-01T15:00:00Z");
const minutesAgo = (m: number) => new Date(now.getTime() - m * 60_000).toISOString();
const settings = { units_held_back: 1, jobs: { stock: true, prices: true } };

const listing = (over: Partial<SendListing> = {}): SendListing => ({
  sellerSku: "SKU-1",
  listingStatus: "ACTIVE",
  itemId: "item-1",
  michaelsQty: null,
  michaelsPrice: null,
  lastQtySent: null,
  lastQtySentAt: null,
  lastPriceSent: null,
  lastPriceSentAt: null,
  ...over,
});
const live = (entries: Record<string, LiveFigures>) => new Map(Object.entries(entries));

describe("what a live look sends", () => {
  it("sends the live count less the units held back, and the shop's price to the cent", () => {
    const plan = planSends(
      [listing()],
      live({ "item-1": { available: 5, price: "12.5" } }),
      settings,
      now,
    );
    expect(plan.stock).toEqual([{ sellerSkuNumber: "SKU-1", availableQuantity: 4 }]);
    expect(plan.prices).toEqual([{ sellerSkuNumber: "SKU-1", price: "12.50" }]);
  });

  it("never sends below zero", () => {
    const plan = planSends(
      [listing()],
      live({ "item-1": { available: -3, price: "1" } }),
      settings,
      now,
    );
    expect(plan.stock[0].availableQuantity).toBe(0);
  });

  it("leaves alone an item with no live count, and a missing or zero price", () => {
    const plan = planSends(
      [listing(), listing({ sellerSku: "SKU-2", itemId: "item-2" })],
      live({ "item-1": { available: null, price: "0" } }),
      settings,
      now,
    );
    expect(plan.stock).toEqual([]);
    expect(plan.prices).toEqual([]);
    expect(plan.counts.stock).toMatchObject({ checked: 2, skipped: 2, due: 0 });
    expect(plan.counts.prices).toMatchObject({ checked: 2, skipped: 2, due: 0 });
  });

  it("skips what isn't matched, has no seller SKU, or is archived on Michaels", () => {
    const plan = planSends(
      [
        listing({ itemId: null }),
        listing({ sellerSku: null }),
        listing({ listingStatus: "archived" }),
      ],
      live({ "item-1": { available: 5, price: "2" } }),
      settings,
      now,
    );
    expect(plan.stock).toEqual([]);
    expect(plan.counts.stock?.checked).toBe(0);
  });

  it("sends a seller SKU listed twice once", () => {
    const plan = planSends(
      [listing(), listing()],
      live({ "item-1": { available: 5, price: "2" } }),
      settings,
      now,
    );
    expect(plan.stock).toHaveLength(1);
    expect(plan.prices).toHaveLength(1);
  });

  it("doesn't send what is already right and was sent recently", () => {
    const plan = planSends(
      [
        listing({
          michaelsQty: 4,
          michaelsPrice: "12.50",
          lastQtySent: 4,
          lastQtySentAt: minutesAgo(30),
          lastPriceSent: "12.5",
          lastPriceSentAt: minutesAgo(600),
        }),
      ],
      live({ "item-1": { available: 5, price: "12.50" } }),
      settings,
      now,
    );
    expect(plan.stock).toEqual([]);
    expect(plan.prices).toEqual([]);
    expect(plan.counts.stock?.same).toBe(1);
    expect(plan.counts.prices?.same).toBe(1);
  });

  it("sends again when the figure changed, when Michaels shows something else, or when it's due", () => {
    const sent = {
      lastQtySent: 4,
      lastQtySentAt: minutesAgo(30),
      lastPriceSent: "12.50",
      lastPriceSentAt: minutesAgo(60),
    };
    const at = (over: Partial<SendListing>, figures: LiveFigures) =>
      planSends([listing({ ...sent, ...over })], live({ "item-1": figures }), settings, now);
    // The shop's count moved.
    expect(at({}, { available: 3, price: "12.50" }).stock).toHaveLength(1);
    // Michaels shows another count (an order there, or changed by hand).
    expect(at({ michaelsQty: 7 }, { available: 5, price: "12.50" }).stock).toHaveLength(1);
    // An hour since the stock went; a day since the price went.
    expect(
      at({ lastQtySentAt: minutesAgo(61) }, { available: 5, price: "12.50" }).stock,
    ).toHaveLength(1);
    expect(
      at({ lastPriceSentAt: minutesAgo(24 * 60 + 1) }, { available: 5, price: "12.50" }).prices,
    ).toHaveLength(1);
    expect(at({ michaelsPrice: "13.00" }, { available: 5, price: "12.50" }).prices).toHaveLength(1);
    expect(at({}, { available: 5, price: "12.75" }).prices).toHaveLength(1);
  });

  it("sends only the jobs that are switched on", () => {
    const plan = planSends(
      [listing()],
      live({ "item-1": { available: 5, price: "2" } }),
      { units_held_back: 0, jobs: { stock: true, prices: false } },
      now,
    );
    expect(plan.stock).toHaveLength(1);
    expect(plan.prices).toEqual([]);
    expect(plan.counts.prices).toBeNull();
  });
});
