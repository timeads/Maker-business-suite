import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { asService, asUser, createTestDb, createUser } from "./harness";

/**
 * Emails designed by Google Stitch (docs/stitch-emails.md): a person asks,
 * the worker claims the ask, writes down Stitch's page, and a person keeps it
 * as an email in our own model. Designs never cross workspaces, follow the
 * Social tool's per-person ticks, and the worker's side is service role only.
 */

type User = { id: string; email: string };
type Design = { id: string; status: string; email_id: string | null; problem: string };

let db: PGlite;
let alice: User; // owner of A
let carol: User; // member of A
let bob: User; // owner of B
let tenantA: string;
let tenantB: string;

const as = <T = Record<string, unknown>>(user: User, sql: string, params: unknown[] = []) =>
  asUser(db, user, async (tx) => (await tx.query<T>(sql, params)).rows);
const service = <T = Record<string, unknown>>(sql: string, params: unknown[] = []) =>
  asService(db, async (tx) => (await tx.query<T>(sql, params)).rows);

async function tenantFor(owner: User, name: string): Promise<string> {
  const rows = await as<{ id: string }>(
    owner,
    "select id from public.create_tenant($1, 'America/New_York', 'USD')",
    [name],
  );
  return rows[0].id;
}

const ask = (user: User, tenant: string, prompt = "A spring yarn sale email") =>
  as<{ id: string }>(user, "select public.request_stitch_design($1, null, $2) as id", [
    tenant,
    prompt,
  ]).then((r) => r[0].id);
const designs = (user: User) =>
  as<Design & { tenant_id: string }>(
    user,
    "select id, tenant_id, status, email_id, problem from public.stitch_designs order by created_at",
  );
const claim = () =>
  service<{ id: string; tenant_id: string; project_ref: string | null }>(
    "select * from public.claim_stitch_designs(10)",
  );
const finish = (id: string, ok = true) =>
  service("select public.finish_stitch_design($1, $2, $3, 's1', 'Spring sale', $4)", [
    id,
    ok,
    ok ? "<html><body>sale</body></html>" : null,
    ok ? "" : "Stitch said no",
  ]);
const FIXED = { v: 1, width: 600, root: { t: "box", id: "b1", dir: "col", children: [] } };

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

describe("asking Stitch for a design", () => {
  it("needs Stitch connected and a few words", async () => {
    await expect(ask(alice, tenantA)).rejects.toThrow(/not_connected/);
    await db.query(
      `insert into public.connections (tenant_id, provider, external_account_id)
       values ($1, 'stitch', 'stitch-a'), ($2, 'stitch', 'stitch-b')`,
      [tenantA, tenantB],
    );
    await expect(ask(alice, tenantA, "sale")).rejects.toThrow(/say_more/);
  });

  it("is open to members, kept per workspace and never read across", async () => {
    const mine = await ask(carol, tenantA);
    await ask(bob, tenantB, "A pottery class email");
    expect((await designs(alice)).map((d) => d.id)).toEqual([mine]);
    expect((await designs(bob)).every((d) => d.tenant_id === tenantB)).toBe(true);
    // Nobody asks for another workspace.
    await expect(ask(alice, tenantB)).rejects.toThrow();
  });

  it("holds at most three waiting at once", async () => {
    await ask(alice, tenantA);
    await ask(alice, tenantA);
    await expect(ask(alice, tenantA)).rejects.toThrow(/too_many_waiting/);
  });

  it("is never written by hand", async () => {
    await expect(
      as(
        alice,
        "insert into public.stitch_designs (tenant_id, prompt) values ($1, 'hello there')",
        [tenantA],
      ),
    ).rejects.toThrow();
    await expect(as(alice, "update public.stitch_designs set status = 'ready'")).rejects.toThrow();
  });
});

describe("the worker's side", () => {
  it("is for the service role only", async () => {
    await expect(as(alice, "select * from public.claim_stitch_designs(1)")).rejects.toThrow(
      /permission/,
    );
    await expect(
      as(alice, "select public.finish_stitch_design(gen_random_uuid(), true, 'x', 's', 't', '')"),
    ).rejects.toThrow(/permission/);
  });

  it("hands each design out once, then writes down how it went", async () => {
    const first = await claim();
    expect(first).toHaveLength(4);
    expect(await claim()).toEqual([]);
    const [a, b] = first.filter((d) => d.tenant_id === tenantA);
    await service("select public.note_stitch_project($1, 'p123')", [a.id]);
    await finish(a.id);
    await finish(b.id, false);
    const rows = await designs(alice);
    expect(rows.find((d) => d.id === a.id)?.status).toBe("ready");
    expect(rows.find((d) => d.id === b.id)).toMatchObject({
      status: "failed",
      problem: "Stitch said no",
    });
    // A finish for a design not being worked on changes nothing.
    await finish(b.id);
    expect((await designs(alice)).find((d) => d.id === b.id)?.status).toBe("failed");
  });

  it("gives the next design the workspace's project", async () => {
    await ask(alice, tenantA);
    const next = (await claim()).find((d) => d.tenant_id === tenantA);
    expect(next?.project_ref).toBe("p123");
  });
});

describe("keeping a design as an email", () => {
  it("makes one email, and a second press finds it", async () => {
    const ready = (await designs(alice)).find((d) => d.status === "ready")!;
    const keep = () =>
      as<{ id: string }>(
        carol,
        "select public.keep_stitch_email($1, $2, $3::jsonb, 'Spring') as id",
        [tenantA, ready.id, JSON.stringify(FIXED)],
      ).then((r) => r[0].id);
    const first = await keep();
    expect(await keep()).toBe(first);
    const emails = await as<{ id: string; title: string; fixed: unknown }>(
      alice,
      "select id, title, fixed from public.emails where fixed is not null",
    );
    expect(emails).toEqual([{ id: first, title: "Spring", fixed: FIXED }]);
    expect(await as(bob, "select id from public.emails where id = $1", [first])).toEqual([]);
  });

  it("refuses a design that isn't ready, or another workspace's", async () => {
    const failed = (await designs(alice)).find((d) => d.status === "failed")!;
    await expect(
      as(alice, "select public.keep_stitch_email($1, $2, '{}'::jsonb, '')", [tenantA, failed.id]),
    ).rejects.toThrow(/not_ready/);
    await expect(
      as(bob, "select public.keep_stitch_email($1, $2, '{}'::jsonb, '')", [tenantB, failed.id]),
    ).rejects.toThrow(/not found/);
  });

  it("saves changes only to its own workspace's kept emails", async () => {
    const [kept] = await as<{ id: string }>(
      alice,
      "select id from public.emails where fixed is not null",
    );
    await as(alice, "select public.save_fixed_email($1, $2, $3::jsonb, 'Spring sale')", [
      tenantA,
      kept.id,
      JSON.stringify({ ...FIXED, preheader: "Up to 30% off" }),
    ]);
    const [after] = await as<{ title: string; fixed: { preheader: string } }>(
      alice,
      "select title, fixed from public.emails where id = $1",
      [kept.id],
    );
    expect(after).toMatchObject({ title: "Spring sale", fixed: { preheader: "Up to 30% off" } });
    await expect(
      as(bob, "select public.save_fixed_email($1, $2, '{}'::jsonb, 'x')", [tenantB, kept.id]),
    ).rejects.toThrow(/not found/);
    // A copy is a new email.
    const [copy] = await as<{ id: string }>(
      alice,
      "select public.save_fixed_email($1, null, $2::jsonb, 'Copy') as id",
      [tenantA, JSON.stringify(FIXED)],
    );
    expect(copy.id).not.toBe(kept.id);
  });

  it("takes a finished design off the list", async () => {
    const failed = (await designs(alice)).find((d) => d.status === "failed")!;
    await as(carol, "select public.dismiss_stitch_design($1, $2)", [tenantA, failed.id]);
    expect((await designs(alice)).map((d) => d.id)).not.toContain(failed.id);
  });
});

describe("with tools chosen per person", () => {
  it("is closed to a member without Social", async () => {
    await as(alice, "select public.set_tools_per_person($1, true, $2::text[])", [tenantA, []]);
    await as(alice, "select public.set_member_tools($1, $2, $3::text[])", [
      tenantA,
      carol.id,
      ["shipping"],
    ]);
    expect(await designs(carol)).toEqual([]);
    await expect(ask(carol, tenantA)).rejects.toThrow();
    expect((await designs(alice)).length).toBeGreaterThan(0);
  });
});
