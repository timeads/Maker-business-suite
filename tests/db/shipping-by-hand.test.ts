import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { asService, asUser, createTestDb, createUser } from "./harness";

/**
 * Shipments made by hand (`create_manual_shipment`): a to-ship row with no
 * shop order behind it. Anyone on the team makes one, once per request key,
 * numbered H1001, H1002…; a parcel for it is never queued for the shop; it
 * can be removed only while nothing has gone; and none of it reaches across
 * workspaces.
 */
type User = { id: string; email: string };

let db: PGlite;
let alice: User; // owner of A
let carol: User; // member of A
let bob: User; // owner of B
let tenantA: string;
let tenantB: string;

const service = <T>(sql: string, params: unknown[] = []) =>
  asService(db, async (tx) => (await tx.query<T>(sql, params)).rows);
const as = <T>(user: User, sql: string, params: unknown[] = []) =>
  asUser(db, user, async (tx) => (await tx.query<T>(sql, params)).rows);

async function tenantFor(owner: User, name: string): Promise<string> {
  const [{ id }] = await as<{ id: string }>(
    owner,
    "select id from public.create_tenant($1, 'America/New_York', 'USD')",
    [name],
  );
  return id;
}

let keys = 0;
const key = () => `00000000-0000-4000-8000-${String(++keys).padStart(12, "0")}`;

const shipTo = {
  recipient: "Robin Weaver",
  address1: "12 Loom Street",
  city: "Philadelphia",
  region: "pa",
  postal_code: "19103",
  country_code: "us",
};

const make = (
  who: User,
  tenant: string,
  requestKey: string,
  to: Record<string, unknown> = shipTo,
  items: unknown[] = [{ title: "Sample yarn", qty: 2 }],
) =>
  as<{ id: string }>(
    who,
    "select public.create_manual_shipment($1, $2, $3::jsonb, $4::jsonb, 'A gift') as id",
    [tenant, requestKey, JSON.stringify(to), JSON.stringify(items)],
  ).then((rows) => rows[0].id);

const row = (id: string) =>
  db
    .query<{
      name: string;
      provider: string;
      order_id: string | null;
      region: string;
      country_code: string;
      items: { line_id: string; title: string; qty: number; left: number }[];
      units_left: number;
    }>(
      "select name, provider, order_id, region, country_code, items, units_left from public.shipping_orders where id = $1",
      [id],
    )
    .then((r) => r.rows[0]);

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
});

describe("making a shipment by hand", () => {
  it("anyone on the team makes one, numbered, with no shop order behind it", async () => {
    const first = await make(alice, tenantA, key());
    const second = await make(carol, tenantA, key(), shipTo, []);
    expect(await row(first)).toMatchObject({
      name: "H1001",
      provider: "manual",
      order_id: null,
      region: "PA",
      country_code: "US",
      units_left: 2,
      items: [{ line_id: "h1", title: "Sample yarn", qty: 2, left: 2 }],
    });
    // Nothing said what's in it: one parcel.
    expect(await row(second)).toMatchObject({
      name: "H1002",
      units_left: 1,
      items: [{ title: "Parcel", qty: 1 }],
    });
  });

  it("a second press with the same key finds the first", async () => {
    const k = key();
    const once = await make(alice, tenantA, k);
    expect(await make(alice, tenantA, k)).toBe(once);
  });

  it("asks for what a label needs", async () => {
    await expect(make(alice, tenantA, key(), { ...shipTo, address1: " " })).rejects.toThrow(
      /street address/,
    );
    await expect(make(alice, tenantA, key(), { ...shipTo, region: "" })).rejects.toThrow(
      /the state/,
    );
  });

  it("only in your own workspace", async () => {
    await expect(make(bob, tenantA, key())).rejects.toThrow(/not found/i);
  });
});

describe("sending it", () => {
  it("a parcel for it is never queued for the shop, and then it can't be removed", async () => {
    const id = await make(alice, tenantA, key());
    const [{ n }] = await as<{ n: number }>(
      alice,
      "select public.record_shipment($1, $2, 'USPS', 'Ground', '9400', null, 7, '[]'::jsonb, '', true, true) as n",
      [tenantA, id],
    );
    const { rows } = await db.query<{ shop_status: string }>(
      "select shop_status from public.shipments where tenant_id = $1 and number = $2",
      [tenantA, n],
    );
    expect(rows[0].shop_status).toBe("skipped");
    expect((await row(id)).units_left).toBe(0);
    await expect(as(alice, "select public.remove_manual_shipment($1)", [id])).rejects.toThrow(
      /already on this one/,
    );
  });

  it("one made by mistake can be removed while nothing has gone", async () => {
    const id = await make(carol, tenantA, key());
    await expect(as(bob, "select public.remove_manual_shipment($1)", [id])).rejects.toThrow();
    await as(carol, "select public.remove_manual_shipment($1)", [id]);
    expect(await row(id)).toBeUndefined();
  });

  it("a shop's order is never removed this way", async () => {
    await service(
      "select public.upsert_commerce_batch($1, 'shopify', '[]'::jsonb, '[]'::jsonb, $2::jsonb)",
      [
        tenantB,
        JSON.stringify([
          {
            external_id: "5001",
            name: "#5001",
            processed_at: "2026-11-20T22:00:00Z",
            currency: "USD",
            net_sales: 40,
            total: 40,
            lines: [],
          },
        ]),
      ],
    );
    await service("select public.upsert_shipping_orders($1, 'shopify', $2::jsonb)", [
      tenantB,
      JSON.stringify([
        {
          external_id: "5001",
          recipient: "Sam",
          address1: "1 Mill Lane",
          city: "Brooklyn",
          region: "NY",
          postal_code: "11201",
          country_code: "us",
          paid: true,
          items: [{ line_id: "l1", title: "Clay", variant: null, sku: "C", qty: 1, left: 1 }],
        },
      ]),
    ]);
    const { rows } = await db.query<{ id: string }>(
      "select id from public.shipping_orders where tenant_id = $1 and external_id = '5001'",
      [tenantB],
    );
    await expect(as(bob, "select public.remove_manual_shipment($1)", [rows[0].id])).rejects.toThrow(
      /made by hand/,
    );
    // And Bob's workspace sees none of Alice's.
    const seen = await as<{ n: number }>(
      bob,
      "select count(*)::int as n from public.shipping_orders where provider = 'manual'",
    );
    expect(seen[0].n).toBe(0);
  });
});

describe("changing it", () => {
  const edit = (who: User, id: string, to: Record<string, unknown>, note = "") =>
    as(who, "select public.update_manual_shipment($1, $2::jsonb, $3)", [
      id,
      JSON.stringify(to),
      note,
    ]);
  const phoneOf = (id: string) =>
    db
      .query<{ phone: string | null; note: string | null; city: string }>(
        "select phone, note, city from public.shipping_orders where id = $1",
        [id],
      )
      .then((r) => r.rows[0]);
  const quote = (tenant: string, id: string, status: string) =>
    db
      .query<{ id: string }>(
        `insert into public.shipping_label_quotes (tenant_id, shipping_order_id, provider_shipment_id, status)
         values ($1, $2, 'shp_' || gen_random_uuid(), $3) returning id`,
        [tenant, id, status],
      )
      .then((r) => r.rows[0].id);
  const statusOf = (quoteId: string) =>
    db
      .query<{ status: string }>("select status from public.shipping_label_quotes where id = $1", [
        quoteId,
      ])
      .then((r) => r.rows[0].status);

  it("anyone on the team adds a phone, and old prices are let go", async () => {
    const id = await make(alice, tenantA, key());
    const old = await quote(tenantA, id, "quoted");
    await edit(carol, id, { ...shipTo, phone: " 215 555 0100 ", city: "Pittsburgh" }, "Call first");
    expect(await phoneOf(id)).toEqual({
      phone: "215 555 0100",
      note: "Call first",
      city: "Pittsburgh",
    });
    expect(await statusOf(old)).toBe("released");
  });

  it("asks for what a label needs", async () => {
    const id = await make(alice, tenantA, key());
    await expect(edit(alice, id, { ...shipTo, city: "" })).rejects.toThrow(/the city/);
  });

  it("not while a label is being bought, and never from another workspace", async () => {
    const id = await make(alice, tenantA, key());
    const buying = await quote(tenantA, id, "buying");
    await expect(edit(alice, id, { ...shipTo, phone: "1" })).rejects.toThrow(/already on this one/);
    await expect(edit(bob, id, { ...shipTo, phone: "1" })).rejects.toThrow();
    // Once the stuck purchase is cleared, the address can change again.
    await db.query("update public.shipping_label_quotes set status = 'released' where id = $1", [
      buying,
    ]);
    await edit(alice, id, { ...shipTo, phone: "2155550100" });
    expect((await phoneOf(id)).phone).toBe("2155550100");
  });
});
