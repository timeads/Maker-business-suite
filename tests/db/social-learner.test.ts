import type { PGlite } from "@electric-sql/pglite";
import { beforeEach, describe, expect, it } from "vitest";
import { asService, asUser, createTestDb, createUser } from "./harness";

/**
 * Learning what works (docs/social-autopilot.md, step 5): figures kept at two
 * and seven days, TikTok's read only where a login allowed it, and one note a
 * week per brand on the autopilot. Nothing crosses workspaces.
 */

type User = { id: string; email: string };
let db: PGlite;
let alice: User; // owner of A
let carol: User; // member of A, without Social
let bob: User; // owner of B
let tenantA: string;
let tenantB: string;
let brandA: string;
let account: string;
let next = 0;

const as = <T = Record<string, unknown>>(user: User, sql: string, params: unknown[] = []) =>
  asUser(db, user, async (tx) => (await tx.query<T>(sql, params)).rows);
const service = <T = Record<string, unknown>>(sql: string, params: unknown[] = []) =>
  asService(db, async (tx) => (await tx.query<T>(sql, params)).rows);

const media = (n: number) => `70000000000000${1000 + n}`;
async function published(ago: string, network: "instagram" | "tiktok" = "instagram", id?: string) {
  const mediaId = id ?? media(++next);
  const target = network === "tiktok" ? `${account}:tiktok` : "instagram";
  const { rows } = await db.query<{ id: string }>(
    `insert into public.social_posts
       (tenant_id, brand_id, caption, channels, status, scheduled_for, published_at, results)
     values ($1, $2, 'Listen', array[$5]::text[], 'published', now() - $3::interval,
       now() - $3::interval, $4) returning id`,
    [tenantA, brandA, ago, JSON.stringify({ [target]: { id: mediaId } }), network],
  );
  return { id: rows[0].id, target, media: mediaId };
}
type Out = Awaited<ReturnType<typeof published>>;
const file = async (post: Out, figures: object, tenant = tenantA) =>
  (
    await service<{ n: number }>("select public.file_social_post_stats($1, $2) as n", [
      tenant,
      JSON.stringify([{ post_id: post.id, target: post.target, media_id: post.media, ...figures }]),
    ])
  )[0].n;
const stats = async (post: Out) =>
  (
    await db.query<{ day2: object | null; day7: object | null; views: number }>(
      "select day2, day7, views from public.social_post_stats where post_id = $1",
      [post.id],
    )
  ).rows[0];
const later = (post: Out, by: string) =>
  db.query(
    `with p as (update public.social_posts set published_at = published_at - $2::interval where id = $1)
     update public.social_post_stats set published_at = published_at - $2::interval,
       read_at = read_at - $2::interval where post_id = $1`,
    [post.id, by],
  );
const autopilot = (on: boolean) =>
  as(alice, "select public.save_config($1, 'social', 'autopilot', $2)", [
    tenantA,
    { version: 1, brands: [{ brand_id: brandA, on, days: [1], time: "18:00", sources: [] }] },
  ]);
const notesDue = () =>
  service<{ brand_id: string; week: string }>(
    "select brand_id, week::text from public.social_learning_notes_due(5)",
  );

beforeEach(async () => {
  db = await createTestDb();
  alice = { id: await createUser(db, "alice@a.test"), email: "alice@a.test" };
  carol = { id: await createUser(db, "carol@a.test"), email: "carol@a.test" };
  bob = { id: await createUser(db, "bob@b.test"), email: "bob@b.test" };
  const tenantFor = async (owner: User, name: string) =>
    (
      await as<{ id: string }>(owner, "select id from public.create_tenant($1, 'UTC', 'USD')", [
        name,
      ])
    )[0].id;
  tenantA = await tenantFor(alice, "Alice Rugs");
  tenantB = await tenantFor(bob, "Bob Pottery");
  await db.query(
    "insert into public.memberships (tenant_id, user_id, role) values ($1, $2, 'member')",
    [tenantA, carol.id],
  );
  await as(alice, "select public.set_tools_per_person($1, true, $2::text[])", [tenantA, []]);
  brandA = (
    await db.query<{ id: string }>(
      "select id from public.brands where tenant_id = $1 and is_default",
      [tenantA],
    )
  ).rows[0].id;
  account = (
    await db.query<{ id: string }>(
      `insert into public.social_accounts (tenant_id, brand_id, network, platform_id, login_id, active)
       values ($1, $2, 'tiktok', 'tt-1', 'login-1', true) returning id`,
      [tenantA, brandA],
    )
  ).rows[0].id;
  await db.query(
    `insert into public.connections (tenant_id, provider, external_account_id, metadata)
     values ($1, 'meta', 'page', '{}'),
       ($1, 'tiktok', 'login-1', '{"logins":[{"id":"login-1","scopes":["video.publish"]}]}')`,
    [tenantA],
  );
});

describe("figures at the same age", () => {
  it("keeps the first good read after two days and after seven, once", async () => {
    const post = await published("1 day");
    await file(post, { views: 10 });
    expect(await stats(post)).toMatchObject({ day2: null, day7: null });
    await later(post, "1 day 1 hour");
    await file(post, { error: "Meta answered 500" });
    expect((await stats(post)).day2).toBeNull();
    await file(post, { views: 50, likes: 4 });
    await file(post, { views: 60 });
    expect(await stats(post)).toEqual({ day2: { views: 50, likes: 4 }, day7: null, views: 60 });
    await later(post, "5 days");
    await file(post, { views: 90 });
    expect(await stats(post)).toMatchObject({ day2: { views: 50 }, day7: { views: 90 } });
  });

  it("doesn't call a late first read two or seven days", async () => {
    const between = await published("5 days");
    const old = await published("15 days");
    for (const post of [between, old]) {
      await file(post, { views: 10 });
      expect(await stats(post)).toMatchObject({ day2: null, day7: null });
    }
  });

  it("is due as soon as a post passes its second day, however lately it was read", async () => {
    const post = await published("47 hours 59 minutes");
    await file(post, { views: 10 });
    const due = async () =>
      (await service<{ post_id: string }>("select post_id from public.social_stats_due(50)"))
        .length;
    expect(await due()).toBe(0);
    await db.query(
      "update public.social_posts set published_at = published_at - interval '2 minutes'",
    );
    await db.query("update public.social_post_stats set read_at = now() - interval '5 minutes'");
    expect(await due()).toBe(1);
  });
});

describe("TikTok", () => {
  const due = () =>
    service<{ post_id: string; login_id: string; media_id: string }>(
      "select post_id, login_id, media_id from public.social_tiktok_stats_due(50)",
    );
  const allow = () =>
    db.query(
      `update public.connections set metadata =
         '{"logins":[{"id":"login-1","scopes":["video.publish","video.list"]}]}'
       where provider = 'tiktok'`,
    );

  it("lists public videos only, of logins that allowed it, apart from Meta's", async () => {
    const post = await published("1 day", "tiktok");
    // One only the account can see has just TikTok's own reference.
    await published("1 day", "tiktok", "v_pub_file~v2.123");
    expect(await due()).toEqual([]);
    await allow();
    expect(await due()).toEqual([{ post_id: post.id, login_id: "login-1", media_id: post.media }]);
    expect(await service("select * from public.social_stats_due(50)")).toEqual([]);
    expect(await file(post, { views: 7 }, tenantB)).toBe(0);
    expect(await file(post, { views: 7 })).toBe(1);
    expect(await due()).toEqual([]);
    expect(await as(alice, "select place, views from public.social_post_stats")).toEqual([
      { place: "tiktok", views: 7 },
    ]);
  });
});

describe("the weekly note", () => {
  const video = async () => {
    const post = await published("3 days");
    await file(post, { views: 10 });
    await db.query(
      `insert into public.reel_renders (tenant_id, brand_id, length_s, source, recipe, status, post_id)
       values ($1, $2, 15, 'wave-machine', '{"preset":"a","scene":"b","seed":1}', 'done', $3)`,
      [tenantA, brandA, post.id],
    );
  };

  it("is due once a week for a brand on the autopilot, after eight videos with results", async () => {
    // The database's own clock decides; before 9 on a Monday nothing is due.
    const [{ early }] = await service<{ early: boolean }>(
      "select now() < date_trunc('week', now()) + interval '9 hours' as early",
    );
    await autopilot(true);
    for (let n = 0; n < 7; n++) await video();
    expect(await notesDue()).toEqual([]);
    await video();
    const due = await notesDue();
    expect(due.map((d) => d.brand_id)).toEqual(early ? [] : [brandA]);
    await autopilot(false);
    expect(await notesDue()).toEqual([]);
    await autopilot(true);

    const keep = async (tenant: string) =>
      (
        await service<{ first: boolean }>(
          `select public.file_social_learning_note($1, $2, date_trunc('week', now())::date, '["Hi"]') as first`,
          [tenant, brandA],
        )
      )[0].first;
    expect(await keep(tenantB)).toBe(false);
    expect(await keep(tenantA)).toBe(true);
    expect(await keep(tenantA)).toBe(false);
    expect(await notesDue()).toEqual([]);

    const read = "select lines from public.social_learning_notes";
    expect(await as(alice, read)).toEqual([{ lines: ["Hi"] }]);
    expect(await as(bob, read)).toEqual([]);
    expect(await as(carol, read)).toEqual([]);
  });

  it("is written by no one but the server", async () => {
    for (const sql of [
      `insert into public.social_learning_notes (tenant_id, brand_id, week, lines)
       values ('${tenantA}', '${brandA}', '2027-01-04', '[]')`,
      "delete from public.social_learning_notes",
      "select * from public.social_learning_notes_due(5)",
      "select * from public.social_tiktok_stats_due(5)",
      `select public.file_social_learning_note('${tenantA}', '${brandA}', '2027-01-04', '[]')`,
    ]) {
      for (const user of [alice, bob]) await expect(as(user, sql)).rejects.toThrow(/permission/);
    }
  });
});
