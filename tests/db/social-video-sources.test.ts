import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { asService, asUser, createTestDb, createUser } from "./harness";

/**
 * Videos from a video source (docs/social-autopilot.md, step 1): only a
 * source the workspace switched on, for a named person with Social, under the
 * reels' monthly allowance; claimed once, and filed as ONE draft only when its
 * checks were written down with nothing wrong. Never across workspaces.
 */

type User = { id: string; email: string };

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

const ask = (
  user: User,
  tenant: string,
  more: Partial<{
    source: string;
    preset: string;
    length: number;
    seed: number;
    limit: number;
    brand: string;
  }> = {},
) =>
  service<{ id: string }>(
    "select public.request_video_render($1, $2, $3, $4, $5, 'drop', $6, $7, $8) as id",
    [
      tenant,
      user.id,
      more.brand ?? null,
      more.source ?? "wave-machine",
      more.preset ?? "night",
      more.length ?? 15,
      more.seed ?? 7,
      more.limit ?? 10,
    ],
  ).then((r) => r[0].id);
const claim = () =>
  service<{ id: string; tenant_id: string; source: string; recipe: object; length_s: number }>(
    "select * from public.claim_video_renders(5)",
  );
const switchOn = (user: User, tenant: string, sources: string[]) =>
  as(user, "select public.save_config($1, 'social', 'video_sources', $2)", [
    tenant,
    { version: 1, sources },
  ]);
const asset = async (tenant: string, name: string) =>
  (
    await service<{ id: string }>(
      "select public.register_social_asset($1, $2, 'video/mp4', 1000, null) as id",
      [tenant, `${tenant}/${name}`],
    )
  )[0].id;
const note = (id: string, problems: string[]) =>
  service("select public.note_video_checks($1, $2)", [
    id,
    { problems, figures: { loudness: -14.1 } },
  ]);
const file = (id: string, assetId: string) =>
  service<{ id: string }>(
    "select public.file_social_video_draft($1, $2, 'Wave machine: Night, drop', 'Wave machine') as id",
    [id, assetId],
  ).then((r) => r[0].id);
const finish = (id: string, ok: boolean) =>
  service("select public.finish_reel_render($1, $2, 'It was silent.')", [id, ok]);

beforeAll(async () => {
  db = await createTestDb();
  alice = { id: await createUser(db, "alice@a.test"), email: "alice@a.test" };
  carol = { id: await createUser(db, "carol@a.test"), email: "carol@a.test" };
  bob = { id: await createUser(db, "bob@b.test"), email: "bob@b.test" };
  const tenantFor = async (owner: User, name: string) =>
    (
      await as<{ id: string }>(
        owner,
        "select id from public.create_tenant($1, 'America/New_York', 'USD')",
        [name],
      )
    )[0].id;
  tenantA = await tenantFor(alice, "Alice Rugs");
  tenantB = await tenantFor(bob, "Bob Pottery");
  await db.query(
    "insert into public.memberships (tenant_id, user_id, role) values ($1, $2, 'member')",
    [tenantA, carol.id],
  );
  const { rows } = await db.query<{ id: string }>(
    "select id from public.brands where tenant_id = $1 and is_default",
    [tenantA],
  );
  await db.query(
    `insert into public.social_accounts (tenant_id, brand_id, network, platform_id, page_id, active)
     values ($1, $2, 'instagram', 'ig-1', 'page-1', true), ($1, $2, 'tiktok', 'tt-1', null, true)`,
    [tenantA, rows[0].id],
  );
});

describe("asking for a video", () => {
  it("needs the source switched on in that workspace", async () => {
    await expect(ask(alice, tenantA)).rejects.toThrow(/source_off/);
    await switchOn(bob, tenantB, ["wave-machine"]);
    await expect(ask(alice, tenantA)).rejects.toThrow(/source_off/);
    await switchOn(alice, tenantA, ["wave-machine"]);
    await expect(ask(alice, tenantA, { source: "other" })).rejects.toThrow(/source_off/);
  });

  it("is only for members with Social, with a recipe that makes sense", async () => {
    await expect(ask(bob, tenantA)).rejects.toThrow(/isn't open to you/);
    await expect(ask(alice, tenantA, { length: 20 })).rejects.toThrow(/bad_length/);
    await expect(ask(alice, tenantA, { preset: "../x" })).rejects.toThrow(/bad_recipe/);
    await expect(ask(alice, tenantA, { seed: 0 })).rejects.toThrow(/bad_recipe/);
    const { rows } = await db.query<{ id: string }>(
      "select id from public.brands where tenant_id = $1",
      [tenantB],
    );
    await expect(ask(alice, tenantA, { brand: rows[0].id })).rejects.toThrow(/Brand not found/);

    await as(alice, "select public.set_tools_per_person($1, true, $2::text[])", [tenantA, []]);
    await as(alice, "select public.set_member_tools($1, $2, $3::text[])", [
      tenantA,
      carol.id,
      ["helpdesk"],
    ]);
    await expect(ask(carol, tenantA)).rejects.toThrow(/isn't open to you/);
    await as(alice, "select public.set_member_tools($1, $2, $3::text[])", [
      tenantA,
      carol.id,
      ["social"],
    ]);
  });

  it("shares the reels' allowance and waiting line, and is never read across", async () => {
    await expect(ask(alice, tenantA, { limit: 0 })).rejects.toThrow(/monthly_limit/);
    const mine = await ask(carol, tenantA);
    await ask(bob, tenantB);
    await expect(ask(alice, tenantA, { limit: 1 })).rejects.toThrow(/monthly_limit/);
    await ask(alice, tenantA);
    await expect(ask(alice, tenantA)).rejects.toThrow(/too_many_waiting/);
    const seen = await as<{ id: string; tenant_id: string }>(
      alice,
      "select id, tenant_id from public.reel_renders",
    );
    expect(seen.map((r) => r.id)).toContain(mine);
    expect(seen.every((r) => r.tenant_id === tenantA)).toBe(true);
    expect((await as(bob, "select id from public.reel_renders")).length).toBe(1);
  });

  it("is the server's and the worker's side only", async () => {
    for (const sql of [
      `select public.request_video_render('${tenantA}', '${alice.id}', null, 'wave-machine', 'night', 'drop', 15, 7, 10)`,
      "select * from public.claim_video_renders(1)",
      "select public.note_video_checks(gen_random_uuid(), '{}')",
      "select public.file_social_video_draft(gen_random_uuid(), gen_random_uuid(), '', '')",
    ]) {
      await expect(as(alice, sql), sql).rejects.toThrow(/permission/);
    }
  });
});

describe("the worker's side", () => {
  it("never hands a video to a worker that only knows project reels", async () => {
    expect(await service("select * from public.claim_reel_renders(5)")).toEqual([]);
  });

  it("hands each out once and files ONE draft, only once it passed its checks", async () => {
    const claimed = await claim();
    expect(claimed).toHaveLength(3);
    expect(await claim()).toEqual([]);
    const [first, second] = claimed.filter((c) => c.tenant_id === tenantA);
    expect(first).toMatchObject({
      source: "wave-machine",
      recipe: { preset: "night", scene: "drop", seed: 7 },
      length_s: 15,
    });
    const video = await asset(tenantA, "video.mp4");

    // Not checked, then checked and wanting: neither becomes a draft.
    await expect(file(first.id, video)).rejects.toThrow(/video_not_checked/);
    await note(first.id, ["silent"]);
    await expect(file(first.id, video)).rejects.toThrow(/video_not_checked/);
    await finish(first.id, false);
    expect(
      await as(alice, "select status, problem, checks from public.reel_renders where id = $1", [
        first.id,
      ]),
    ).toEqual([
      {
        status: "failed",
        problem: "It was silent.",
        checks: { problems: ["silent"], figures: { loudness: -14.1 } },
      },
    ]);
    expect(await as(alice, "select id from public.social_posts")).toEqual([]);

    await note(second.id, []);
    await expect(file(second.id, await asset(tenantB, "theirs.mp4"))).rejects.toThrow(
      /Video not found/,
    );
    const post = await file(second.id, video);
    expect(await file(second.id, video)).toBe(post);
    await finish(second.id, true);
    expect(
      await as(
        alice,
        "select id, status, caption, asset_ids, channels, scheduled_for from public.social_posts",
      ),
    ).toEqual([
      {
        id: post,
        status: "draft",
        caption: "Wave machine",
        asset_ids: [video],
        channels: ["instagram", "tiktok"],
        scheduled_for: null,
      },
    ]);
    expect(
      await as(alice, "select title, source_ref from public.social_assets where id = $1", [video]),
    ).toEqual([{ title: "Wave machine: Night, drop", source_ref: `reel:${second.id}` }]);
    expect(await as(bob, "select id from public.social_posts")).toEqual([]);
  });

  it("writes down one never finished, and a failed one doesn't count", async () => {
    await db.query(
      "update public.reel_renders set started_at = now() - interval '31 minutes' where tenant_id = $1",
      [tenantB],
    );
    await service("select * from public.claim_reel_renders(1)");
    expect(await as(bob, "select status, problem from public.reel_renders")).toEqual([
      { status: "failed", problem: "This video didn't finish. Try making it again." },
    ]);
    const used = await as<{ n: number }>(bob, "select public.reels_this_month($1) as n", [tenantB]);
    expect(used[0].n).toBe(0);
  });
});
