import { describe, expect, it } from "vitest";
import { mapShopifyShipping } from "./shopify-sync";

type Order = Parameters<typeof mapShopifyShipping>[0][number];
const order = (over: Partial<Order>): Order =>
  ({
    legacyResourceId: "1",
    displayFinancialStatus: "PAID",
    note: null,
    shippingAddress: null,
    billingAddress: null,
    shippingLines: { nodes: [{ title: "Studio pickup" }] },
    lineItems: { nodes: [] },
    ...over,
  }) as Order;

describe("who an order is for", () => {
  it("a pickup with no shipping address is named from the billing address", () => {
    const [row] = mapShopifyShipping([order({ billingAddress: { name: "Anna Ladd" } })]);
    expect(row.recipient).toBe("Anna Ladd");
    expect(row.address1).toBeNull();
  });

  it("a posted order keeps the shipping address's name", () => {
    const [row] = mapShopifyShipping([
      order({
        billingAddress: { name: "Who Paid" },
        shippingAddress: {
          name: "Who Gets It",
          company: null,
          address1: "12 Mill Lane",
          address2: null,
          city: "Hudson",
          provinceCode: "NY",
          zip: "12534",
          countryCodeV2: "US",
          phone: null,
        },
      }),
    ]);
    expect(row.recipient).toBe("Who Gets It");
  });

  it("no name anywhere stays empty", () => {
    expect(mapShopifyShipping([order({})])[0].recipient).toBeNull();
  });
});
