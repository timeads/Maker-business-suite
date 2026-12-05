import { describe, expect, it } from "vitest";
import { MichaelsApiError, type MichaelsClient } from "./client";
import { DEFAULT_MICHAELS_SETTINGS, type MichaelsSettings } from "./config";
import {
  runOrderWork,
  type Blocked,
  type OrderDb,
  type OrderShop,
  type StoredOrder,
} from "./orders-run";
import {
  ShopRefusedError,
  ShopUnsureError,
  type ShopFulfilment,
  type ShopOrderRef,
} from "./shop-orders";
import type { MichaelsOrder } from "./types";

const NOW = new Date("2026-12-01T15:00:00Z");
const FROM = "2026-12-01T00:00:00Z";
const settings: MichaelsSettings = { ...DEFAULT_MICHAELS_SETTINGS, orders_from: FROM };
const OPEN_ALL: Blocked = { bring_in: null, confirm: null, tracking: null };

const order = (n: string, over: Partial<MichaelsOrder> = {}): MichaelsOrder =>
  ({
    orderNumber: n,
    status: "PENDING_CONFIRMATION",
    currency: "USD",
    firstName: "Sam",
    lastName: "Example",
    address1: "1 Sample St",
    city: "Springfield",
    state: "PA",
    zipCode: "19000",
    countryCode: "US",
    shippingHandlingCharge: "5.00",
    estimatedTax: "0",
    totalDiscount: "0",
    createdTime: String(Date.parse("2026-12-01T10:00:00Z")),
    orderLines: [
      {
        orderItemId: "L1",
        sellerSkuNumber: "SKU-A",
        skuNumber: "1",
        quantity: "2",
        price: "9.99",
        fulfilledQuantity: "0",
      },
    ],
    ...over,
  }) as MichaelsOrder;

function fakeMichaels(answer: (path: string, body: unknown) => unknown = () => []) {
  const calls: { path: string; body: unknown }[] = [];
  const client: MichaelsClient = {
    request: async <T>(_m: string, path: string, req?: { body?: unknown }) => {
      calls.push({ path, body: req?.body });
      return answer(path, req?.body) as T;
    },
  };
  return { client, calls };
}

function fakeShop(
  over: Partial<OrderShop> & {
    hits?: Record<string, ShopOrderRef[]>;
    fulfils?: Record<string, ShopFulfilment[]>;
  } = {},
) {
  const made: Record<string, unknown>[] = [];
  const shop: OrderShop = {
    search: async (n) => over.hits?.[n] ?? [],
    create: async (o) => {
      made.push(o);
      return { id: `gid://shopify/Order/${made.length}`, name: `#${1000 + made.length}` };
    },
    fulfilments: async (id) => over.fulfils?.[id] ?? [],
    ...over,
  };
  return { shop, made };
}

function fakeDb(
  opts: {
    blocked?: Blocked;
    stored?: StoredOrder[];
    begin?: string | null;
    beginShip?: Awaited<ReturnType<OrderDb["beginShipment"]>>;
  } = {},
) {
  const log: { fn: string; args: unknown[] }[] = [];
  const note =
    (fn: string, ret?: unknown) =>
    async (...args: unknown[]) => {
      log.push({ fn, args });
      return ret as never;
    };
  const db: OrderDb = {
    blocked: async () => opts.blocked ?? OPEN_ALL,
    stored: async () => opts.stored ?? [],
    link: note("link", true),
    beginImport: note("beginImport", opts.begin ?? null),
    finishImport: note("finishImport"),
    noteConfirms: note("noteConfirms"),
    beginShipment: note("beginShipment", opts.beginShip ?? { id: "s1" }),
    finishShipment: note("finishShipment"),
    shipmentSeen: note("shipmentSeen"),
    flag: note("flag"),
  };
  const calls = (fn: string) => log.filter((l) => l.fn === fn).map((l) => l.args);
  return { db, calls };
}

const resolve = () => "gid://shopify/ProductVariant/9";
const shopSku = (s: string | null) => s;

const run = (
  orders: MichaelsOrder[],
  parts: { client: MichaelsClient; shop: OrderShop | null; db: OrderDb },
) =>
  runOrderWork(
    {
      client: parts.client,
      settings,
      now: NOW,
      timeZone: "America/New_York",
      shop: parts.shop,
      db: parts.db,
    },
    orders,
    resolve,
    shopSku,
  );

const linked = (n: string, id = "gid://shopify/Order/77"): StoredOrder => ({
  order_number: n,
  shop_order_id: id,
  import_state: null,
  import_tries: 0,
  import_error: null,
});

describe("runOrderWork: bringing orders in", () => {
  it("links an order already in the shop instead of making it again", async () => {
    const { client } = fakeMichaels();
    const { shop, made } = fakeShop({
      hits: {
        A1: [
          {
            id: "gid://shopify/Order/5",
            name: "#5",
            tags: [],
            note: "Source Order ID: A10",
            sourceIdentifier: null,
          },
          {
            id: "gid://shopify/Order/6",
            name: "#6",
            tags: ["michaels:A1"],
            note: null,
            sourceIdentifier: null,
          },
        ],
      },
    });
    const { db, calls } = fakeDb();
    const { counts } = await run([order("A1")], { client, shop, db });
    expect(made).toHaveLength(0);
    expect(calls("link")).toEqual([["A1", "gid://shopify/Order/6", "#6"]]);
    expect(calls("beginImport")).toHaveLength(0);
    expect(counts.linked).toBe(1);
    // Linked and waiting: it is confirmed.
    expect(counts.confirmed).toBe(1);
  });

  it("makes a missing order once, after the database's claim", async () => {
    const { client, calls: michaels } = fakeMichaels();
    const { shop, made } = fakeShop();
    const { db, calls } = fakeDb();
    const { counts } = await run([order("A2")], { client, shop, db });
    expect(made).toHaveLength(1);
    expect(made[0]).toMatchObject({ sourceIdentifier: "A2", financialStatus: "PAID" });
    expect(calls("beginImport")).toEqual([["A2"]]);
    expect(calls("finishImport")).toEqual([
      ["A2", "done", { id: "gid://shopify/Order/1", name: "#1001" }, null],
    ]);
    expect(counts.created).toBe(1);
    expect(michaels.find((c) => c.path === "/order/confirm")?.body).toEqual({
      orderNumbers: ["A2"],
    });
  });

  it("makes nothing while bringing in is switched off, but still links", async () => {
    const { client, calls: michaels } = fakeMichaels();
    const { shop, made } = fakeShop();
    const { db, calls } = fakeDb({
      blocked: { bring_in: "switched_off", confirm: "switched_off", tracking: "switched_off" },
    });
    const { counts } = await run([order("A3")], { client, shop, db });
    expect(made).toHaveLength(0);
    expect(calls("beginImport")).toHaveLength(0);
    expect(counts.searched).toBe(1);
    expect(michaels).toHaveLength(0);
  });

  it("doesn't make the order when the database says no", async () => {
    const { client } = fakeMichaels();
    const { shop, made } = fakeShop();
    const { db, calls } = fakeDb({ begin: "in_shop" });
    await run([order("A4")], { client, shop, db });
    expect(made).toHaveLength(0);
    expect(calls("finishImport")).toHaveLength(0);
  });

  it("writes down a lost answer as unsure and flags it for a person", async () => {
    const { client } = fakeMichaels();
    const { shop } = fakeShop({
      create: async () => {
        throw new ShopUnsureError("no answer");
      },
    });
    const { db, calls } = fakeDb();
    const { counts } = await run([order("A5")], { client, shop, db });
    expect(calls("finishImport")[0]?.slice(0, 2)).toEqual(["A5", "unsure"]);
    expect(counts.create_unsure).toBe(1);
    const [, flags] = calls("flag")[0] as [string[], { order_number: string; words: string }[]];
    expect(flags[0]?.order_number).toBe("A5");
    expect(flags[0]?.words).toMatch(/didn't hear back/);
  });

  it("writes down a refusal as failed", async () => {
    const { client } = fakeMichaels();
    const { shop } = fakeShop({
      create: async () => {
        throw new ShopRefusedError("Your shop turned it down: bad address");
      },
    });
    const { db, calls } = fakeDb();
    const { counts } = await run([order("A6")], { client, shop, db });
    expect(calls("finishImport")[0]).toEqual([
      "A6",
      "failed",
      null,
      "Your shop turned it down: bad address",
    ]);
    expect(counts.create_failed).toBe(1);
  });

  it("never asks again by itself for an order left unsure", async () => {
    const { client } = fakeMichaels();
    const { shop, made } = fakeShop();
    const { db, calls } = fakeDb({
      stored: [
        {
          order_number: "A7",
          shop_order_id: null,
          import_state: "unsure",
          import_tries: 1,
          import_error: null,
        },
      ],
    });
    await run([order("A7")], { client, shop, db });
    expect(made).toHaveLength(0);
    expect(calls("beginImport")).toHaveLength(0);
  });

  it("makes nothing for an order with an item it can't match", async () => {
    const { client } = fakeMichaels();
    const { shop, made } = fakeShop();
    const { db, calls } = fakeDb();
    await runOrderWork(
      { client, settings, now: NOW, timeZone: "America/New_York", shop, db },
      [order("A8")],
      () => null,
      shopSku,
    );
    expect(made).toHaveLength(0);
    expect(calls("beginImport")).toHaveLength(0);
  });

  it("keeps going without a customer record when the shop won't make one", async () => {
    const { client } = fakeMichaels();
    const { shop, made } = fakeShop({
      createCustomer: async () => {
        throw new Error("no");
      },
    });
    const { db } = fakeDb();
    await run([order("A9")], { client, shop, db });
    expect(made).toHaveLength(1);
    expect(made[0]).not.toHaveProperty("customer");
  });
});

describe("runOrderWork: tracking back to Michaels", () => {
  const fulfilment = (over: Partial<ShopFulfilment> = {}): ShopFulfilment => ({
    id: "gid://shopify/Fulfillment/1",
    status: "SUCCESS",
    createdAt: "2026-12-01T12:00:00Z",
    trackingInfo: [{ company: "UPS", number: "1Z 999 AA1 0123456784" }],
    lines: [{ sku: "SKU-A", quantity: 2 }],
    ...over,
  });

  it("sends a new shipment once, with the items it carried", async () => {
    const { client, calls: michaels } = fakeMichaels();
    const { shop } = fakeShop({ fulfils: { "gid://shopify/Order/77": [fulfilment()] } });
    const { db, calls } = fakeDb({ stored: [linked("B1")] });
    const { counts } = await run([order("B1", { status: "READY_TO_SHIP" })], { client, shop, db });
    expect(calls("beginShipment")[0]?.[0]).toMatchObject({
      orderNumber: "B1",
      carrier: "UPS",
      tracking: "1Z999AA10123456784",
      items: [{ order_item_id: "L1", quantity: 2 }],
    });
    expect(michaels.filter((c) => c.path === "/order/shipped")).toHaveLength(1);
    expect(calls("finishShipment")).toEqual([["s1", "sent", null]]);
    expect(counts.shipped).toBe(1);
  });

  it("only notes a shipment Michaels already has", async () => {
    const { client, calls: michaels } = fakeMichaels();
    const { shop } = fakeShop({ fulfils: { "gid://shopify/Order/77": [fulfilment()] } });
    const { db, calls } = fakeDb({ stored: [linked("B2")] });
    await run(
      [
        order("B2", {
          status: "READY_TO_SHIP",
          shipments: [{ trackingNumber: "1Z999AA10123456784" }],
        } as Partial<MichaelsOrder>),
      ],
      { client, shop, db },
    );
    expect(calls("shipmentSeen")).toHaveLength(1);
    expect(calls("beginShipment")).toHaveLength(0);
    expect(michaels).toHaveLength(0);
  });

  it("leaves shipments from before the start time to the other app", async () => {
    const { client, calls: michaels } = fakeMichaels();
    const { shop } = fakeShop({
      fulfils: { "gid://shopify/Order/77": [fulfilment({ createdAt: "2026-11-30T12:00:00Z" })] },
    });
    const { db, calls } = fakeDb({ stored: [linked("B3")] });
    await run([order("B3", { status: "READY_TO_SHIP" })], { client, shop, db });
    expect(calls("beginShipment")).toHaveLength(0);
    expect(michaels).toHaveLength(0);
  });

  it("doesn't send a carrier Michaels won't take", async () => {
    const { client, calls: michaels } = fakeMichaels();
    const { shop } = fakeShop({
      fulfils: {
        "gid://shopify/Order/77": [
          fulfilment({ trackingInfo: [{ company: "DHL", number: "123" }] }),
        ],
      },
    });
    const { db, calls } = fakeDb({ stored: [linked("B4")] });
    const { counts } = await run([order("B4", { status: "READY_TO_SHIP" })], { client, shop, db });
    expect(calls("beginShipment")).toHaveLength(0);
    expect(michaels).toHaveLength(0);
    expect(counts.needs_a_person).toBe(1);
  });

  it("writes down a lost answer from Michaels as unsure, and its refusal as failed", async () => {
    const { client } = fakeMichaels(() => {
      throw new MichaelsApiError("timed out", "NETWORK", 0, "/order/shipped");
    });
    const { shop } = fakeShop({ fulfils: { "gid://shopify/Order/77": [fulfilment()] } });
    const { db, calls } = fakeDb({ stored: [linked("B5")] });
    await run([order("B5", { status: "READY_TO_SHIP" })], { client, shop, db });
    expect(calls("finishShipment")[0]?.slice(0, 2)).toEqual(["s1", "unsure"]);

    const refused = fakeMichaels(() => {
      throw new MichaelsApiError("bad tracking", "INVALID", 400, "/order/shipped");
    });
    const second = fakeDb({ stored: [linked("B6")] });
    await run([order("B6", { status: "READY_TO_SHIP" })], {
      client: refused.client,
      shop,
      db: second.db,
    });
    expect(second.calls("finishShipment")[0]?.slice(0, 2)).toEqual(["s1", "failed"]);
  });

  it("sends nothing the database has already claimed", async () => {
    const { client, calls: michaels } = fakeMichaels();
    const { shop } = fakeShop({ fulfils: { "gid://shopify/Order/77": [fulfilment()] } });
    const { db } = fakeDb({
      stored: [linked("B7")],
      beginShip: { blocked: "known", state: "sent", tries: 1 },
    });
    await run([order("B7", { status: "READY_TO_SHIP" })], { client, shop, db });
    expect(michaels).toHaveLength(0);
  });

  it("sends nothing while tracking is switched off", async () => {
    const { client, calls: michaels } = fakeMichaels();
    const { shop } = fakeShop({ fulfils: { "gid://shopify/Order/77": [fulfilment()] } });
    const { db, calls } = fakeDb({
      stored: [linked("B8")],
      blocked: { bring_in: null, confirm: null, tracking: "switched_off" },
    });
    await run([order("B8", { status: "READY_TO_SHIP" })], { client, shop, db });
    expect(calls("beginShipment")).toHaveLength(0);
    expect(michaels).toHaveLength(0);
  });
});

describe("runOrderWork: confirming", () => {
  it("writes down which confirms Michaels turned down", async () => {
    const { client } = fakeMichaels((path) =>
      path === "/order/confirm"
        ? [{ orderNumber: "C2", errorCode: "BAD", errorMessage: "nope" }]
        : [],
    );
    const { shop } = fakeShop();
    const { db, calls } = fakeDb({
      stored: [linked("C1", "gid://shopify/Order/1"), linked("C2", "gid://shopify/Order/2")],
    });
    const { counts } = await run([order("C1"), order("C2")], { client, shop, db });
    expect(calls("noteConfirms")[0]?.[0]).toEqual([
      { order_number: "C1", error: null },
      { order_number: "C2", error: "BAD: nope" },
    ]);
    expect(counts.confirmed).toBe(1);
    expect(counts.confirm_failed).toBe(1);
  });
});
