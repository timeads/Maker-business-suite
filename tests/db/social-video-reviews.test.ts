import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { asService, asUser, createTestDb, createUser } from "./harness";

/**
 * The reviewer (docs/social-autopilot.md, step 2): every video from a source
 * waits for a look the moment it is filed, a look belongs to exactly that
 * file and those words, the same ones are never looked at twice, and nothing
 * here moves the post. Never across workspaces.
 */

type User = { id: string; email: string };
type Look = { id: string; status: string; current: boolean; missed: string | null };

let db: PGlite;
let alice: User; // owner of A
let carol: User; // member of A, without Social
let bob: User; // owner of B
let tenantA: string;
let tenantB: string;
let post: string;

const as = <T = Record<string, unknown>>(user: User, sql: string, params: unknown[] = []) =>
  asUser(db, user, async (tx) => (await tx.query<T>(sql, params)).rows);
const service = <T = Record<string, unknown>>(sql: string, params: unknown[] = []) =>
  asService(db, async (tx) => (await tx.query<T>(sql, params)).rows);

const claim = () =>
  service<{ id: string; post_id: string; caption: string; storage_path: string; source: string }>(
    "select * from public.claim_social_video_reviews(5)",
  );
const finish = (id: string, status: string, findings: unknown[] = []) =>
  service("select public.finish_social_video_review($1, $2, $3::jsonb, '')", [
    id,
    status,
    JSON.stringify(findings),
  ]);
const looks = (user: User, tenant: string) =>
  as<Look>(user, "select * from public.social_video_reviews_for($1, $2)", [tenant, [post]]);
const askAgain = (user: User, tenant: string) =>
  as(user, "select public.request_social_video_review($1, $2)", [tenant, post]);
const reword = (words: string) =>
  db.query("update public.social_posts set caption = $2 where id = $1", [post, words]);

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
  await as(alice, "select public.set_tools_per_person($1, true, $2::text[])", [tenantA, []]);
  await as(alice, "select public.save_config($1, 'social', 'video_sources', $2)", [
    tenantA,
    { version: 1, sources: ["wave-machine"] },
  ]);
  await service(
    "select public.request_video_render($1, $2, null, 'wave-machine', 'night', 'drop', 15, 7, 10)",
    [tenantA, alice.id],
  );
  const [video] = await service<{ id: string }>("select id from public.claim_video_renders(1)");
  await service("select public.note_video_checks($1, $2)", [
    video.id,
    { problems: [], figures: { loudness: -14.1 } },
  ]);
  const [asset] = await service<{ id: string }>(
    "select public.register_social_asset($1, $2, 'video/mp4', 1000, null) as id",
    [tenantA, `${tenantA}/v.mp4`],
  );
  const filed = () =>
    service<{ id: string }>(
      "select public.file_social_video_draft($1, $2, 'Night', 'Wave machine') as id",
      [video.id, asset.id],
    );
  post = (await filed())[0].id;
  await filed();
});

describe("a look at a video", () => {
  it("waits from the moment the draft is filed, once", async () => {
    expect(await looks(alice, tenantA)).toMatchObject([{ status: "queued", current: true }]);
    expect(await as(alice, "select 1 from public.social_video_reviews")).toHaveLength(1);
    await expect(askAgain(alice, tenantA)).rejects.toThrow(/review_waiting/);
  });

  it("is handed out once, with the words as they are, and passes only when clean", async () => {
    const [look] = await claim();
    expect(look).toMatchObject({
      post_id: post,
      caption: "Wave machine",
      storage_path: `${tenantA}/v.mp4`,
      source: "wave-machine",
    });
    expect(await claim()).toEqual([]);
    const finding = { kind: "spelling", where: "words", what: "Wvae" };
    await expect(finish(look.id, "passed", [finding])).rejects.toThrow(/pass_is_clean/);
    await expect(finish(look.id, "failed")).rejects.toThrow(/pass_is_clean/);
    await finish(look.id, "queued");
    const [again] = await claim();
    expect(again.id).toBe(look.id);
    await finish(look.id, "passed");
    // Settled: a late second answer changes nothing.
    await finish(look.id, "failed", [finding]);
    expect(await looks(alice, tenantA)).toMatchObject([{ status: "passed", current: true }]);
  });

  it("is never repeated for the same file and words, and stops counting when they change", async () => {
    await expect(askAgain(alice, tenantA)).rejects.toThrow(/already_reviewed/);
    await reword("Wave machine at night");
    expect(await looks(alice, tenantA)).toMatchObject([{ status: "passed", current: false }]);
    await askAgain(alice, tenantA);
    const [look] = await claim();
    expect(look.caption).toBe("Wave machine at night");
    // Changed while it was being looked at: the answer is about the old words.
    await reword("Something else");
    await finish(look.id, "passed");
    expect(await looks(alice, tenantA)).toMatchObject([{ status: "passed", current: false }]);
  });

  it("is written down as broken when it never finishes or the video is gone", async () => {
    await askAgain(alice, tenantA);
    await claim();
    await db.query(
      "update public.social_video_reviews set started_at = now() - interval '16 minutes' where status = 'working'",
    );
    await claim();
    expect(await looks(alice, tenantA)).toMatchObject([{ status: "broken" }]);
    const { rows } = await db.query<{ asset_ids: string[] }>(
      "select asset_ids from public.social_posts where id = $1",
      [post],
    );
    await askAgain(alice, tenantA);
    await db.query("update public.social_posts set asset_ids = '{}' where id = $1", [post]);
    expect(await claim()).toEqual([]);
    expect(await looks(alice, tenantA)).toMatchObject([{ status: "broken" }]);
    await db.query("update public.social_posts set asset_ids = $2 where id = $1", [
      post,
      rows[0].asset_ids,
    ]);
  });

  it("keeps what a person says it missed, only on one that passed", async () => {
    const miss = (user: User, tenant: string, id: string, words: string) =>
      as(user, "select public.note_social_video_miss($1, $2, $3)", [tenant, id, words]);
    const [broken] = await looks(alice, tenantA);
    await expect(miss(alice, tenantA, broken.id, "x")).rejects.toThrow(/Review not found/);
    await askAgain(alice, tenantA);
    const [look] = await claim();
    await finish(look.id, "passed");
    await expect(miss(alice, tenantA, look.id, "  ")).rejects.toThrow(/needs_words/);
    await expect(miss(bob, tenantB, look.id, "x")).rejects.toThrow(/Review not found/);
    await miss(alice, tenantA, look.id, "The eyes were cut off.");
    expect((await looks(alice, tenantA))[0].missed).toBe("The eyes were cut off.");
  });

  it("never moves the post, and never asks about one that has gone out", async () => {
    expect(await as(alice, "select status, scheduled_for from public.social_posts")).toEqual([
      { status: "draft", scheduled_for: null },
    ]);
    await db.query(
      "update public.social_posts set status = 'published', scheduled_for = now() where id = $1",
      [post],
    );
    await expect(askAgain(alice, tenantA)).rejects.toThrow(/already_out/);
  });

  it("is never read, asked for or written from outside", async () => {
    for (const user of [bob, carol]) {
      expect(await as(user, "select 1 from public.social_video_reviews")).toEqual([]);
      await expect(looks(user, tenantA)).rejects.toThrow();
      await expect(askAgain(user, tenantA)).rejects.toThrow();
    }
    expect(await looks(bob, tenantB)).toEqual([]);
    await expect(askAgain(bob, tenantB)).rejects.toThrow(/Video not found/);
    for (const sql of [
      "update public.social_video_reviews set status = 'passed'",
      `insert into public.social_video_reviews (tenant_id, post_id) values ('${tenantA}', '${post}')`,
      "select * from public.claim_social_video_reviews(1)",
      "select public.finish_social_video_review(gen_random_uuid(), 'passed', '[]', '')",
    ]) {
      await expect(as(alice, sql), sql).rejects.toThrow(/permission/);
    }
  });
});
