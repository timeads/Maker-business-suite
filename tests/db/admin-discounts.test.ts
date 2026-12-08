import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { asAnon, asService, asUser, createTestDb, createUser } from "./harness";

type User = { id: string; email: string };

let db: PGlite;
let root: User; // the platform admin: belongs to no workspace
let alice: User; // owner of workspace A
let tenantA: string;

const DENIED = { code: "42501" };
const BAD = { code: "22023" };

function as<T>(user: User, sql: string, params: unknown[] = []): Promise<T[]> {
  return asUser(db, user, async (tx) => (await tx.query<T>(sql, params)).rows);
}

beforeAll(async () => {
  db = await createTestDb();
  root = { id: await createUser(db, "root@suite.test"), email: "root@suite.test" };
  alice = { id: await createUser(db, "alice@a.test"), email: "alice@a.test" };
  tenantA = await asUser(db, alice, async (tx) => {
    const { rows } = await tx.query<{ id: string }>(
      "select id from public.create_tenant('Alice Rugs', 'UTC', 'USD')",
    );
    return rows[0].id;
  });
  await db.query("insert into private.platform_admins (user_id, note) values ($1, 'test')", [
    root.id,
  ]);
});

describe("admin_log_discount", () => {
  const call = () =>
    `select public.admin_log_discount('${tenantA}', 'discount.applied', 'FOUNDER', 'founding')`;

  it("refuses an owner, anon and the service role with 42501, writing nothing", async () => {
    await expect(as(alice, call())).rejects.toMatchObject(DENIED);
    await expect(asAnon(db, (tx) => tx.query(call()))).rejects.toMatchObject(DENIED);
    await expect(asService(db, (tx) => tx.query(call()))).rejects.toMatchObject(DENIED);
    expect((await db.query("select 1 from private.admin_audit")).rows).toHaveLength(0);
  });

  it("needs a known action, a note, a coupon to apply and a real workspace", async () => {
    for (const sql of [
      `select public.admin_log_discount('${tenantA}', 'discount.sneaky', 'X', 'why')`,
      `select public.admin_log_discount('${tenantA}', 'discount.applied', 'X', '  ')`,
      `select public.admin_log_discount('${tenantA}', 'discount.applied', 'X', repeat('x', 501))`,
      `select public.admin_log_discount('${tenantA}', 'discount.applied', null, 'why')`,
      `select public.admin_log_discount('00000000-0000-4000-8000-000000000000', 'discount.applied', 'X', 'why')`,
    ]) {
      await expect(as(root, sql), sql).rejects.toMatchObject(BAD);
    }
  });

  it("writes one row for an admin, with who, the coupon and why", async () => {
    await as(root, call());
    await as(
      root,
      `select public.admin_log_discount('${tenantA}', 'discount.removed', null, 'back to full')`,
    );
    const { rows } = await db.query<{
      admin_id: string;
      admin_email: string;
      action: string;
      details: Record<string, unknown>;
      note: string;
    }>(
      "select admin_id, admin_email, action, details, note from private.admin_audit where tenant_id = $1 order by id",
      [tenantA],
    );
    expect(rows).toEqual([
      {
        admin_id: root.id,
        admin_email: root.email,
        action: "discount.applied",
        details: { coupon_id: "FOUNDER" },
        note: "founding",
      },
      {
        admin_id: root.id,
        admin_email: root.email,
        action: "discount.removed",
        details: {},
        note: "back to full",
      },
    ]);
  });

  it("is executable by authenticated only", async () => {
    const { rows } = await db.query<{ grantee: string }>(
      `select grantee from information_schema.routine_privileges
       where routine_schema = 'public' and routine_name = 'admin_log_discount'
       order by grantee`,
    );
    expect(rows.map((r) => r.grantee).filter((g) => g !== "postgres")).toEqual(["authenticated"]);
  });
});
