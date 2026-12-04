import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { asService, asUser, createTestDb, createUser } from "./harness";

/** An item with a vendor in the shop is always filed under that supplier. */

let db: PGlite;
let tenant: string;
let owner: { id: string; email: string };

const item = (external: string, vendor: string | null) => ({
  external_id: external,
  product_external_id: `p-${external}`,
  inventory_item_id: `i-${external}`,
  title: "Wool rug",
  variant_title: null,
  sku: `SKU-${external}`,
  on_hand: 3,
  unit_cost: 10,
  tracked: true,
  product_status: "ACTIVE",
  vendor,
});
const sync = (rows: unknown[]) =>
  asService(db, (tx) =>
    tx.query("select public.upsert_stock_items($1, 'shopify', $2::jsonb)", [
      tenant,
      JSON.stringify(rows),
    ]),
  );
const supplierOf = async (external: string) =>
  (
    await db.query<{ name: string | null }>(
      `select s.name from public.stock_items si left join public.suppliers s on s.id = si.supplier_id
       where si.tenant_id = $1 and si.external_id = $2`,
      [tenant, external],
    )
  ).rows[0]?.name ?? null;

beforeAll(async () => {
  db = await createTestDb();
  owner = { id: await createUser(db, "owner@v.test"), email: "owner@v.test" };
  tenant = await asUser(db, owner, async (tx) => {
    const { rows } = await tx.query<{ id: string }>(
      "select id from public.create_tenant('Vendor Rugs', 'America/New_York', 'USD')",
    );
    return rows[0].id;
  });
}, 120_000);

describe("the shop's vendor is the supplier", () => {
  it("files a new item under its vendor", async () => {
    await sync([item("v1", "Hill Mill"), item("v2", null)]);
    expect(await supplierOf("v1")).toBe("Hill Mill");
    expect(await supplierOf("v2")).toBeNull();
  });

  it("files an item left without one, whatever batch touches it next", async () => {
    // As an item from before vendors were read: no supplier, a vendor known.
    await db.query(
      "update public.stock_items set vendor = 'Clay Co', supplier_id = null where tenant_id = $1 and external_id = 'v2'",
      [tenant],
    );
    expect(await supplierOf("v2")).toBe("Clay Co");
  });

  it("never changes a supplier chosen by hand, and puts the vendor back on 'no supplier'", async () => {
    const [{ id }] = (
      await db.query<{ id: string }>(
        "insert into public.suppliers (tenant_id, name) values ($1, 'Picked') returning id",
        [tenant],
      )
    ).rows;
    await db.query(
      "update public.stock_items set supplier_id = $2 where tenant_id = $1 and external_id = 'v1'",
      [tenant, id],
    );
    await sync([item("v1", "Hill Mill")]);
    expect(await supplierOf("v1")).toBe("Picked");
    await db.query(
      "update public.stock_items set supplier_id = null where tenant_id = $1 and external_id = 'v1'",
      [tenant],
    );
    expect(await supplierOf("v1")).toBe("Hill Mill");
  });

  it("doesn't bring back a supplier marked not used any more", async () => {
    await db.query(
      "insert into public.suppliers (tenant_id, name, archived_at) values ($1, 'Old Mill', now())",
      [tenant],
    );
    await sync([item("v3", "Old Mill")]);
    expect(await supplierOf("v3")).toBeNull();
  });
});
