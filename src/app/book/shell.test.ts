import { describe, expect, it } from "vitest";
import { priceWords } from "./shell";

describe("priceWords", () => {
  it("says where a shop-sold workshop is booked instead of calling it free", () => {
    expect(
      priceWords({ kind: "workshop", price_cents: 0, shop_product_id: "7911098744895" }, "USD"),
    ).toBe("Booked through our shop");
  });

  it("keeps the price for everything booked here", () => {
    expect(priceWords({ kind: "workshop", price_cents: 0 }, "USD")).toBe("Free");
    expect(priceWords({ kind: "workshop", price_cents: 9500 }, "USD")).toMatch(/95.*per place$/);
    expect(
      priceWords({ kind: "appointment", price_cents: 4000, shop_product_id: null }, "USD"),
    ).not.toMatch(/per place/);
  });
});
