import { describe, expect, it } from "vitest";
import {
  guessShippingFormat,
  orderName,
  readCents,
  readLocalMoment,
  readShippingImport,
  shopOrderId,
} from "./history";

const NY = "America/New_York";

const REDO = [
  "Order,Customer,Order Date,Tracking Number,Delivery Status,Shipped Date,Shipping Selection,Rate,Shipping Paid by Customer,Shipping Margin",
  "#1001,Sam Example,11/20/2026,1Z0000000000000001,Delivered,11/23/2026,Standard,$9.40,$12.00,$2.60",
  "#1001,Sam Example,11/20/2026,1Z0000000000000002,Delivered,11/23/2026,Standard,$8.10,$12.00,$3.90",
  "1002,Kit Example,11/21/2026 9:15 AM,1Z0000000000000003,In transit,11/24/2026 4:05 PM,Express,15.25,0,-15.25",
  "#1003,Lee Example,11/22/2026,1Z0000000000000004,Voided,11/24/2026,Standard,7.00,5.00,-2.00",
].join("\n");

const HELPDESK = [
  "id,order_name,order_id,carrier,service_name,tracking_numbers,boxes,cost,list_cost,shipping_paid,order_total,order_created_at,requested_service,item_count,dest_state,dest_country,scan_verified,source,source_ref,status,created_at,voided_at",
  "41,#2001,gid://shopify/Order/555001,USPS,Ground Advantage,9400100000000000000001,1,6.40,8.15,7.00,40.00,2026-10-01T14:00:00Z,Standard,2,ny,us,1,,,purchased,2026-10-02T15:00:00Z,",
  "42,#2002,gid://shopify/Order/555002,USPS,Priority,9400100000000000000002,1,9.85,12.40,0,25.00,2026-10-03T14:00:00Z,Standard,1,CA,US,0,,,voided,2026-10-04T15:00:00Z,2026-10-04T16:00:00Z",
  "43,#1001,gid://shopify/Order/555003,UPS,Ground,1Z0000000000000001 1Z0000000000000002,2,17.50,,12.00,90.00,2026-11-20T14:00:00Z,Standard,3,TX,US,1,redo,r-1,purchased,2026-11-23T17:00:00Z,",
].join("\n");

describe("reading what's in a cell", () => {
  it("reads money, in cents", () => {
    expect(readCents("$1,200.50", "rate")).toBe(120050);
    expect(readCents("4.5", "rate")).toBe(450);
    expect(readCents("0", "rate")).toBe(0);
    expect(readCents("", "rate")).toBeNull();
    expect(() => readCents("-3.00", "rate")).toThrow(/less than zero/);
    expect(() => readCents("twelve", "rate")).toThrow(/isn't an amount/);
  });

  it("reads a date without a zone as the workspace's own clock, across a clock change", () => {
    // Noon in New York, on either side of the change in November.
    expect(readLocalMoment("10/31/2026", NY)).toBe("2026-10-31T16:00:00.000Z");
    expect(readLocalMoment("11/23/2026", NY)).toBe("2026-11-23T17:00:00.000Z");
    expect(readLocalMoment("11/23/2026 3:45 PM", NY)).toBe("2026-11-23T20:45:00.000Z");
    expect(readLocalMoment("2026-11-23 15:45", NY)).toBe("2026-11-23T20:45:00.000Z");
    expect(readLocalMoment("Nov 23, 2026, 3:45 PM", NY)).toBe("2026-11-23T20:45:00.000Z");
    // The hour skipped in March is read as the hour after.
    expect(readLocalMoment("3/8/2026 2:30 AM", NY)).toBe("2026-03-08T07:30:00.000Z");
    // A cell with its own zone is that moment.
    expect(readLocalMoment("2026-11-23T15:45:00Z", NY)).toBe("2026-11-23T15:45:00.000Z");
    expect(readLocalMoment("2/30/2026", NY)).toBeNull();
    expect(readLocalMoment("soon", NY)).toBeNull();
  });

  it("knows an order however its number is written, and the shop's id from a gid", () => {
    expect(orderName("1001")).toEqual({ shown: "#1001", key: "1001" });
    expect(orderName(" #1001 ")).toEqual({ shown: "#1001", key: "1001" });
    expect(orderName("")).toBeNull();
    expect(shopOrderId("gid://shopify/Order/555001")).toBe("555001");
    expect(shopOrderId("555001")).toBe("555001");
    expect(shopOrderId("")).toBeNull();
  });

  it("tells the two files apart by their headings", () => {
    expect(guessShippingFormat(["order", "customer", "tracking_number", "rate"])).toBe("redo");
    expect(guessShippingFormat(["id", "order_name", "tracking_numbers", "cost"])).toBe("helpdesk");
    expect(guessShippingFormat(["sku", "qty"])).toBeNull();
  });
});

describe("Redo's shipping export", () => {
  const read = readShippingImport(REDO, NY);

  it("adds each order's boxes up and takes what the shopper paid once", () => {
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(read.format).toBe("redo");
    expect(read.read).toBe(4);
    expect(read.problems).toEqual([]);
    const first = read.payload.find((row) => row.ref === "redo:1001")!;
    expect(first).toMatchObject({
      order_name: "#1001",
      carrier: "UPS",
      service: "UPS · Redo",
      requested_service: "Standard",
      tracking: "1Z0000000000000001 1Z0000000000000002",
      boxes: 2,
      cost: "17.50",
      shipping_paid: "12.00",
      order_created_at: "2026-11-20T17:00:00.000Z",
      shipped_at: "2026-11-23T17:00:00.000Z",
      voided_at: null,
    });
    expect(read.payload.find((row) => row.ref === "redo:1002")).toMatchObject({
      order_name: "#1002",
      cost: "15.25",
      shipping_paid: "0.00",
      shipped_at: "2026-11-24T21:05:00.000Z",
    });
  });

  it("never keeps the shopper's name", () => {
    expect(JSON.stringify(read)).not.toMatch(/Example/);
  });

  it("keeps an order whose only box was voided as undone", () => {
    if (!read.ok) return;
    expect(read.payload.find((row) => row.ref === "redo:1003")!.voided_at).not.toBeNull();
  });

  it("lists rows it can't use, by line", () => {
    const broken = readShippingImport(
      [
        "Order,Tracking Number,Rate,Shipped Date",
        ",1Z1,5.00,11/23/2026",
        "#9,1Z2,lots,11/23/2026",
        "#10,1Z3,5.00,",
      ].join("\n"),
      NY,
    );
    expect(broken.ok).toBe(true);
    if (!broken.ok) return;
    expect(broken.payload).toEqual([]);
    expect(broken.problems.map((problem) => problem.line)).toEqual([2, 3, 4]);
  });
});

describe("the earlier app's labels", () => {
  const read = readShippingImport(HELPDESK, NY);

  it("keeps each label by its id, voided ones as undone", () => {
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(read.format).toBe("helpdesk");
    expect(read.problems).toEqual([]);
    expect(read.payload.find((row) => row.ref === "helpdesk:41")).toMatchObject({
      order_name: "#2001",
      order_external_id: "555001",
      carrier: "USPS",
      service: "Ground Advantage",
      cost: "6.40",
      list_cost: "8.15",
      shipping_paid: "7.00",
      item_count: 2,
      dest_region: "NY",
      dest_country: "US",
      scan_verified: true,
      shipped_at: "2026-10-02T15:00:00.000Z",
      voided_at: null,
    });
    expect(read.payload.find((row) => row.ref === "helpdesk:42")).toMatchObject({
      scan_verified: false,
      voided_at: "2026-10-04T16:00:00.000Z",
    });
  });

  it("files a label bought through Redo under the same order as Redo's own file", () => {
    if (!read.ok) return;
    const redo = read.payload.find((row) => row.ref === "redo:1001")!;
    expect(redo).toMatchObject({ boxes: 2, cost: "17.50", shipping_paid: "12.00" });
    const fromRedo = readShippingImport(REDO, NY);
    if (!fromRedo.ok) return;
    expect(fromRedo.payload.map((row) => row.ref)).toContain(redo.ref);
  });

  it("adds a Redo order's several labels up, its shipping paid once", () => {
    const two = readShippingImport(
      [
        "id,order_name,order_id,carrier,service_name,tracking_numbers,boxes,cost,list_cost,shipping_paid,source,status,created_at,voided_at",
        "1,#3001,,UPS,Ground,1ZA,1,6.00,7.00,10.00,redo,purchased,2026-11-01T15:00:00Z,",
        "2,#3001,,UPS,Ground,1ZB,1,5.00,6.00,10.00,redo,purchased,2026-11-01T15:05:00Z,",
        "3,#3001,,UPS,Ground,1ZC,1,5.00,6.00,10.00,redo,voided,2026-11-01T14:00:00Z,2026-11-01T14:30:00Z",
      ].join("\n"),
      NY,
    );
    expect(two.ok).toBe(true);
    if (!two.ok) return;
    expect(two.payload).toHaveLength(1);
    expect(two.payload[0]).toMatchObject({
      ref: "redo:3001",
      boxes: 2,
      cost: "11.00",
      list_cost: "13.00",
      shipping_paid: "10.00",
      tracking: "1ZA 1ZB",
      voided_at: null,
    });
  });

  it("refuses a file it doesn't know", () => {
    expect(readShippingImport("sku,qty\nA,1", NY)).toMatchObject({ ok: false });
  });
});
