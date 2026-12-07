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

async function auditActions(tenantId: string): Promise<string[]> {
  const { rows } = await db.query<{ action: string }>(
    "select action from private.admin_audit where tenant_id = $1 order by id",
    [tenantId],
  );
  return rows.map((r) => r.action);
}

/** Every new admin function, with arguments that would work for an admin. */
function adminCalls(): string[] {
  return [
    `select public.admin_set_tool_grant('${tenantA}', 'stock', null, 'trying it')`,
    `select public.admin_end_tool_grant('${tenantA}', 'stock', 'done')`,
    `select public.admin_set_chosen_modules('${tenantA}', array['social'], 'asked us')`,
    "select * from public.admin_list_people()",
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
  await db.query(
    "update auth.users set created_at = now() - interval '10 days', last_sign_in_at = now() - interval '1 hour' where id = $1",
    [alice.id],
  );
  await asService(db, async (tx) => {
    await tx.query(
      `insert into public.subscriptions
         (tenant_id, stripe_customer_id, stripe_subscription_id, plan, status)
       values ($1, 'cus_a', 'sub_a', 'starter', 'active'),
              ($2, 'cus_b', 'sub_b', 'growth', 'active')`,
      [tenantA, tenantB],
    );
  });
});

describe("who gets in", () => {
  it("refuses every new admin function to an owner, a member, anon and the service role", async () => {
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
    expect((await db.query("select 1 from public.tool_grants")).rows).toHaveLength(0);
    expect((await db.query("select 1 from private.admin_audit")).rows).toHaveLength(0);
    const picks = await db.query<{ selected_modules: string[] }>(
      "select selected_modules from public.subscriptions where tenant_id = $1",
      [tenantA],
    );
    expect(picks.rows[0].selected_modules).toEqual([]);
  });

  it("lets no client read or write tool_grants, admin or not", async () => {
    for (const user of [alice, root]) {
      await expect(as(user, "select * from public.tool_grants")).rejects.toMatchObject(DENIED);
      await expect(
        as(
          user,
          `insert into public.tool_grants (tenant_id, tool, note) values ('${tenantA}', 'stock', 'x')`,
        ),
      ).rejects.toMatchObject(DENIED);
    }
    await expect(
      asAnon(db, (tx) => tx.query("select * from public.tool_grants")),
    ).rejects.toMatchObject(DENIED);
    await expect(
      asAnon(db, (tx) => tx.query(`select * from public.workspace_tool_grants('${tenantA}')`)),
    ).rejects.toMatchObject(DENIED);
    // The worker can read it, and only read it.
    await expect(
      asService(db, (tx) =>
        tx.query(
          `insert into public.tool_grants (tenant_id, tool, note) values ('${tenantA}', 'stock', 'x')`,
        ),
      ),
    ).rejects.toMatchObject(DENIED);
  });
});

describe("tool extras", () => {
  it("needs a known tool, a note, a real workspace and an end date that hasn't passed", async () => {
    for (const sql of [
      `select public.admin_set_tool_grant('${tenantA}', 'teleport', null, 'x')`,
      `select public.admin_set_tool_grant('${tenantA}', 'stock', null, '  ')`,
      `select public.admin_set_tool_grant('${tenantA}', 'stock', null, repeat('x', 501))`,
      `select public.admin_set_tool_grant('${tenantA}', 'stock', now() - interval '1 day', 'x')`,
      `select public.admin_set_tool_grant('00000000-0000-4000-8000-000000000000', 'stock', null, 'x')`,
      `select public.admin_end_tool_grant('${tenantA}', 'stock', '')`,
    ]) {
      await expect(as(root, sql), sql).rejects.toMatchObject(BAD);
    }
  });

  it("turns a tool on, records who and why, and shows on the admin pages", async () => {
    await as(
      root,
      "select public.admin_set_tool_grant($1, 'stock', now() + interval '30 days', 'trying Stock')",
      [tenantA],
    );
    const mine = await as<{ tool: string; ends_at: string | null }>(
      alice,
      "select * from public.workspace_tool_grants($1)",
      [tenantA],
    );
    expect(mine.map((r) => r.tool)).toEqual(["stock"]);
    expect(Object.keys(mine[0]).sort()).toEqual(["ends_at", "tool"]);

    const [{ doc }] = await as<{
      doc: { extras: Record<string, unknown>[]; audit: Record<string, unknown>[] };
    }>(root, "select public.admin_workspace($1) as doc", [tenantA]);
    expect(doc.extras).toHaveLength(1);
    expect(doc.extras[0]).toMatchObject({
      tool: "stock",
      note: "trying Stock",
      granted_by: "root@suite.test",
    });
    expect(Object.keys(doc.extras[0]).sort()).toEqual(
      ["ends_at", "granted_at", "granted_by", "note", "tool"].sort(),
    );
    expect(doc.audit[0]).toMatchObject({
      admin_email: "root@suite.test",
      action: "tool_grant.set",
      note: "trying Stock",
      details: { tool: "stock", before: null },
    });

    const list = await as<{ tenant_id: string; extras: string[] }>(
      root,
      "select tenant_id, extras from public.admin_list_workspaces()",
    );
    expect(list.find((r) => r.tenant_id === tenantA)?.extras).toEqual(["stock"]);
    expect(list.find((r) => r.tenant_id === tenantB)?.extras).toEqual([]);
  });

  it("is scoped to the member's own workspace", async () => {
    expect(await as(bob, "select * from public.workspace_tool_grants($1)", [tenantA])).toEqual([]);
    // Not vacuous: A's own people see it, members included.
    expect(await as(mia, "select tool from public.workspace_tool_grants($1)", [tenantA])).toEqual([
      { tool: "stock" },
    ]);
    // The worker reads by workspace.
    const rows = await asService(
      db,
      async (tx) =>
        (await tx.query("select tool from public.tool_grants where tenant_id = $1", [tenantB]))
          .rows,
    );
    expect(rows).toEqual([]);
  });

  it("changes in place, keeping what it was in the record", async () => {
    await as(root, "select public.admin_set_tool_grant($1, 'stock', null, 'keep it')", [tenantA]);
    const rows = await db.query<{ ends_at: string | null; note: string }>(
      "select ends_at, note from public.tool_grants where tenant_id = $1",
      [tenantA],
    );
    expect(rows.rows).toEqual([{ ends_at: null, note: "keep it" }]);
    const audit = await db.query<{ details: { before: { ends_at: string | null } } }>(
      "select details from private.admin_audit where tenant_id = $1 order by id desc limit 1",
      [tenantA],
    );
    expect(audit.rows[0].details.before.ends_at).not.toBeNull();
  });

  it("stops counting once its end date has passed", async () => {
    await as(root, "select public.admin_set_tool_grant($1, 'shipping', null, 'a week')", [tenantA]);
    await db.query(
      "update public.tool_grants set ends_at = now() - interval '1 minute' where tenant_id = $1 and tool = 'shipping'",
      [tenantA],
    );
    const mine = await as<{ tool: string }>(
      alice,
      "select tool from public.workspace_tool_grants($1)",
      [tenantA],
    );
    expect(mine).toEqual([{ tool: "stock" }]);
    const list = await as<{ tenant_id: string; extras: string[] }>(
      root,
      "select tenant_id, extras from public.admin_list_workspaces()",
    );
    expect(list.find((r) => r.tenant_id === tenantA)?.extras).toEqual(["stock"]);
    // The admin page still shows it, so it can be seen to have lapsed.
    const [{ doc }] = await as<{ doc: { extras: { tool: string }[] } }>(
      root,
      "select public.admin_workspace($1) as doc",
      [tenantA],
    );
    expect(doc.extras.map((x) => x.tool)).toEqual(["shipping", "stock"]);
  });

  it("ends early with a note, and says so when there was nothing to end", async () => {
    expect(
      await as(root, "select public.admin_end_tool_grant($1, 'shipping', 'tidy') as ended", [
        tenantA,
      ]),
    ).toEqual([{ ended: true }]);
    expect(
      await as(root, "select public.admin_end_tool_grant($1, 'shipping', 'again') as ended", [
        tenantA,
      ]),
    ).toEqual([{ ended: false }]);
    expect(await auditActions(tenantA)).toEqual([
      "tool_grant.set",
      "tool_grant.set",
      "tool_grant.set",
      "tool_grant.ended",
    ]);
  });

  it("keeps a workspace with a running extra from being purged", async () => {
    await db.query(
      `update public.subscriptions set status = 'canceled', ended_at = now() - interval '40 days',
         purge_after = now() - interval '1 day' where tenant_id = $1`,
      [tenantB],
    );
    await as(root, "select public.admin_set_tool_grant($1, 'social', null, 'keep for now')", [
      tenantB,
    ]);
    const purge = () =>
      asService(
        db,
        async (tx) =>
          (await tx.query<{ n: number }>("select public.purge_expired_tenants() as n")).rows,
      );
    expect(await purge()).toEqual([{ n: 0 }]);
    // Once it lapses, the purge goes ahead as before.
    await db.query(
      "update public.tool_grants set ends_at = now() - interval '1 minute' where tenant_id = $1",
      [tenantB],
    );
    expect(await purge()).toEqual([{ n: 1 }]);
    expect((await db.query("select 1 from public.tenants where id = $1", [tenantB])).rows).toEqual(
      [],
    );
    // Bob's workspace is gone; recreate one for the tests below.
    tenantB = await tenantFor(bob, "Bob Pottery again");
  });
});

describe("their pick of tools", () => {
  it("refuses tools that can't be picked, repeats, a missing note and a workspace with no plan", async () => {
    for (const sql of [
      `select public.admin_set_chosen_modules('${tenantA}', array['dashboard'], 'x')`,
      `select public.admin_set_chosen_modules('${tenantA}', array['teleport'], 'x')`,
      `select public.admin_set_chosen_modules('${tenantA}', array['social', 'social'], 'x')`,
      `select public.admin_set_chosen_modules('${tenantA}', array['social'], '')`,
      `select public.admin_set_chosen_modules('${tenantB}', array['social'], 'x')`,
    ]) {
      await expect(as(root, sql), sql).rejects.toMatchObject(BAD);
    }
  });

  it("writes the subscription's pick as Billing does, with a record", async () => {
    await as(root, "select public.admin_set_chosen_modules($1, array['stock'], 'asked by email')", [
      tenantA,
    ]);
    const sub = await db.query<{ selected_modules: string[] }>(
      "select selected_modules from public.subscriptions where tenant_id = $1",
      [tenantA],
    );
    expect(sub.rows[0].selected_modules).toEqual(["stock"]);
    const audit = await db.query<{ action: string; details: object; note: string }>(
      "select action, details, note from private.admin_audit where tenant_id = $1 order by id desc limit 1",
      [tenantA],
    );
    expect(audit.rows[0]).toEqual({
      action: "chosen_modules.set",
      details: { modules: ["stock"], before: [] },
      note: "asked by email",
    });
  });

  it("writes a running plan grant's pick, and the customer can still change it", async () => {
    await as(root, "select public.admin_set_plan_grant($1, 'starter', null, 'comp')", [tenantB]);
    await as(root, "select public.admin_set_chosen_modules($1, array['shipping'], 'set up')", [
      tenantB,
    ]);
    expect(
      await as(bob, "select selected_modules from public.workspace_plan_grant($1)", [tenantB]),
    ).toEqual([{ selected_modules: ["shipping"] }]);

    // Settings → Billing's own function, which now takes Stock and Shipping too.
    await as(bob, "select public.choose_modules($1, array['stock'])", [tenantB]);
    expect(
      await as(bob, "select selected_modules from public.workspace_plan_grant($1)", [tenantB]),
    ).toEqual([{ selected_modules: ["stock"] }]);
    await expect(
      as(bob, "select public.choose_modules($1, array['dashboard'])", [tenantB]),
    ).rejects.toMatchObject(BAD);
  });

  it("clears the pick when given none", async () => {
    await as(root, "select public.admin_set_chosen_modules($1, '{}', 'clear it')", [tenantA]);
    const sub = await db.query<{ selected_modules: string[] }>(
      "select selected_modules from public.subscriptions where tenant_id = $1",
      [tenantA],
    );
    expect(sub.rows[0].selected_modules).toEqual([]);
  });
});

describe("everyone with an account", () => {
  it("lists people with their workspaces and roles, and nothing from inside them", async () => {
    const rows = await as<Record<string, unknown>>(
      root,
      "select * from public.admin_list_people()",
    );
    expect(rows.map((r) => r.email).sort()).toEqual(
      ["alice@a.test", "bob@b.test", "mia@a.test", "root@suite.test"].sort(),
    );
    expect(Object.keys(rows[0]).sort()).toEqual(
      [
        "email",
        "is_platform_admin",
        "last_sign_in_at",
        "signed_up_at",
        "total",
        "user_id",
        "workspaces",
      ].sort(),
    );
    const byEmail = (email: string) => rows.find((r) => r.email === email)!;
    expect(byEmail("root@suite.test")).toMatchObject({ is_platform_admin: true, workspaces: [] });
    expect(byEmail("mia@a.test")).toMatchObject({
      is_platform_admin: false,
      workspaces: [{ tenant_id: tenantA, name: "Alice Rugs", role: "member" }],
    });
    const aliceRow = byEmail("alice@a.test");
    expect(aliceRow.last_sign_in_at).not.toBeNull();
    expect(Object.keys((aliceRow.workspaces as object[])[0]).sort()).toEqual(
      ["joined_at", "name", "role", "slug", "tenant_id"].sort(),
    );
    expect(rows.every((r) => r.total === 4)).toBe(true);
    // Oldest sign-up last.
    expect(rows[rows.length - 1].email).toBe("alice@a.test");
  });

  it("searches by email, takes wildcards literally, and pages", async () => {
    const found = await as<{ email: string; total: number }>(
      root,
      "select email, total from public.admin_list_people('@A.TEST')",
    );
    expect(found.map((r) => r.email).sort()).toEqual(["alice@a.test", "mia@a.test"]);
    expect(found[0].total).toBe(2);
    expect(await as(root, "select email from public.admin_list_people('%')")).toEqual([]);

    const first = await as<{ email: string; total: number }>(
      root,
      "select email, total from public.admin_list_people(null, 3, 0)",
    );
    const rest = await as<{ email: string }>(
      root,
      "select email from public.admin_list_people(null, 3, 3)",
    );
    expect(first).toHaveLength(3);
    expect(first[0].total).toBe(4);
    expect(rest).toHaveLength(1);
    // Asking for a huge page is capped.
    expect(await as(root, "select email from public.admin_list_people(null, 100000)")).toHaveLength(
      4,
    );
  });
});
