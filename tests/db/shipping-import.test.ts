import type { PGlite } from "@electric-sql/pglite";
import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { readShippingImport, type ShippingImportRow } from "../../src/lib/shipping/import/history";
import { asService, asUser, createTestDb, createUser } from "./harness";

/**
 * Shipping history brought across (docs/shipping-import.md):
 *  - a look changes nothing; a press under a key happens once; the same file
 *    again changes nothing;
 *  - Redo's file and the earlier app's never count an order twice;
 *  - imported labels count in Sent's report, the To-ship strip and Money,
 *    and an order the app sent itself is counted from the app's record;
 *  - an imported label never reaches the shop: no claim hands one out and
 *    the table refuses to queue one;
 *  - only owners and admins of the workspace bring files in, and what was
 *    brought in stays in that workspace.
 */

type User = { id: string; email: string };

let db: PGlite;
let alice: User; // owner of A
let carol: User; // member of A
let bob: User; // owner of B
let tenantA: string;
let tenantB: string;

const NY = "America/New_York";

const REDO = [
  "Order,Customer,Order Date,Tracking Number,Delivery Status,Shipped Date,Shipping Selection,Rate,Shipping Paid by Customer,Shipping Margin",
  "#1001,Sam Example,11/20/2026,1Z0000000000000001,Delivered,11/23/2026,Standard,$9.40,$12.00,$2.60",
  "#1001,Sam Example,11/20/2026,1Z0000000000000002,Delivered,11/23/2026,Standard,$8.10,$12.00,$3.90",
  "1002,Kit Example,11/21/2026,1Z0000000000000003,In transit,11/24/2026,Express,15.25,10.00,-5.25",
  "#1009,Pat Example,11/21/2026,1Z0000000000000009,Delivered,11/24/2026,Standard,6.00,,",
].join("\n");

const HELPDESK = [
  "id,order_name,order_id,carrier,service_name,tracking_numbers,boxes,cost,list_cost,shipping_paid,order_total,order_created_at,requested_service,item_count,dest_state,dest_country,scan_verified,source,source_ref,status,created_at,voided_at",
  // Also in Redo's file: the same order, never twice.
  "43,#1001,,UPS,Ground,1Z0000000000000001 1Z0000000000000002,2,17.50,22.00,12.00,90.00,2026-11-20T14:00:00Z,Standard,3,TX,US,1,redo,r-1,purchased,2026-11-23T17:00:00Z,",
  "41,#2001,gid://shopify/Order/555001,USPS,Ground Advantage,9400100000000000000001,1,6.40,8.15,7.00,40.00,2026-11-25T14:00:00Z,Standard,2,NY,US,1,,,purchased,2026-11-26T15:00:00Z,",
  "42,#2002,,USPS,Priority,9400100000000000000002,1,9.85,12.40,0,25.00,2026-11-25T14:00:00Z,Standard,1,CA,US,0,,,voided,2026-11-26T15:00:00Z,2026-11-26T16:00:00Z",
  "44,#2003,,USPS,Priority,9400100000000000000003,1,11.00,13.00,8.00,25.00,2026-11-25T14:00:00Z,Express,1,CA,US,0,,,purchased,2026-11-27T15:00:00Z,",
].join("\n");

function rowsOf(text: string): ShippingImportRow[] {
  const read = readShippingImport(text, NY);
  if (!read.ok) throw new Error(read.error);
  return read.payload;
}

async function tenantFor(owner: User, name: string): Promise<string> {
  return asUser(db, owner, async (tx) => {
    const { rows } = await tx.query<{ id: string }>(
      "select id from public.create_tenant($1, 'America/New_York', 'USD')",
      [name],
    );
    return rows[0].id;
  });
}
const service = <T>(sql: string, params: unknown[] = []) =>
  asService(db, async (tx) => (await tx.query<T>(sql, params)).rows);
const as = <T>(user: User, sql: string, params: unknown[] = []) =>
  asUser(db, user, async (tx) => (await tx.query<T>(sql, params)).rows);

type Counts = {
  new: number;
  changed: number;
  same: number;
  matched: number;
  voided: number;
  repeated: boolean;
};
const bring = async (
  user: User,
  tenant: string,
  rows: ShippingImportRow[],
  confirm: boolean,
  key: string | null = null,
  format = "redo",
) =>
  (
    await as<{ r: Counts }>(
      user,
      "select public.import_shipping_history($1, $2::jsonb, $3, $4, 'history.csv', $5) as r",
      [tenant, JSON.stringify(rows), confirm, key, format],
    )
  )[0].r;

const imported = async (tenant: string) =>
  (
    await db.query<{ source_ref: string; voided_at: string | null; number: number }>(
      "select source_ref, voided_at, number from public.shipments where tenant_id = $1 and source = 'import' order by source_ref",
      [tenant],
    )
  ).rows;

async function order(tenant: string, id: string, name: string, shipping: string) {
  const { rows } = await db.query<{ id: string }>(
    `insert into public.orders (tenant_id, provider, external_id, name, processed_at, total_shipping)
     values ($1, 'shopify', $2, $3, '2026-11-20T12:00:00Z', $4) returning id`,
    [tenant, id, name, shipping],
  );
  return rows[0].id;
}

beforeAll(async () => {
  db = await createTestDb();
  alice = { id: await createUser(db, "alice@a.test"), email: "alice@a.test" };
  carol = { id: await createUser(db, "carol@a.test"), email: "carol@a.test" };
  bob = { id: await createUser(db, "bob@b.test"), email: "bob@b.test" };
  tenantA = await tenantFor(alice, "Alice Rugs");
  tenantB = await tenantFor(bob, "Bob Pottery");
  await db.query(
    "insert into public.memberships (tenant_id, user_id, role) values ($1, $2, 'member')",
    [tenantA, carol.id],
  );
  // Shop orders the files can match: by name, and by the shop's own id.
  await order(tenantA, "555003", "#1001", "12.00");
  await order(tenantA, "555001", "#2001", "7.00");
  // #1009's file has no shipping paid: the shop's figure fills in.
  await order(tenantA, "555009", "#1009", "4.50");
});

describe("bringing shipping history in", () => {
  it("a look says what would happen and changes nothing", async () => {
    const counts = await bring(alice, tenantA, rowsOf(REDO), false);
    expect(counts).toMatchObject({ new: 3, changed: 0, same: 0, matched: 2, repeated: false });
    expect(await imported(tenantA)).toEqual([]);
    expect(
      (await db.query("select 1 from public.shipping_imports where tenant_id = $1", [tenantA]))
        .rows,
    ).toEqual([]);
  });

  it("brings it in once under a key, and the same file again changes nothing", async () => {
    const key = randomUUID();
    expect(await bring(alice, tenantA, rowsOf(REDO), true, key)).toMatchObject({
      new: 3,
      repeated: false,
    });
    expect(await bring(alice, tenantA, rowsOf(REDO), true, key)).toMatchObject({
      new: 3,
      repeated: true,
    });
    expect(await bring(alice, tenantA, rowsOf(REDO), true, randomUUID())).toMatchObject({
      new: 0,
      changed: 0,
      same: 3,
    });
    const rows = await imported(tenantA);
    expect(rows.map((row) => row.source_ref)).toEqual(["redo:1001", "redo:1002", "redo:1009"]);
    // Numbered below the app's own, so its parcel numbers carry on.
    for (const row of rows) expect(row.number).toBeLessThan(0);
  });

  it("never counts an order twice across Redo's file and the earlier app's", async () => {
    const counts = await bring(alice, tenantA, rowsOf(HELPDESK), true, randomUUID(), "helpdesk");
    expect(counts).toMatchObject({ new: 3, changed: 1, same: 0, voided: 1 });
    const rows = await imported(tenantA);
    expect(rows.filter((row) => row.source_ref === "redo:1001")).toHaveLength(1);
    expect(rows.map((row) => row.source_ref)).toEqual([
      "helpdesk:41",
      "helpdesk:42",
      "helpdesk:44",
      "redo:1001",
      "redo:1002",
      "redo:1009",
    ]);
    expect(rows.find((row) => row.source_ref === "helpdesk:42")!.voided_at).not.toBeNull();
  });

  it("counts in the reports: voided labels never, each order's shipping once", async () => {
    // The To-ship strip's report adds up the same parcels as Sent's, over the same days.
    const [{ r }] = await as<{ r: Record<string, number> }>(
      alice,
      "select public.shipping_report($1, 366) as r",
      [tenantA],
    );
    const [{ same }] = await as<{ same: { now: Record<string, number> } }>(
      alice,
      "select public.shipping_dashboard($1, now() - interval '366 days', now() + interval '1 second', 'America/New_York') as same",
      [tenantA],
    );
    expect(r.parcels).toBe(same.now.parcels);
    expect(r.orders).toBe(same.now.orders);
    expect(Number(r.postage)).toBeCloseTo(Number(same.now.spend));
    expect(Number(r.collected)).toBeCloseTo(Number(same.now.collected));

    const [{ d }] = await as<{ d: Record<string, Record<string, number>> & { recent: unknown[] } }>(
      alice,
      "select public.shipping_dashboard($1, '2026-11-01T04:00:00Z', '2026-12-01T05:00:00Z', 'America/New_York') as d",
      [tenantA],
    );
    expect(d.now).toMatchObject({ labels: 6, parcels: 5, orders: 5 });
    expect(Number(d.now.spend)).toBeCloseTo(56.15);
    expect(Number(d.now.collected)).toBeCloseTo(41.5);
    // List prices known for 1001 (22.00 against 17.50) and 2001 (8.15 against 6.40), 2003 (13 against 11).
    expect(Number(d.now.savings)).toBeCloseTo(4.5 + 1.75 + 2);
    // Labels that cost more than the shopper paid: 1001, 1002, 1009, 2003.
    expect(d.now).toMatchObject({ compared: 5, over_paid: 4, scan_known: 3, scan_yes: 2 });
    expect(d.recent).toHaveLength(5);

    const money = await as<{ month: string; orders: string; collected_cents: string }>(
      alice,
      "select month::text, orders::text, collected_cents::text from public.money_shipping_by_month($1, '2026-01-01T05:00:00Z', '2027-01-01T05:00:00Z', 'America/New_York')",
      [tenantA],
    );
    expect(money).toEqual([{ month: "2026-11-01", orders: "5", collected_cents: "4150" }]);
  });

  it("keeps costs from a member who doesn't see them", async () => {
    await db.query("update public.tenants set tools_per_person = true where id = $1", [tenantA]);
    await db.query(
      "insert into public.member_tools (tenant_id, user_id, tools) values ($1, $2, '{shipping}') on conflict (tenant_id, user_id) do update set tools = excluded.tools",
      [tenantA, carol.id],
    );
    const [{ d }] = await as<{ d: { now: Record<string, unknown>; recent: object[] } }>(
      carol,
      "select public.shipping_dashboard($1, '2026-11-01T04:00:00Z', '2026-12-01T05:00:00Z', 'America/New_York') as d",
      [tenantA],
    );
    expect(d.now).toHaveProperty("labels", 6);
    for (const key of ["spend", "collected", "margin", "savings", "over_paid"]) {
      expect(d.now).not.toHaveProperty(key);
    }
    expect(d.recent[0]).not.toHaveProperty("cost");
    await db.query("update public.tenants set tools_per_person = false where id = $1", [tenantA]);
  });

  it("counts an order the app sent itself from the app's record", async () => {
    // The app sends #2001 too: the imported label for it drops out of the sums.
    const orderId = (
      await db.query<{ id: string }>(
        "select id from public.orders where tenant_id = $1 and external_id = '555001'",
        [tenantA],
      )
    ).rows[0].id;
    const so = (
      await db.query<{ id: string }>(
        `insert into public.shipping_orders (tenant_id, order_id, provider, external_id, placed_at, shipping_paid)
         values ($1, $2, 'shopify', '555001', '2026-11-20T12:00:00Z', 7.00) returning id`,
        [tenantA, orderId],
      )
    ).rows[0].id;
    await db.query(
      `insert into public.shipments (tenant_id, number, shipping_order_id, carrier, cost, shipped_at)
       values ($1, 1, $2, 'USPS', 5.00, '2026-11-26T15:00:00Z')`,
      [tenantA, so],
    );
    const [{ d }] = await as<{ d: { now: Record<string, number> } }>(
      alice,
      "select public.shipping_dashboard($1, '2026-11-01T04:00:00Z', '2026-12-01T05:00:00Z', 'America/New_York') as d",
      [tenantA],
    );
    expect(d.now).toMatchObject({ parcels: 5, orders: 5, labels: 6 });
    expect(Number(d.now.spend)).toBeCloseTo(56.15 - 6.4 + 5);
  });

  it("never hands an imported label to anything that tells the shop", async () => {
    // Even a row someone tried to queue is refused by the table.
    await expect(
      db.query(
        "update public.shipments set shop_status = 'pending' where tenant_id = $1 and source = 'import'",
        [tenantA],
      ),
    ).rejects.toThrow(/shipments_import_is_history/);
    await expect(
      db.query(
        "update public.shipments set shop_undo_status = 'pending' where tenant_id = $1 and source = 'import'",
        [tenantA],
      ),
    ).rejects.toThrow(/shipments_import_is_history/);
    // Undoing one here asks nothing of the shop.
    const [{ id }] = await service<{ id: string }>(
      "select id from public.shipments where tenant_id = $1 and source_ref = 'redo:1002'",
      [tenantA],
    );
    await as(alice, "select public.void_shipment($1)", [id]);
    const ids = new Set(
      (
        await service<{ id: string }>(
          "select id from public.shipments where tenant_id = $1 and source = 'import'",
          [tenantA],
        )
      ).map((row) => row.id),
    );
    const handed = [
      ...(await service<{ id: string }>("select id from public.claim_shipments_to_send(100)")),
      ...(await service<{ id: string }>("select id from public.claim_shipment_undos(100)")),
    ];
    expect(handed.filter((row) => ids.has(row.id))).toEqual([]);
    const after = await service<{ shop_status: string; shop_undo_status: string }>(
      "select shop_status, shop_undo_status from public.shipments where tenant_id = $1 and source = 'import'",
      [tenantA],
    );
    for (const row of after)
      expect(row).toEqual({ shop_status: "skipped", shop_undo_status: "none" });
    // A voided label stays voided when the file is brought in again.
    await bring(alice, tenantA, rowsOf(REDO), true, randomUUID());
    expect(
      (await imported(tenantA)).find((row) => row.source_ref === "redo:1002")!.voided_at,
    ).not.toBeNull();
  });

  it("is for owners and admins of the workspace, and stays in it", async () => {
    await expect(bring(carol, tenantA, rowsOf(REDO), false)).rejects.toThrow(/owners and admins/);
    await expect(bring(bob, tenantA, rowsOf(REDO), true, randomUUID())).rejects.toThrow(
      /owners and admins/,
    );
    expect(
      await as(bob, "select id from public.shipping_imports where tenant_id = $1", [tenantA]),
    ).toEqual([]);
    expect(
      await as(bob, "select id from public.shipments where tenant_id = $1", [tenantA]),
    ).toEqual([]);
    await expect(
      as(bob, "select public.shipping_dashboard($1, now() - interval '30 days', now())", [tenantA]),
    ).rejects.toThrow(/Workspace not found/);
    // A member reads the parcels but not the record of imports.
    expect(
      (await as(carol, "select id from public.shipping_imports where tenant_id = $1", [tenantA]))
        .length,
    ).toBe(0);
    expect(
      (await as(alice, "select id from public.shipping_imports where tenant_id = $1", [tenantA]))
        .length,
    ).toBeGreaterThan(0);
    // B's own import sees nothing of A's orders.
    expect(await bring(bob, tenantB, rowsOf(REDO), true, randomUUID())).toMatchObject({
      new: 3,
      matched: 0,
    });
  });
});
