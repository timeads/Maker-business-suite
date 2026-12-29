import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { asService, asUser, createTestDb, createUser } from "./harness";

/**
 * Cost on the shelf and changing costs in the shop, in the database:
 *   - each item's weight is the shop's, written only by the service role;
 *   - only owners and admins ask the shop for new costs, for their own
 *     workspace's items, once per press, and only they read how it went;
 *   - a cost the shop took is the item's shop cost straight away.
 */
type User = { id: string; email: string };

let db: PGlite;
let alice: User; // owner of A
let mel: User; // member of A
let bob: User; // owner of B
let tenantA: string;
let tenantB: string;
let woolA: string;
let clayB: string;

const as = <T>(user: User, sql: string, params: unknown[] = []) =>
  asUser(db, user, async (tx) => (await tx.query<T>(sql, params)).rows);
const service = <T>(sql: string, params: unknown[] = []) =>
  asService(db, async (tx) => (await tx.query<T>(sql, params)).rows);

async function tenantFor(owner: User, name: string): Promise<string> {
  const rows = await as<{ id: string }>(
    owner,
    "select id from public.create_tenant($1, 'America/New_York', 'USD')",
    [name],
  );
  return rows[0].id;
}
async function item(tenant: string, sku: string): Promise<string> {
  await service("select public.upsert_stock_items($1, 'shopify', $2::jsonb)", [
    tenant,
    JSON.stringify([
      {
        external_id: `${sku}-v`,
        inventory_item_id: `gid://shopify/InventoryItem/${sku}`,
        title: "Wool",
        sku,
        on_hand: 3,
        unit_cost: 7.5,
        tracked: true,
      },
    ]),
  ]);
  const { rows } = await db.query<{ id: string }>(
    "select id from public.stock_items where tenant_id = $1 and sku = $2",
    [tenant, sku],
  );
  return rows[0].id;
}
const begin = (user: User, tenant: string, key: string, items: unknown[]) =>
  as<{ id: string; stock_item_id: string; to_cost: string; status: string }>(
    user,
    "select * from public.begin_stock_cost_updates($1, $2, $3::jsonb)",
    [tenant, key, JSON.stringify(items)],
  );

beforeAll(async () => {
  db = await createTestDb();
  alice = { id: await createUser(db, "alice@a.test"), email: "alice@a.test" };
  mel = { id: await createUser(db, "mel@a.test"), email: "mel@a.test" };
  bob = { id: await createUser(db, "bob@b.test"), email: "bob@b.test" };
  tenantA = await tenantFor(alice, "Alice Rugs");
  tenantB = await tenantFor(bob, "Bob Pottery");
  await db.query(
    "insert into public.memberships (tenant_id, user_id, role) values ($1, $2, 'member')",
    [tenantA, mel.id],
  );
  woolA = await item(tenantA, "WOOL-A");
  clayB = await item(tenantB, "CLAY-B");
});

describe("an item's weight", () => {
  it("is the shop's, written only by the service role", async () => {
    await expect(
      as(alice, "select public.set_stock_item_weights($1, 'shopify', '[]'::jsonb)", [tenantA]),
    ).rejects.toThrow(/permission denied/);
    const [{ n }] = await service<{ n: number }>(
      "select public.set_stock_item_weights($1, 'shopify', $2::jsonb) as n",
      [
        tenantA,
        JSON.stringify([
          { external_id: "WOOL-A-v", grams: 454 },
          { external_id: "CLAY-B-v", grams: 999 },
        ]),
      ],
    );
    // Only this workspace's item.
    expect(n).toBe(1);
    const { rows } = await db.query<{ sku: string; weight_grams: number | null }>(
      "select sku, weight_grams from public.stock_items where id = any($1) order by sku",
      [[woolA, clayB]],
    );
    expect(rows).toEqual([
      { sku: "CLAY-B", weight_grams: null },
      { sku: "WOOL-A", weight_grams: 454 },
    ]);
  });
});

describe("new costs in the shop", () => {
  it("are asked for only by owners and admins, for their own items", async () => {
    await expect(
      begin(mel, tenantA, "key-mel-0001", [{ stock_item_id: woolA, cost: 8.14 }]),
    ).rejects.toThrow(/owners and admins/);
    await expect(
      begin(bob, tenantA, "key-bob-0001", [{ stock_item_id: woolA, cost: 8.14 }]),
    ).rejects.toThrow();
    // Another workspace's item is left out.
    expect(
      await begin(bob, tenantB, "key-bob-0002", [{ stock_item_id: woolA, cost: 8.14 }]),
    ).toEqual([]);
  });

  it("is one set of rows per press, and a cost the shop took is the item's straight away", async () => {
    const first = await begin(alice, tenantA, "key-alice-001", [
      { stock_item_id: woolA, cost: 8.144, basis: "KA-DEC, shipping shared by weight" },
    ]);
    expect(first).toHaveLength(1);
    expect(first[0]).toMatchObject({ stock_item_id: woolA, to_cost: "8.14", status: "sending" });
    // The same press again starts nothing new.
    const again = await begin(alice, tenantA, "key-alice-001", [
      { stock_item_id: woolA, cost: 99 },
    ]);
    expect(again.map((r) => r.id)).toEqual([first[0].id]);

    await expect(
      as(alice, "select public.finish_stock_cost_update($1, $2, 'done')", [tenantA, first[0].id]),
    ).rejects.toThrow(/permission denied/);
    await service("select public.finish_stock_cost_update($1, $2, 'done', '', 8.14)", [
      tenantA,
      first[0].id,
    ]);
    const { rows } = await db.query<{ unit_cost: string }>(
      "select unit_cost::text from public.stock_items where id = $1",
      [woolA],
    );
    expect(rows[0].unit_cost).toBe("8.14");
    // Finished: the same press hands nothing more to send.
    expect(
      await begin(alice, tenantA, "key-alice-001", [{ stock_item_id: woolA, cost: 8.14 }]),
    ).toEqual([]);
  });

  it("is read by owners and admins of that workspace only", async () => {
    const read = (user: User) =>
      as<{ from_cost: string; to_cost: string; status: string }>(
        user,
        "select from_cost::text, to_cost::text, status from public.stock_cost_updates",
      );
    expect(await read(alice)).toEqual([{ from_cost: "7.50", to_cost: "8.14", status: "done" }]);
    expect(await read(mel)).toEqual([]);
    expect(await read(bob)).toEqual([]);
    await expect(
      as(alice, "delete from public.stock_cost_updates where tenant_id = $1", [tenantA]),
    ).rejects.toThrow(/permission denied/);
  });
});
