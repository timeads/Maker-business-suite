import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { asService, asUser, createTestDb, createUser } from "./harness";

type User = { id: string; email: string };

let db: PGlite;
let owner: User;
let other: User;
let tenantA: string;
let tenantB: string;
let postA: string;
let postB: string;

const as = <T>(user: User, sql: string, params: unknown[] = []) =>
  asUser(db, user, async (tx) => (await tx.query<T>(sql, params)).rows);

const due = () =>
  asService(
    db,
    async (tx) =>
      (
        await tx.query<{ post_id: string; target: string; place: string; media_id: string }>(
          "select post_id, target, place, media_id from public.social_stats_due(50) order by target",
        )
      ).rows,
  );

const file = (tenant: string, rows: object[]) =>
  asService(
    db,
    async (tx) =>
      (
        await tx.query<{ n: number }>("select public.file_social_post_stats($1, $2) as n", [
          tenant,
          JSON.stringify(rows),
        ])
      ).rows[0].n,
  );

const publishedPost = async (tenant: string, results: object, ago = "1 day") =>
  (
    await db.query<{ id: string }>(
      `insert into public.social_posts (tenant_id, caption, channels, status, scheduled_for, published_at, results)
       values ($1, 'A new rug', array['facebook','instagram']::text[], 'published', now() - $2::interval, now() - $2::interval, $3)
       returning id`,
      [tenant, ago, JSON.stringify(results)],
    )
  ).rows[0].id;

beforeAll(async () => {
  db = await createTestDb();
  owner = { id: await createUser(db, "owner@a.test"), email: "owner@a.test" };
  other = { id: await createUser(db, "other@b.test"), email: "other@b.test" };
  tenantA = (
    await as<{ id: string }>(owner, "select id from public.create_tenant('Studio A', 'UTC', 'USD')")
  )[0].id;
  tenantB = (
    await as<{ id: string }>(other, "select id from public.create_tenant('Studio B', 'UTC', 'USD')")
  )[0].id;
  await db.query(
    `insert into public.connections (tenant_id, provider, external_account_id)
     values ($1, 'meta', 'page-a'), ($2, 'meta', 'page-b')`,
    [tenantA, tenantB],
  );
  postA = await publishedPost(tenantA, {
    facebook: { id: "fb_1" },
    instagram: { id: "ig_1" },
  });
  postB = await publishedPost(tenantB, { instagram: { error: "no" } });
});

describe("post results", () => {
  it("lists the targets that went out and haven't been read", async () => {
    const rows = await due();
    expect(rows.filter((r) => r.post_id === postA).map((r) => [r.target, r.media_id])).toEqual([
      ["facebook", "fb_1"],
      ["instagram", "ig_1"],
    ]);
    // A target that failed has nothing to read.
    expect(rows.some((r) => r.post_id === postB)).toBe(false);
  });

  it("files figures for the workspace's own targets only", async () => {
    const n = await file(tenantA, [
      { post_id: postA, target: "instagram", media_id: "ig_1", reach: 120, likes: 9, saves: 2 },
      { post_id: postA, target: "facebook", media_id: "wrong", likes: 99 },
      { post_id: postA, target: "tiktok", media_id: "ig_1", likes: 5 },
    ]);
    expect(n).toBe(1);
    // Another workspace can't file onto this post.
    expect(
      await file(tenantB, [{ post_id: postA, target: "facebook", media_id: "fb_1", likes: 1 }]),
    ).toBe(0);
    const rows = await as<{ target: string; reach: number; likes: number; saves: number }>(
      owner,
      "select target, reach, likes, saves from public.social_post_stats",
    );
    expect(rows).toEqual([{ target: "instagram", reach: 120, likes: 9, saves: 2 }]);
  });

  it("keeps earlier figures when a later read leaves them out", async () => {
    await file(tenantA, [
      { post_id: postA, target: "instagram", media_id: "ig_1", likes: 14, reach: "lots" },
    ]);
    const [row] = await as<{ reach: number; likes: number; error: string | null }>(
      owner,
      "select reach, likes, error from public.social_post_stats where target = 'instagram'",
    );
    expect(row).toEqual({ reach: 120, likes: 14, error: null });
    await file(tenantA, [
      { post_id: postA, target: "instagram", media_id: "ig_1", error: "Instagram said no" },
    ]);
    const [after] = await as<{ likes: number; error: string }>(
      owner,
      "select likes, error from public.social_post_stats where target = 'instagram'",
    );
    expect(after).toEqual({ likes: 14, error: "Instagram said no" });
  });

  it("doesn't ask again until the read is old enough", async () => {
    const rows = await due();
    expect(rows.filter((r) => r.post_id === postA).map((r) => r.target)).toEqual(["facebook"]);
    await db.query(
      "update public.social_post_stats set read_at = now() - interval '7 hours' where post_id = $1",
      [postA],
    );
    expect((await due()).filter((r) => r.post_id === postA).map((r) => r.target)).toEqual([
      "facebook",
      "instagram",
    ]);
  });

  it("stops reading a post after a month", async () => {
    const old = await publishedPost(tenantA, { facebook: { id: "fb_old" } }, "40 days");
    expect((await due()).some((r) => r.post_id === old)).toBe(false);
  });

  it("keeps each workspace's results to itself, and nobody but the server writes them", async () => {
    await file(tenantB, []);
    expect(await as(other, "select 1 from public.social_post_stats")).toHaveLength(0);
    await expect(
      as(owner, "update public.social_post_stats set likes = 1000 where tenant_id = $1", [tenantA]),
    ).rejects.toThrow();
    await expect(
      as(owner, "select public.file_social_post_stats($1, '[]'::jsonb)", [tenantA]),
    ).rejects.toThrow();
    await expect(as(owner, "select * from public.social_stats_due(5)")).rejects.toThrow();
  });
});
