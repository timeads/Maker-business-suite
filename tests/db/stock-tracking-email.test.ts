import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { asAnon, asService, asUser, createTestDb, createUser } from "./harness";

/**
 * Tracking numbers read from suppliers' emails: the worker files what it
 * found, a parcel it could place goes on its order with what's in it, the
 * rest wait for an owner or admin, a parcel handled once is never handled
 * again, and no workspace sees another's.
 */

type User = { id: string; email: string };

let db: PGlite;
let alice: User; // owner of A
let carol: User; // plain member of A
let bob: User; // owner of B
let tenantA: string;
let tenantB: string;
let a: { order: string; line: string; supplier: string };
let b: { order: string; line: string; supplier: string };

const UPS_1 = "1Z999AA10123456784";
const UPS_2 = "1Z999AA10123456785";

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
const one = async <T>(sql: string, params: unknown[] = []) =>
  (await db.query<T>(sql, params)).rows[0];

async function sentOrder(owner: User, tenant: string, prefix: string) {
  await service("select public.upsert_stock_items($1, 'shopify', $2::jsonb)", [
    tenant,
    JSON.stringify([
      {
        external_id: `${prefix}-v1`,
        inventory_item_id: `${prefix}-i1`,
        title: "Wool rug",
        sku: `${prefix}-RUG`,
        on_hand: 4,
        tracked: true,
      },
    ]),
  ]);
  const item = await one<{ id: string }>("select id from public.stock_items where tenant_id = $1", [
    tenant,
  ]);
  const [{ id: supplier }] = await as<{ id: string }>(
    owner,
    "select public.save_supplier($1, null, 'Hill Mill Yarns', null, 30, 30, 1, 'order', '') as id",
    [tenant],
  );
  const [{ number }] = await as<{ number: number }>(
    owner,
    "select public.create_purchase_order($1, $2, $3::jsonb, '') as number",
    [tenant, supplier, JSON.stringify([{ stock_item_id: item.id, qty: 10, unit_cost: 5 }])],
  );
  const order = await one<{ id: string }>(
    "select id from public.purchase_orders where tenant_id = $1 and number = $2",
    [tenant, number],
  );
  await as(owner, "select public.set_purchase_order_status($1, 'ordered')", [order.id]);
  const line = await one<{ id: string }>(
    "select id from public.purchase_order_lines where po_id = $1",
    [order.id],
  );
  return { order: order.id, line: line.id, supplier };
}

const file = (tenant: string, supplier: string, finds: unknown[]) =>
  service<{ r: { added: number; waiting: number } }>(
    "select public.file_stock_tracking($1, $2, $3::jsonb) as r",
    [tenant, supplier, JSON.stringify(finds)],
  ).then((rows) => rows[0].r);

const find = (over: Record<string, unknown>) => ({
  message_id: "m1",
  thread_id: "t1",
  tracking: UPS_1,
  carrier: "UPS",
  mode: "sea",
  eta: "2026-12-07",
  sent_at: "2026-11-10T02:00:00Z",
  subject: "Re: order",
  summary: "Wool rug 6",
  note: "From Hill Mill Yarns' email of Nov 10.",
  state: "added",
  ...over,
});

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
  a = await sentOrder(alice, tenantA, "a");
  b = await sentOrder(bob, tenantB, "b");
});

describe("tracking numbers from email", () => {
  it("puts a placed parcel on its order with the supplier's day and what's in it", async () => {
    const r = await file(tenantA, a.supplier, [
      find({ adds: [{ po_id: a.order, lines: [{ line_id: a.line, quantity: 6 }] }] }),
    ]);
    expect(r).toEqual({ added: 1, waiting: 0 });
    const parcel = await one<{ id: string; carrier: string; expected_on: string; note: string }>(
      "select id, carrier, expected_on::text, note from public.purchase_order_shipments where po_id = $1",
      [a.order],
    );
    expect(parcel).toMatchObject({ carrier: "UPS", expected_on: "2026-12-07" });
    expect(parcel.note).toMatch(/email of Nov 10/);
    expect(
      await one(
        "select quantity from public.purchase_order_shipment_items where shipment_id = $1",
        [parcel.id],
      ),
    ).toEqual({ quantity: 6 });
  });

  it("never handles the same parcel twice, even after it was taken off by hand", async () => {
    await db.query(
      "update public.purchase_order_shipments set removed_at = now() where po_id = $1",
      [a.order],
    );
    const r = await file(tenantA, a.supplier, [find({ adds: [{ po_id: a.order, lines: [] }] })]);
    expect(r).toEqual({ added: 0, waiting: 0 });
    expect(
      await one(
        "select count(*)::int as n from public.purchase_order_shipments where po_id = $1 and removed_at is null",
        [a.order],
      ),
    ).toEqual({ n: 0 });
  });

  it("refuses another workspace's order and keeps it waiting", async () => {
    const r = await file(tenantA, a.supplier, [
      find({ message_id: "m2", adds: [{ po_id: b.order, lines: [] }] }),
    ]);
    expect(r).toEqual({ added: 0, waiting: 1 });
    expect(
      await one("select count(*)::int as n from public.purchase_order_shipments where po_id = $1", [
        b.order,
      ]),
    ).toEqual({ n: 0 });
  });

  it("lets an owner place a waiting parcel or dismiss one, and nobody else", async () => {
    await file(tenantA, a.supplier, [
      find({
        message_id: "m3",
        tracking: UPS_2,
        state: "waiting",
        reason: "two orders",
        suggestions: [a.order, b.order],
      }),
    ]);
    const waiting = await as<{ id: string; suggestions: string[] }>(
      carol,
      "select id, suggestions from public.stock_tracking_finds where state = 'waiting' and tracking = $1",
      [UPS_2],
    );
    expect(waiting[0].suggestions).toEqual([a.order]);
    await expect(
      as(carol, "select public.place_stock_tracking($1, $2)", [waiting[0].id, a.order]),
    ).rejects.toThrow(/owners and admins/);
    await expect(
      as(bob, "select public.place_stock_tracking($1, $2)", [waiting[0].id, b.order]),
    ).rejects.toThrow(/owners and admins/);
    await as(alice, "select public.place_stock_tracking($1, $2)", [waiting[0].id, a.order]);
    expect(
      await one(
        "select carrier from public.purchase_order_shipments where po_id = $1 and tracking = $2",
        [a.order, UPS_2],
      ),
    ).toEqual({ carrier: "UPS" });
    await expect(
      as(alice, "select public.dismiss_stock_tracking($1)", [waiting[0].id]),
    ).rejects.toThrow(/dealt with already/);

    const [{ id: other }] = await as<{ id: string }>(
      alice,
      "select id from public.stock_tracking_finds where message_id = 'm2'",
    );
    await as(alice, "select public.dismiss_stock_tracking($1)", [other]);
    expect(
      await one("select state from public.stock_tracking_finds where id = $1", [other]),
    ).toEqual({ state: "dismissed" });
  });

  it("is written only by the worker and read only in its own workspace", async () => {
    await expect(
      as(alice, "select public.file_stock_tracking($1, $2, '[]'::jsonb)", [tenantA, a.supplier]),
    ).rejects.toThrow(/permission denied/);
    await expect(as(alice, "delete from public.stock_tracking_finds")).rejects.toThrow(
      /permission denied/,
    );
    await expect(file(tenantA, b.supplier, [find({ message_id: "x" })])).rejects.toThrow(
      /Supplier not found/,
    );
    expect(await as(bob, "select id from public.stock_tracking_finds")).toEqual([]);
    await expect(
      asAnon(db, (tx) => tx.query("select * from public.stock_tracking_finds")),
    ).rejects.toThrow(/permission denied/i);
  });
});
