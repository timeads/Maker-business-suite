import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { asService, asUser, createTestDb, createUser } from "./harness";

type User = { id: string; email: string };
type Use = { asset_id: string; posts: number; emails: number; settings: number };

let db: PGlite;
let owner: User;
let member: User;
let other: User;
let tenantA: string;
let tenantB: string;
let n = 0;

const as = <T>(user: User, sql: string, params: unknown[] = []) =>
  asUser(db, user, async (tx) => (await tx.query<T>(sql, params)).rows);
const service = <T>(sql: string, params: unknown[] = []) =>
  asService(db, async (tx) => (await tx.query<T>(sql, params)).rows);

const path = (tenant: string, k: number) => `${tenant}/p${k}.jpg`;
async function photo(tenant = tenantA): Promise<string> {
  n += 1;
  const [{ id }] = await service<{ id: string }>(
    "select public.register_social_asset($1, $2, 'image/jpeg', 1000, null) as id",
    [tenant, path(tenant, n)],
  );
  await service("select public.set_social_asset_size($1, $2, 1080, 1080)", [tenant, id]);
  return id;
}
const num = async (user: User, fn: string, ids: string[], tenant = tenantA) =>
  (await as<{ n: number }>(user, `select public.${fn}($1, $2) as n`, [tenant, ids]))[0].n;
const trash = (ids: string[], user = owner) => num(user, "trash_social_assets", ids);
const restore = (ids: string[], user = owner) => num(user, "restore_social_assets", ids);
const wipe = (ids: string[], user = owner) => num(user, "delete_social_assets", ids);
const row = async (id: string) =>
  (
    await db.query<{ hidden: boolean; trashed_at: string | null }>(
      "select hidden, trashed_at from public.social_assets where id = $1",
      [id],
    )
  ).rows[0];
const age = (ids: string[], days: number) =>
  db.query(
    `update public.social_assets set trashed_at = now() - make_interval(days => $2)
     where id = any ($1)`,
    [ids, days],
  );
const purge = async () =>
  (await service<{ n: number }>("select public.purge_social_trash() as n"))[0].n;
const queued = async () =>
  (
    await db.query<{ storage_path: string }>(
      "select storage_path from private.social_file_removals",
    )
  ).rows.map((r) => r.storage_path);
const draft = (ids: string[]) =>
  as<{ id: string }>(
    owner,
    `select public.save_social_post_full($1, null, 'Hello', $2, '{facebook}', null,
       '{}'::jsonb, null, null, null, null) as id`,
    [tenantA, ids],
  );

beforeAll(async () => {
  db = await createTestDb();
  owner = { id: await createUser(db, "owner@a.test"), email: "owner@a.test" };
  member = { id: await createUser(db, "member@a.test"), email: "member@a.test" };
  other = { id: await createUser(db, "other@b.test"), email: "other@b.test" };
  const make = async (user: User, name: string) =>
    (
      await as<{ id: string }>(user, `select id from public.create_tenant('${name}', 'UTC', 'USD')`)
    )[0].id;
  tenantA = await make(owner, "Studio A");
  tenantB = await make(other, "Studio B");
  await db.query(
    "insert into public.memberships (tenant_id, user_id, role) values ($1, $2, 'member')",
    [tenantA, member.id],
  );
});

describe("into the Trash and out again", () => {
  it("hides a file from the library, and puts it back", async () => {
    const id = await photo();
    expect(await trash([id], member)).toBe(1);
    expect(await row(id)).toMatchObject({ hidden: true, trashed_at: expect.anything() });
    expect(await trash([id])).toBe(0);
    expect(await restore([id], member)).toBe(1);
    expect(await row(id)).toEqual({ hidden: false, trashed_at: null });
  });

  it("comes out of the Trash however it is shown again", async () => {
    const id = await photo();
    await trash([id]);
    await as(owner, "select public.sort_social_assets($1, $2, false, null, '{}', false)", [
      tenantA,
      [id],
    ]);
    expect(await row(id)).toEqual({ hidden: false, trashed_at: null });
  });
});

describe("where a file is used", () => {
  it("counts posts, emails and settings, and a cropped copy as its original", async () => {
    const [plain, posted, mailed, set, cropped] = [
      await photo(),
      await photo(),
      await photo(),
      await photo(),
      await photo(),
    ];
    const at = async (id: string) =>
      (
        await db.query<{ p: string }>(
          "select storage_path as p from public.social_assets where id = $1",
          [id],
        )
      ).rows[0].p;
    await draft([posted]);
    await db.query(
      `insert into public.emails (tenant_id, title, doc) values ($1, 'E', $2::jsonb)`,
      [tenantA, JSON.stringify({ src: `https://x.test/social/${await at(mailed)}` })],
    );
    await db.query(
      `insert into public.configs (tenant_id, module, key, body) values ($1, 'brand', 'kit', $2::jsonb)`,
      [tenantA, JSON.stringify({ logo_on_light: set })],
    );
    const copy = await photo();
    await service("select public.mark_social_fitted_copy($1, $2, $3, 'instagram')", [
      tenantA,
      copy,
      cropped,
    ]);
    await draft([copy]);
    const uses = await as<Use>(member, "select * from public.social_asset_uses($1, $2)", [
      tenantA,
      [plain, posted, mailed, set, cropped],
    ]);
    const of = (id: string) => {
      const u = uses.find((use) => use.asset_id === id)!;
      return [u.posts, u.emails, u.settings];
    };
    expect(of(plain)).toEqual([0, 0, 0]);
    expect(of(posted)).toEqual([1, 0, 0]);
    expect(of(mailed)).toEqual([0, 1, 0]);
    expect(of(set)).toEqual([0, 0, 1]);
    expect(of(cropped)).toEqual([1, 0, 0]);
    const all = [plain, posted, mailed, set, cropped];
    await trash(all);
    expect(await wipe(all)).toBe(1);
    expect(await row(plain)).toBeUndefined();
    for (const id of all.slice(1)) expect(await row(id)).toBeDefined();
  });
});

describe("deleting for good", () => {
  it("takes only what is in the Trash, its copies too, and queues every file", async () => {
    const [kept, gone, copy] = [await photo(), await photo(), await photo()];
    await service("select public.mark_social_fitted_copy($1, $2, $3, 'instagram')", [
      tenantA,
      copy,
      gone,
    ]);
    const paths = (
      await db.query<{ p: string }>(
        "select storage_path as p from public.social_assets where id = any ($1)",
        [[gone, copy]],
      )
    ).rows.map((r) => r.p);
    await trash([gone]);
    expect(await wipe([kept, gone])).toBe(1);
    expect(await row(kept)).toBeDefined();
    expect(await row(copy)).toBeUndefined();
    expect(await queued()).toEqual(expect.arrayContaining(paths));
  });

  it("is for owners and admins", async () => {
    const id = await photo();
    await trash([id], member);
    await expect(wipe([id], member)).rejects.toThrow(/owners and admins/);
    expect(await row(id)).toBeDefined();
  });
});

describe("the worker's look", () => {
  it("deletes after 30 days, never sooner, and never what is in use", async () => {
    const [young, old, used] = [await photo(), await photo(), await photo()];
    await draft([used]);
    await trash([young, old, used]);
    await age([young], 29);
    await age([old, used], 31);
    expect(await purge()).toBe(1);
    expect(await row(old)).toBeUndefined();
    expect(await row(young)).toBeDefined();
    expect(await row(used)).toBeDefined();
    // One still in use isn't asked about again for a week, and goes once nothing uses it.
    await db.query("delete from public.social_posts where tenant_id = $1", [tenantA]);
    expect(await purge()).toBe(0);
    await db.query(
      "update public.social_assets set trash_checked_at = now() - interval '8 days' where id = $1",
      [used],
    );
    expect(await purge()).toBe(1);
    expect(await row(used)).toBeUndefined();
  });

  it("hands each file out once, and forgets it when it is done", async () => {
    const before = await queued();
    expect(before.length).toBeGreaterThan(0);
    const claim = () =>
      service<{ p: string }>("select public.claim_social_file_removals() as p").then((rows) =>
        rows.map((r) => r.p),
      );
    expect((await claim()).sort()).toEqual([...before].sort());
    expect(await claim()).toEqual([]);
    await service("select public.finish_social_file_removals($1)", [before]);
    expect(await queued()).toEqual([]);
  });
});

describe("between workspaces", () => {
  it("lets nobody see, trash, restore or delete another workspace's files", async () => {
    const theirs = await photo(tenantB);
    for (const fn of ["trash_social_assets", "restore_social_assets", "delete_social_assets"]) {
      await expect(num(owner, fn, [theirs], tenantB)).rejects.toThrow();
      expect(await num(owner, fn, [theirs])).toBe(0);
    }
    await expect(
      as(owner, "select * from public.social_asset_uses($1, $2)", [tenantB, [theirs]]),
    ).rejects.toThrow();
    expect(
      await as(owner, "select * from public.social_asset_uses($1, $2)", [tenantA, [theirs]]),
    ).toEqual([]);
    expect(await row(theirs)).toEqual({ hidden: false, trashed_at: null });
  });

  it("keeps the worker's functions to the worker", async () => {
    for (const sql of [
      "select public.purge_social_trash()",
      "select public.claim_social_file_removals()",
      "select public.finish_social_file_removals('{}')",
    ]) {
      await expect(as(owner, sql)).rejects.toThrow(/permission denied/);
    }
  });
});
