import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { asService, asUser, createTestDb, createUser } from "./harness";

/**
 * Parcels going abroad: the customs form a carrier hands back with the label
 * is kept beside it as box 0 (only by the server, only inside its workspace,
 * never onto a parcel's boxes, and gone with the shopper).
 */
type User = { id: string; email: string };

let db: PGlite;
let alice: User; // owner of A
let bob: User; // owner of B
let carol: User; // plain member of A
let tenantA: string;
let tenantB: string;
let orderA: string;
let orderB: string;

const service = <T>(sql: string, params: unknown[] = []) =>
  asService(db, async (tx) => (await tx.query<T>(sql, params)).rows);
const as = <T>(user: User, sql: string, params: unknown[] = []) =>
  asUser(db, user, async (tx) => (await tx.query<T>(sql, params)).rows);

async function tenantFor(owner: User, name: string): Promise<string> {
  return asUser(db, owner, async (tx) => {
    const { rows } = await tx.query<{ id: string }>(
      "select id from public.create_tenant($1, 'America/New_York', 'USD')",
      [name],
    );
    return rows[0].id;
  });
}

async function shopOrder(tenant: string, id: string, email: string, customer: string) {
  await service(
    "select public.upsert_commerce_batch($1, 'shopify', $2::jsonb, '[]'::jsonb, $3::jsonb)",
    [
      tenant,
      JSON.stringify([{ external_id: customer, email, first_name: "Sam", last_name: "Shopper" }]),
      JSON.stringify([
        {
          external_id: id,
          name: `#${id}`,
          customer_external_id: customer,
          email,
          processed_at: "2026-11-18T15:00:00Z",
          currency: "USD",
          net_sales: 120,
          total: 130,
          lines: [],
        },
      ]),
    ],
  );
  await service("select public.upsert_shipping_orders($1, 'shopify', $2::jsonb)", [
    tenant,
    JSON.stringify([
      {
        external_id: id,
        recipient: "Sam Shopper",
        address1: "12 Mill Lane",
        city: "Hudson",
        region: "NY",
        postal_code: "12534",
        country_code: "gb",
        phone: "555-0100",
        paid: true,
        items: [{ line_id: "l1", title: "Wool rug", variant: null, sku: null, qty: 1, left: 1 }],
      },
    ]),
  ]);
  return (
    await db.query<{ id: string }>(
      "select id from public.shipping_orders where tenant_id = $1 and external_id = $2",
      [tenant, id],
    )
  ).rows[0].id;
}

// A rate as the server stores it for a computer that prints to a Zebra.
const rate = (shipment: string) => ({
  id: `rate_${shipment}`,
  carrier: "USPS",
  carrierCode: "USPS",
  service: "GroundAdvantage",
  name: "USPS Ground Advantage",
  price: "6.40",
  currency: "USD",
  days: 4,
  source: "easypost",
  ref: { shipment_id: shipment, kind: "shipment" },
});
const HASH = `${"ab".repeat(16)}:${"cd".repeat(32)}`;
// The start of a PDF, as base64. Not a real form.
const PDF = Buffer.from("%PDF-1.4 commercial invoice").toString("base64");

/** An EasyPost label, bought and kept the way the server does it; not yet a parcel. */
async function boughtLabel(tenant: string, order: string, by: User, shipment: string, boxes = 1) {
  const [{ id }] = await service<{ id: string }>(
    "select public.save_label_quote_from($1, $2, $3, 'easypost', $4, $5::jsonb, $6, $7, '{}'::uuid[], $8) as id",
    [
      tenant,
      order,
      by.id,
      shipment,
      JSON.stringify([rate(shipment)]),
      boxes > 1 ? "order" : "shipment",
      boxes,
      HASH,
    ],
  );
  const [{ c }] = await as<{ c: { rate: { ref: Record<string, string> } } }>(
    by,
    "select public.claim_label_purchase($1, $2) as c",
    [order, `rate_${shipment}`],
  );
  expect(c.rate.ref.shipment_id).toBe(shipment);
  const parcels = Array.from({ length: boxes }, (_, i) => ({
    shipment_id: `${shipment}_${i + 1}`,
    tracking_number: `9400${i + 1}`,
    tracking_url: null,
    label_url: `https://easypost-files.example/${shipment}_${i + 1}.png`,
  }));
  const [{ ok }] = await service<{ ok: boolean }>(
    "select public.mark_label_bought($1, $2, 'USPS', 'Ground Advantage', '94001', null, $3, 'live', 6.40, $4::jsonb) as ok",
    [tenant, id, parcels[0].label_url, JSON.stringify(parcels)],
  );
  expect(ok).toBe(true);
  return id;
}

const keep = (tenant: string, quoteId: string, type = "application/pdf", data = PDF) =>
  service<{ ok: boolean }>("select public.keep_customs_form($1, $2, $3, $4) as ok", [
    tenant,
    quoteId,
    type,
    data,
  ]).then((rows) => rows[0].ok);
const forms = async (tenant: string) =>
  (
    await db.query<{ n: number }>(
      "select count(*)::int as n from public.shipping_label_files where tenant_id = $1 and box = 0",
      [tenant],
    )
  ).rows[0].n;
const record = (user: User, quoteId: string) =>
  as<{ n: number }>(user, "select public.record_label_shipment($1) as n", [quoteId]).then(
    (rows) => rows[0].n,
  );

beforeAll(async () => {
  db = await createTestDb();
  alice = { id: await createUser(db, "alice@a.test"), email: "alice@a.test" };
  bob = { id: await createUser(db, "bob@b.test"), email: "bob@b.test" };
  carol = { id: await createUser(db, "carol@a.test"), email: "carol@a.test" };
  tenantA = await tenantFor(alice, "Alice Rugs");
  tenantB = await tenantFor(bob, "Bob Pottery");
  const invited = await asUser(db, alice, async (tx) => {
    const { rows } = await tx.query<{ token: string }>(
      "select * from public.create_invite($1, $2, 'member'::public.membership_role)",
      [tenantA, carol.email],
    );
    return rows[0];
  });
  await as(carol, "select public.accept_invite($1)", [invited.token]);
  orderA = await shopOrder(tenantA, "7001", "lee@example.com", "c70");
  orderB = await shopOrder(tenantB, "8001", "ash@example.com", "c80");
});

describe("a parcel's customs form", () => {
  let quoteId: string;

  it("is kept beside a bought label as box 0, by the server only", async () => {
    quoteId = await boughtLabel(tenantA, orderA, carol, "shp_abroad");
    for (const user of [alice, carol, bob]) {
      await expect(
        as(user, "select public.keep_customs_form($1, $2, 'application/pdf', $3)", [
          tenantA,
          quoteId,
          PDF,
        ]),
      ).rejects.toThrow(/permission denied/);
    }
    // Another workspace's server call finds nothing; a kind we don't keep, or not base64, is left.
    expect(await keep(tenantB, quoteId)).toBe(false);
    expect(await keep(tenantA, quoteId, "text/html")).toBe(false);
    expect(await keep(tenantA, quoteId, "application/pdf", "not base64 at all!")).toBe(false);
    expect(await forms(tenantA)).toBe(0);

    expect(await keep(tenantA, quoteId)).toBe(true);
    // Kept again (a retry), it replaces rather than piles up.
    expect(await keep(tenantA, quoteId)).toBe(true);
    const { rows } = await db.query<{ box: number; content_type: string }>(
      "select box, content_type from public.shipping_label_files where quote_id = $1",
      [quoteId],
    );
    expect(rows).toEqual([{ box: 0, content_type: "application/pdf" }]);
  });

  it("isn't one of the parcel's labels, and is read only inside its workspace", async () => {
    await record(carol, quoteId);
    const { rows } = await db.query<{ label_parcels: { label_file: string | null }[] }>(
      "select label_parcels from public.shipments where tenant_id = $1",
      [tenantA],
    );
    expect(rows[0].label_parcels.map((box) => box.label_file ?? null)).toEqual([null]);
    // Once a parcel is recorded the form can still be kept (it can arrive late).
    expect(await keep(tenantA, quoteId)).toBe(true);

    const read = (user: User) =>
      as<{ id: string }>(user, "select id from public.shipping_label_files where box = 0");
    expect(await read(alice)).toHaveLength(1);
    expect(await read(carol)).toHaveLength(1);
    expect(await read(bob)).toHaveLength(0);
  });

  it("can't be kept before a label is bought", async () => {
    const [{ id }] = await service<{ id: string }>(
      "select public.save_label_quote_from($1, $2, $3, 'easypost', 'shp_waiting', $4::jsonb, 'shipment', 1, '{}'::uuid[], $5) as id",
      [tenantB, orderB, bob.id, JSON.stringify([rate("shp_waiting")]), HASH],
    );
    expect(await keep(tenantB, id)).toBe(false);
  });

  it("goes when the shopper is forgotten, in that workspace only", async () => {
    const theirs = await boughtLabel(tenantB, orderB, bob, "shp_abroad_b");
    expect(await keep(tenantB, theirs)).toBe(true);
    expect(await forms(tenantA)).toBe(1);
    expect(await forms(tenantB)).toBe(1);
    await service("select public.redact_customer($1, 'shopify', 'c70', 'lee@example.com')", [
      tenantA,
    ]);
    expect(await forms(tenantA)).toBe(0);
    expect(await forms(tenantB)).toBe(1);
  });
});
