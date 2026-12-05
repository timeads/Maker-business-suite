import { describe, expect, it } from "vitest";
import {
  allocateShipmentItems,
  buildShopOrderInput,
  cleanTrackingNumber,
  isShopOrderFor,
  toMichaelsCarrier,
} from "./orders-in";
import type { MichaelsOrder } from "./types";

const NUMBER = "THP1000000000000001-2";

const order = (over: Partial<MichaelsOrder> = {}): MichaelsOrder =>
  ({
    orderNumber: NUMBER,
    status: "PENDING_CONFIRMATION",
    currency: "USD",
    firstName: "Sam",
    lastName: "Example",
    phone: "5550000000",
    address1: "1 Sample St",
    address2: null,
    suite: "Apt 2",
    city: "Springfield",
    state: "PA",
    zipCode: "19000",
    countryCode: "US",
    shippingHandlingCharge: "5.00",
    estimatedTax: "1.20",
    totalDiscount: "0",
    userId: 12345,
    createdTime: "1760659200000", // 2025-10-17T00:00:00Z
    promiseShipDate: "1760832000000", // 2025-10-19T00:00:00Z
    orderLines: [
      {
        orderItemId: "1234567890123456789",
        sellerSkuNumber: "SKU-A",
        skuNumber: "111",
        quantity: "2",
        price: "9.99",
      },
    ],
    ...over,
  }) as MichaelsOrder;

const resolveAll = () => "gid://shopify/ProductVariant/1";
const TZ = "America/New_York";

describe("isShopOrderFor", () => {
  it("matches our tag, the source identifier and the note, but not a longer number", () => {
    const n = NUMBER;
    expect(isShopOrderFor({ tags: [`michaels:${n}`], note: null }, n)).toBe(true);
    expect(isShopOrderFor({ tags: [`Michaels:${n}`], note: null }, n)).toBe(true);
    expect(isShopOrderFor({ tags: [], note: null, sourceIdentifier: n }, n)).toBe(true);
    expect(isShopOrderFor({ tags: [], note: null, sourceIdentifier: `${n}0` }, n)).toBe(false);
    expect(isShopOrderFor({ tags: [], note: `Source Order ID: ${n}` }, n)).toBe(true);
    expect(isShopOrderFor({ tags: [], note: `Source Order ID: ${n}\r\nCarrier: Other` }, n)).toBe(
      true,
    );
    expect(isShopOrderFor({ tags: [], note: `Source Order ID: ${n}0` }, n)).toBe(false);
    expect(isShopOrderFor({ tags: [], note: `Source Order ID: ${n}-1` }, n)).toBe(false);
    expect(isShopOrderFor({ tags: null, note: null }, n)).toBe(false);
  });
});

describe("buildShopOrderInput", () => {
  it("builds a paid order identified the way the earlier imports were, with no sourceName", () => {
    const r = buildShopOrderInput(order(), resolveAll, TZ);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.order).toMatchObject({
      currency: "USD",
      financialStatus: "PAID",
      processedAt: "2025-10-17T00:00:00.000Z",
      sourceIdentifier: NUMBER,
      note: `Source Order ID: ${NUMBER}`,
      tags: ["Michaels", `michaels:${NUMBER}`],
      shippingAddress: {
        firstName: "Sam",
        address2: "Apt 2",
        provinceCode: "PA",
        zip: "19000",
        countryCode: "US",
      },
      lineItems: [
        {
          variantId: "gid://shopify/ProductVariant/1",
          requiresShipping: true,
          quantity: 2,
          priceSet: { shopMoney: { amount: "9.99", currencyCode: "USD" } },
          properties: [{ name: "Michaels item ID", value: "1234567890123456789" }],
        },
      ],
      shippingLines: [
        {
          title: "STANDARD",
          code: "STANDARD",
          source: "michael",
          priceSet: { shopMoney: { amount: "5.00" } },
        },
      ],
      taxLines: [
        { rate: "0.0601", priceSet: { shopMoney: { amount: "1.20" } }, channelLiable: true },
      ],
    });
    expect(r.order).not.toHaveProperty("sourceName");
    expect(r.order).not.toHaveProperty("customer");
    expect(r.order).not.toHaveProperty("discountCode");
    expect(r.buyer).toEqual({ firstName: "Sam", lastName: "Example" });
    // Ship-by day in the workspace's time, with its label (Oct 19 00:00Z = Oct 18 ET).
    expect(r.order.customAttributes).toEqual([
      { key: "channel", value: "michael" },
      { key: "userId", value: "12345" },
      { key: "promiseShipDate", value: "2025-10-18 ET" },
    ]);
    expect(r.options).toEqual({
      inventoryBehaviour: "DECREMENT_IGNORING_POLICY",
      sendReceipt: false,
      sendFulfillmentReceipt: false,
    });
  });

  it("adds the discount as a fixed code and leaves out a zero tax", () => {
    const r = buildShopOrderInput(
      order({ totalDiscount: "2.50", estimatedTax: "0" }),
      resolveAll,
      TZ,
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.order.discountCode).toEqual({
      itemFixedDiscountCode: {
        code: "MICHAELS",
        amountSet: { shopMoney: { amount: "2.50", currencyCode: "USD" } },
      },
    });
    expect(r.order).not.toHaveProperty("taxLines");
  });

  it("makes nothing when any line has no matching item", () => {
    const r = buildShopOrderInput(
      order({
        orderLines: [
          { orderItemId: "1", sellerSkuNumber: "SKU-A", quantity: 1, price: 1 },
          { orderItemId: "2", sellerSkuNumber: "MYSTERY", quantity: 1, price: 1 },
        ],
      } as Partial<MichaelsOrder>),
      (sku) => (sku === "SKU-A" ? "v" : null),
      TZ,
    );
    expect(r.ok).toBe(false);
    expect(!r.ok && r.error).toContain("MYSTERY");
  });

  it("refuses other currencies, empty orders and zero quantities", () => {
    expect(buildShopOrderInput(order({ currency: "CAD" }), resolveAll, TZ).ok).toBe(false);
    expect(buildShopOrderInput(order({ orderLines: [] }), resolveAll, TZ).ok).toBe(false);
    expect(
      buildShopOrderInput(
        order({
          orderLines: [{ orderItemId: "1", sellerSkuNumber: "SKU-A", quantity: 0, price: 1 }],
        } as Partial<MichaelsOrder>),
        resolveAll,
        TZ,
      ).ok,
    ).toBe(false);
  });

  it("has no buyer when Michaels sent no name", () => {
    const r = buildShopOrderInput(order({ firstName: null, lastName: "  " }), resolveAll, TZ);
    expect(r.ok && r.buyer).toBeNull();
  });
});

describe("carriers and tracking", () => {
  it("maps the shop's carrier names to what Michaels takes", () => {
    expect(toMichaelsCarrier("UPS")).toBe("UPS");
    expect(toMichaelsCarrier("FedEx")).toBe("FEDEX");
    expect(toMichaelsCarrier("USPS")).toBe("USPS");
    expect(toMichaelsCarrier("United States Postal Service")).toBe("USPS");
    expect(toMichaelsCarrier("DHL Express")).toBeNull();
    expect(toMichaelsCarrier(null)).toBeNull();
  });

  it("drops spaces and refuses tracking numbers Michaels won't take", () => {
    expect(cleanTrackingNumber("1Z 999 AA1 0123456784")).toBe("1Z999AA10123456784");
    expect(cleanTrackingNumber("NotProvided")).toBe("NotProvided");
    expect(cleanTrackingNumber("ABC#123")).toBeNull();
    expect(cleanTrackingNumber("")).toBeNull();
    expect(cleanTrackingNumber(null)).toBeNull();
  });
});

describe("allocateShipmentItems", () => {
  const lines = [
    { orderItemId: "a", shopSku: "SKU-A", quantity: 4, fulfilledQuantity: 1 },
    { orderItemId: "b", shopSku: "SKU-A", quantity: 2, fulfilledQuantity: 0 },
    { orderItemId: "c", shopSku: "SKU-B", quantity: 1, fulfilledQuantity: 0 },
  ];

  it("fills what is left to ship line by line for the same SKU", () => {
    expect(
      allocateShipmentItems(
        [
          { sku: "sku-a", quantity: 4 },
          { sku: "SKU-B", quantity: 1 },
        ],
        lines,
      ),
    ).toEqual({
      items: [
        { orderItemId: "a", quantity: 3 },
        { orderItemId: "b", quantity: 1 },
        { orderItemId: "c", quantity: 1 },
      ],
      unallocated: [],
    });
  });

  it("hands back what doesn't fit instead of shipping too many", () => {
    const r = allocateShipmentItems(
      [
        { sku: "SKU-B", quantity: 2 },
        { sku: "EXTRA", quantity: 1 },
        { sku: null, quantity: 1 },
      ],
      lines,
    );
    expect(r.items).toEqual([{ orderItemId: "c", quantity: 1 }]);
    expect(r.unallocated).toEqual(["SKU-B ×1", "EXTRA ×1", "(no SKU) ×1"]);
  });
});
