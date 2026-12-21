import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { asAnon, asService, asUser, createTestDb, createUser } from "./harness";

type User = { id: string; email: string };

let db: PGlite;
let root: User; // the platform admin: belongs to no workspace
let alice: User; // owner of workspace A
let bob: User; // owner of workspace B
let mia: User; // a member of A
let tenantA: string;
let tenantB: string;

const DENIED = { code: "42501" };
const BAD = { code: "22023" };

async function tenantFor(owner: User, name: string): Promise<string> {
  return asUser(db, owner, async (tx) => {
    const { rows } = await tx.query<{ id: string }>(
      "select id from public.create_tenant($1, 'UTC', 'USD')",
      [name],
    );
    return rows[0].id;
  });
}

function as<T>(user: User, sql: string, params: unknown[] = []): Promise<T[]> {
  return asUser(db, user, async (tx) => (await tx.query<T>(sql, params)).rows);
}

/** Every new admin function, with arguments that would work for an admin. */
function adminCalls(): string[] {
  return [
    `select public.admin_set_tools_off('${tenantA}', array['dashboard'], 'only social')`,
    `select * from public.admin_tools_off('${tenantA}')`,
    "select * from public.admin_all_tools_off()",
  ];
}

beforeAll(async () => {
  db = await createTestDb();
  root = { id: await createUser(db, "root@suite.test"), email: "root@suite.test" };
  alice = { id: await createUser(db, "alice@a.test"), email: "alice@a.test" };
  bob = { id: await createUser(db, "bob@b.test"), email: "bob@b.test" };
  mia = { id: await createUser(db, "mia@a.test"), email: "mia@a.test" };
  tenantA = await tenantFor(alice, "Alice Rugs");
  tenantB = await tenantFor(bob, "Bob Pottery");
  await db.query(
    "insert into public.memberships (tenant_id, user_id, role) values ($1, $2, 'member')",
    [tenantA, mia.id],
  );
  await db.query("insert into private.platform_admins (user_id, note) values ($1, 'test')", [
    root.id,
  ]);
});

describe("who gets in", () => {
  it("refuses every admin function to an owner, a member, anon and the service role", async () => {
    for (const sql of adminCalls()) {
      await expect(as(alice, sql), `owner: ${sql}`).rejects.toMatchObject(DENIED);
      await expect(as(mia, sql), `member: ${sql}`).rejects.toMatchObject(DENIED);
      await expect(
        asAnon(db, (tx) => tx.query(sql)),
        `anon: ${sql}`,
      ).rejects.toMatchObject(DENIED);
      await expect(
        asService(db, (tx) => tx.query(sql)),
        `service: ${sql}`,
      ).rejects.toMatchObject(DENIED);
    }
    expect((await db.query("select 1 from public.tools_off")).rows).toHaveLength(0);
    expect((await db.query("select 1 from private.admin_audit")).rows).toHaveLength(0);
  });

  it("lets no client read or write tools_off, admin or not; the worker only reads", async () => {
    for (const user of [alice, root]) {
      await expect(as(user, "select * from public.tools_off")).rejects.toMatchObject(DENIED);
      await expect(
        as(
          user,
          `insert into public.tools_off (tenant_id, tool, note) values ('${tenantA}', 'stock', 'x')`,
        ),
      ).rejects.toMatchObject(DENIED);
      await expect(
        as(user, `delete from public.tools_off where tenant_id = '${tenantA}'`),
      ).rejects.toMatchObject(DENIED);
    }
    await expect(
      asAnon(db, (tx) => tx.query(`select * from public.workspace_tools_off('${tenantA}')`)),
    ).rejects.toMatchObject(DENIED);
    await expect(
      asService(db, (tx) =>
        tx.query(
          `insert into public.tools_off (tenant_id, tool, note) values ('${tenantA}', 'stock', 'x')`,
        ),
      ),
    ).rejects.toMatchObject(DENIED);
  });
});

describe("switching tools off", () => {
  it("needs known tools, each once, a note and a real workspace; Messages stays", async () => {
    for (const sql of [
      `select public.admin_set_tools_off('${tenantA}', array['messages'], 'x')`,
      `select public.admin_set_tools_off('${tenantA}', array['teleport'], 'x')`,
      `select public.admin_set_tools_off('${tenantA}', array['stock', 'stock'], 'x')`,
      `select public.admin_set_tools_off('${tenantA}', array['stock'], '  ')`,
      `select public.admin_set_tools_off('${tenantA}', array['stock'], repeat('x', 501))`,
      `select public.admin_set_tools_off('00000000-0000-4000-8000-000000000000', array['stock'], 'x')`,
    ]) {
      await expect(as(root, sql), sql).rejects.toMatchObject(BAD);
    }
  });

  it("sets the whole list, records who and why, and shows on the admin pages", async () => {
    await as(
      root,
      "select public.admin_set_tools_off($1, array['shipping', 'dashboard', 'stock'], 'social and bookings only')",
      [tenantA],
    );
    const mine = await as<{ tool: string }>(alice, "select * from public.workspace_tools_off($1)", [
      tenantA,
    ]);
    expect(mine).toEqual([{ tool: "dashboard" }, { tool: "shipping" }, { tool: "stock" }]);

    const rows = await as<Record<string, unknown>>(
      root,
      "select * from public.admin_tools_off($1)",
      [tenantA],
    );
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatchObject({
      tool: "dashboard",
      note: "social and bookings only",
      set_by: "root@suite.test",
    });
    expect(Object.keys(rows[0]).sort()).toEqual(["note", "set_at", "set_by", "tool"]);

    const all = await as<{ tenant_id: string; tools: string[] }>(
      root,
      "select * from public.admin_all_tools_off()",
    );
    expect(all).toEqual([{ tenant_id: tenantA, tools: ["dashboard", "shipping", "stock"] }]);

    // A smaller list turns the rest back on.
    await as(root, "select public.admin_set_tools_off($1, array['dashboard'], 'stock is back')", [
      tenantA,
    ]);
    expect(await as(alice, "select tool from public.workspace_tools_off($1)", [tenantA])).toEqual([
      { tool: "dashboard" },
    ]);

    const audit = await db.query<{ action: string; details: Record<string, unknown> }>(
      "select action, details from private.admin_audit where tenant_id = $1 order by id",
      [tenantA],
    );
    expect(audit.rows.map((r) => r.action)).toEqual(["tools_off.set", "tools_off.set"]);
    expect(audit.rows[0].details).toEqual({
      tools: ["dashboard", "shipping", "stock"],
      before: [],
    });
    expect(audit.rows[1].details).toEqual({
      tools: ["dashboard"],
      before: ["dashboard", "shipping", "stock"],
    });
  });

  it("is scoped to the member's own workspace", async () => {
    expect(await as(bob, "select * from public.workspace_tools_off($1)", [tenantA])).toEqual([]);
    // Not vacuous: A's own people see it, members included.
    expect(await as(mia, "select tool from public.workspace_tools_off($1)", [tenantA])).toEqual([
      { tool: "dashboard" },
    ]);
    const rows = await asService(
      db,
      async (tx) =>
        (await tx.query("select tool from public.tools_off where tenant_id = $1", [tenantB])).rows,
    );
    expect(rows).toEqual([]);
  });

  it("goes when the workspace goes", async () => {
    const tenantC = await tenantFor(bob, "Bob Second");
    await as(root, "select public.admin_set_tools_off($1, array['stock'], 'x')", [tenantC]);
    await db.query("delete from public.tenants where id = $1", [tenantC]);
    expect(
      (await db.query("select 1 from public.tools_off where tenant_id = $1", [tenantC])).rows,
    ).toHaveLength(0);
  });
});
