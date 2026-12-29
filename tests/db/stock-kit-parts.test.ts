import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { asService, asUser, createTestDb, createUser } from "./harness";

/**
 * What is inside a kit (`stock_kit_parts`), in the database:
 *   - only owners and admins save a recipe, only through `save_kit_parts`,
 *     and only with their own workspace's items;
 *   - the team reads its own workspace's recipes and nobody else's;
 *   - one level deep: no kit inside a kit, no kit in itself, no part twice;
 *   - a refused save leaves the recipe as it was.
 */
type User = { id: string; email: string };

let db: PGlite;
let alice: User; // owner of A
let mel: User; // member of A
let bob: User; // owner of B
let tenantA: string;
let tenantB: string;
const A: Record<string, string> = {};
let clothB: string;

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
    JSON.stringify([{ external_id: `${sku}-v`, title: sku, sku, on_hand: 3, tracked: true }]),
  ]);
  const { rows } = await db.query<{ id: string }>(
    "select id from public.stock_items where tenant_id = $1 and sku = $2",
    [tenant, sku],
  );
  return rows[0].id;
}
const save = (
  user: User,
  tenant: string,
  kit: string,
  parts: { item_id: string; quantity: number }[],
) =>
  as<{ n: number }>(user, "select public.save_kit_parts($1, $2, $3::jsonb) as n", [
    tenant,
    kit,
    JSON.stringify(parts),
  ]);
const recipe = async (kit: string) =>
  (
    await db.query<{ part_item_id: string; quantity: number }>(
      "select part_item_id, quantity from public.stock_kit_parts where kit_item_id = $1 order by part_item_id",
      [kit],
    )
  ).rows;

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
  for (const sku of ["KIT", "OLD-KIT", "MACHINE", "FRAME", "CLOTH"])
    A[sku] = await item(tenantA, sku);
  clothB = await item(tenantB, "CLOTH-B");
});

describe("saving a recipe", () => {
  it("an owner saves one, and saving again replaces it whole", async () => {
    const [{ n }] = await save(alice, tenantA, A.KIT, [
      { item_id: A.MACHINE, quantity: 1 },
      { item_id: A.FRAME, quantity: 1 },
    ]);
    expect(n).toBe(2);
    await save(alice, tenantA, A.KIT, [
      { item_id: A.MACHINE, quantity: 1 },
      { item_id: A.CLOTH, quantity: 2 },
    ]);
    const rows = await recipe(A.KIT);
    expect(rows).toHaveLength(2);
    expect(rows.find((r) => r.part_item_id === A.CLOTH)?.quantity).toBe(2);
    expect(rows.some((r) => r.part_item_id === A.FRAME)).toBe(false);
  });

  it("an empty list takes the recipe away", async () => {
    await save(alice, tenantA, A["OLD-KIT"], [{ item_id: A.FRAME, quantity: 1 }]);
    await save(alice, tenantA, A["OLD-KIT"], []);
    expect(await recipe(A["OLD-KIT"])).toEqual([]);
  });

  it("a plain member can't save, and nobody writes the table directly", async () => {
    await expect(
      save(mel, tenantA, A["OLD-KIT"], [{ item_id: A.FRAME, quantity: 1 }]),
    ).rejects.toThrow();
    await expect(
      as(
        alice,
        "insert into public.stock_kit_parts (tenant_id, kit_item_id, part_item_id) values ($1, $2, $3)",
        [tenantA, A["OLD-KIT"], A.FRAME],
      ),
    ).rejects.toThrow(/permission denied/);
    await expect(
      as(alice, "update public.stock_kit_parts set quantity = 9 where tenant_id = $1", [tenantA]),
    ).rejects.toThrow(/permission denied/);
    await expect(
      as(alice, "delete from public.stock_kit_parts where tenant_id = $1", [tenantA]),
    ).rejects.toThrow(/permission denied/);
  });

  it("refuses a kit inside a kit, a kit in itself and a part twice", async () => {
    // KIT is a kit: it can't be a part, and its parts can't become kits.
    await expect(
      save(alice, tenantA, A["OLD-KIT"], [{ item_id: A.KIT, quantity: 1 }]),
    ).rejects.toThrow(/part_is_a_kit/);
    await expect(
      save(alice, tenantA, A.MACHINE, [{ item_id: A.FRAME, quantity: 1 }]),
    ).rejects.toThrow(/kit_is_a_part/);
    await expect(save(alice, tenantA, A.KIT, [{ item_id: A.KIT, quantity: 1 }])).rejects.toThrow(
      /kit_in_itself/,
    );
    await expect(
      save(alice, tenantA, A.KIT, [
        { item_id: A.FRAME, quantity: 1 },
        { item_id: A.FRAME, quantity: 2 },
      ]),
    ).rejects.toThrow(/duplicate_part/);
  });

  it("a refused save leaves the recipe as it was", async () => {
    const before = await recipe(A.KIT);
    await expect(
      save(alice, tenantA, A.KIT, [
        { item_id: A.FRAME, quantity: 1 },
        { item_id: A.KIT, quantity: 1 },
      ]),
    ).rejects.toThrow();
    expect(await recipe(A.KIT)).toEqual(before);
  });
});

describe("between workspaces", () => {
  it("one workspace can't save a recipe with another's items", async () => {
    await expect(
      save(alice, tenantA, A["OLD-KIT"], [{ item_id: clothB, quantity: 1 }]),
    ).rejects.toThrow(/item_not_found/);
    await expect(save(bob, tenantB, A.KIT, [{ item_id: clothB, quantity: 1 }])).rejects.toThrow(
      /item_not_found/,
    );
    await expect(
      save(bob, tenantA, A["OLD-KIT"], [{ item_id: A.FRAME, quantity: 1 }]),
    ).rejects.toThrow();
  });

  it("reads only its own recipes", async () => {
    const mine = await as<{ n: number }>(
      mel,
      "select count(*)::int as n from public.stock_kit_parts",
    );
    expect(mine[0].n).toBe(2);
    const theirs = await as<{ n: number }>(
      bob,
      "select count(*)::int as n from public.stock_kit_parts",
    );
    expect(theirs[0].n).toBe(0);
  });
});
