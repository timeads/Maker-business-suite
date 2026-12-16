import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { asAnon, asService, asUser, createTestDb, createUser } from "./harness";

type User = { id: string; email: string };

let db: PGlite;
let root: User; // the platform admin
let alice: User; // already owns a workspace

const DENIED = { code: "42501" };
const BAD = { code: "22023" };

function as<T>(user: User, sql: string, params: unknown[] = []): Promise<T[]> {
  return asUser(db, user, async (tx) => (await tx.query<T>(sql, params)).rows);
}

async function newUser(email: string, confirmed = true): Promise<User> {
  const id = await createUser(db, email);
  if (!confirmed) {
    await db.query("update auth.users set email_confirmed_at = null where id = $1", [id]);
  }
  return { id, email };
}

async function workspaceFor(owner: User, name: string): Promise<string> {
  const rows = await as<{ id: string }>(
    owner,
    "select id from public.create_tenant($1, 'UTC', 'USD')",
    [name],
  );
  return rows[0].id;
}

type InviteResult = {
  invite_id: string | null;
  existing_tenant_id: string | null;
  existing_tenant_name: string | null;
};

function invite(
  email: string,
  plan = "starter",
  modules: string[] = ["bookings"],
  endsAt: string | null = null,
  note = "first test customer",
): Promise<InviteResult[]> {
  return as<InviteResult>(
    root,
    "select * from public.admin_create_customer_invite($1, $2, $3, $4, $5)",
    [email, plan, modules, endsAt, note],
  );
}

async function grantOf(tenantId: string) {
  const { rows } = await db.query<{
    plan: string;
    selected_modules: string[];
    note: string;
    granted_by: string | null;
    ends_at: string | null;
  }>(
    "select plan::text, selected_modules, note, granted_by, ends_at from public.plan_grants where tenant_id = $1",
    [tenantId],
  );
  return rows[0] ?? null;
}

beforeAll(async () => {
  db = await createTestDb();
  root = await newUser("root@suite.test");
  alice = await newUser("alice@a.test");
  await workspaceFor(alice, "Alice Rugs");
  await db.query("insert into private.platform_admins (user_id, note) values ($1, 'test')", [
    root.id,
  ]);
});

describe("who gets in", () => {
  it("refuses anyone but a platform admin", async () => {
    await expect(
      as(
        alice,
        "select * from public.admin_create_customer_invite('x@y.test', 'starter', '{}', null, 'n')",
      ),
    ).rejects.toMatchObject(DENIED);
    await expect(
      as(alice, "select * from public.admin_list_customer_invites()"),
    ).rejects.toMatchObject(DENIED);
    await expect(
      as(alice, "select public.admin_revoke_customer_invite(gen_random_uuid())"),
    ).rejects.toMatchObject(DENIED);
  });

  it("keeps the table away from every client role", async () => {
    await expect(as(alice, "select * from private.customer_invites")).rejects.toMatchObject({
      code: "42501",
    });
    await expect(
      asAnon(db, (tx) => tx.query("select * from private.customer_invites")),
    ).rejects.toMatchObject({ code: "42501" });
    await expect(
      asService(db, (tx) => tx.query("select * from private.customer_invites")),
    ).rejects.toMatchObject({ code: "42501" });
  });
});

describe("making an invite", () => {
  it("checks the address, plan, pick, note and end date", async () => {
    await expect(invite("not-an-email")).rejects.toMatchObject(BAD);
    await expect(invite("a@b.test", "platinum")).rejects.toMatchObject(BAD);
    await expect(invite("a@b.test", "starter", ["messages"])).rejects.toMatchObject(BAD);
    await expect(invite("a@b.test", "starter", [], null, "  ")).rejects.toMatchObject(BAD);
    await expect(invite("a@b.test", "starter", [], "2000-01-01T00:00:00Z")).rejects.toMatchObject(
      BAD,
    );
  });

  it("points at the workspace of someone who already owns one, and makes nothing", async () => {
    const [result] = await invite("ALICE@a.test", "growth", []);
    expect(result.invite_id).toBeNull();
    expect(result.existing_tenant_name).toBe("Alice Rugs");
    const { rows } = await db.query(
      "select 1 from private.customer_invites where email = 'alice@a.test'",
    );
    expect(rows).toHaveLength(0);
  });

  it("keeps one open invite per address: a new one replaces it", async () => {
    await invite(" Twice@Example.test ", "growth", []);
    await invite("twice@example.test", "studio", [], null, "changed my mind");
    const { rows } = await db.query<{ plan: string; open: boolean }>(
      `select plan::text, revoked_at is null as open
         from private.customer_invites where email = 'twice@example.test' order by created_at, id`,
    );
    expect(rows.filter((r) => r.open)).toEqual([{ plan: "studio", open: true }]);
  });
});

describe("using an invite", () => {
  it("gives their first workspace the plan, the pick and the note, and only that one", async () => {
    await invite("tiernan@example.test", "starter", ["bookings"], null, "first test customer");
    const tiernan = await newUser("tiernan@example.test");

    const first = await workspaceFor(tiernan, "Tiernan Alexander");
    expect(await grantOf(first)).toMatchObject({
      plan: "starter",
      selected_modules: ["bookings"],
      note: "first test customer",
      granted_by: root.id,
      ends_at: null,
    });
    const { rows: audit } = await db.query<{ action: string; admin_id: string }>(
      "select action, admin_id from private.admin_audit where tenant_id = $1",
      [first],
    );
    expect(audit).toEqual([{ action: "customer_invite.claimed", admin_id: root.id }]);

    const second = await workspaceFor(tiernan, "Tiernan Second");
    expect(await grantOf(second)).toBeNull();

    const listed = await as<{ email: string; claimed_tenant_name: string | null }>(
      root,
      "select email, claimed_tenant_name from public.admin_list_customer_invites() where email = 'tiernan@example.test'",
    );
    expect(listed).toEqual([
      { email: "tiernan@example.test", claimed_tenant_name: "Tiernan Alexander" },
    ]);
  });

  it("does nothing for an address nobody has proved", async () => {
    await invite("unproved@example.test", "growth", []);
    const unproved = await newUser("unproved@example.test", false);
    expect(await grantOf(await workspaceFor(unproved, "Unproved"))).toBeNull();
  });

  it("does nothing once withdrawn, and a used invite can't be withdrawn", async () => {
    const [made] = await invite("withdrawn@example.test", "growth", []);
    const [{ admin_revoke_customer_invite: revoked }] = await as<{
      admin_revoke_customer_invite: boolean;
    }>(root, "select public.admin_revoke_customer_invite($1)", [made.invite_id]);
    expect(revoked).toBe(true);
    const withdrawn = await newUser("withdrawn@example.test");
    expect(await grantOf(await workspaceFor(withdrawn, "Withdrawn"))).toBeNull();

    const { rows } = await db.query<{ id: string }>(
      "select id from private.customer_invites where email = 'tiernan@example.test'",
    );
    const [{ admin_revoke_customer_invite: again }] = await as<{
      admin_revoke_customer_invite: boolean;
    }>(root, "select public.admin_revoke_customer_invite($1)", [rows[0].id]);
    expect(again).toBe(false);
  });

  it("leaves sign-up without an invite as it was", async () => {
    const someone = await newUser("someone@example.test");
    expect(await grantOf(await workspaceFor(someone, "Someone"))).toBeNull();
  });
});
