import type { PGlite } from "@electric-sql/pglite";
import { beforeEach, describe, expect, it } from "vitest";
import { asService, asUser, createTestDb, createUser } from "./harness";

/**
 * The autopilot on "Automatic" (docs/social-autopilot.md, step 4, the owner's
 * yes to rule 6's second exception): a pass is scheduled with nobody pressing
 * only on Automatic, at least 12 hours ahead, with nothing holding the brand;
 * changed words, "Stop it" or leaving Automatic put it back in Review; and the
 * autopilot's approval is refused on any other post.
 */

type User = { id: string; email: string };
type Step = {
  id: string;
  tenant_id: string;
  step: string;
  tries: number;
  post_id: string | null;
  render_id: string | null;
  sources: string[];
  length_s: number;
};
type Run = {
  status: string;
  tries: number;
  problem: string;
  post_id: string;
  reasons: string[];
  went: string | null;
};
type Post = {
  id: string;
  status: string;
  review: string | null;
  planned_for: string | null;
  scheduled_for: string | null;
  approved_via: string | null;
};

let db: PGlite;
let alice: User; // owner of A
let dan: User; // admin of A
let carol: User; // member of A, without Social
let bob: User; // owner of B
let tenantA: string;
let tenantB: string;
let brandA: string;
let files = 0;

const as = <T = Record<string, unknown>>(user: User, sql: string, params: unknown[] = []) =>
  asUser(db, user, async (tx) => (await tx.query<T>(sql, params)).rows);
const service = <T = Record<string, unknown>>(sql: string, params: unknown[] = []) =>
  asService(db, async (tx) => (await tx.query<T>(sql, params)).rows);

const setting = (brand: string, more: object = {}) => ({
  version: 1,
  brands: [
    {
      brand_id: brand,
      on: true,
      days: [0, 1, 2, 3, 4, 5, 6],
      time: "23:59",
      sources: ["wave-machine", "never-switched-on"],
      length: 15,
      ...more,
    },
  ],
});
const save = (user: User, tenant: string, body: object, key = "autopilot") =>
  as(user, "select public.save_config($1, 'social', $2, $3)", [tenant, key, body]);
const claim = () => service<Step>("select * from public.claim_social_autopilot_steps(1)");
const runs = (user: User = alice) =>
  as<Run>(user, "select * from public.social_autopilot_runs order by slot_at");
const post = async (id: string) =>
  (await db.query<Post>("select * from public.social_posts where id = $1", [id])).rows[0];
const start = (run: string, reason = "", limit = 50, source = "wave-machine") =>
  service(
    "select public.start_social_autopilot_video($1, $2, 'night', 'drop', 15, 7, 'question', $3, $4)",
    [run, source, limit, reason],
  );
const words = (run: string, caption: string, reason = "", captions: object = { tiktok: "Short" }) =>
  service("select public.file_social_autopilot_words($1, $2, $3, $4)", [
    run,
    caption,
    captions,
    reason,
  ]);
const end = async (run: string, status: string, problem = "") =>
  (
    await service<{ say: boolean }>(
      "select public.finish_social_autopilot_run($1, $2, $3) as say",
      [run, status, problem],
    )
  )[0].say;

/** The render service's part: the video is made and filed, or it failed. */
async function film(ok = true) {
  const [video] = await service<{ id: string; tenant_id: string }>(
    "select * from public.claim_video_renders(1)",
  );
  if (ok) {
    await service("select public.note_video_checks($1, $2)", [video.id, { problems: [] }]);
    const [asset] = await service<{ id: string }>(
      "select public.register_social_asset($1, $2, 'video/mp4', 1000, null) as id",
      [video.tenant_id, `${video.tenant_id}/${++files}.mp4`],
    );
    await service("select public.file_social_video_draft($1, $2, 'Night', 'Wave machine')", [
      video.id,
      asset.id,
    ]);
  }
  await service("select public.finish_reel_render($1, $2, 'It was silent.')", [video.id, ok]);
}
/** The reviewer's part. */
async function look(status: "passed" | "failed" | "broken") {
  const [review] = await service<{ id: string; caption: string }>(
    "select * from public.claim_social_video_reviews(1)",
  );
  const found = status === "failed" ? [{ kind: "spelling", where: "words", what: "Wvae" }] : [];
  await service("select public.finish_social_video_review($1, $2, $3::jsonb, '')", [
    review.id,
    status,
    JSON.stringify(found),
  ]);
  return review;
}
/** One run, from its start to words waiting for their check. */
async function worded(caption = "Loud lines at night") {
  const [pick] = await claim();
  await start(pick.id);
  await film();
  const [step] = await claim();
  expect(step).toMatchObject({ id: pick.id, step: "words", tries: 1 });
  await words(step.id, caption);
  return step;
}
/** Leaves only the LAST run (two days ahead), so the next claim is about it. */
const onlyLast = () =>
  db.query(
    `update public.social_autopilot_runs set status = 'skipped', finished_at = now()
     where id not in (select id from public.social_autopilot_runs order by slot_at desc limit 1)`,
  );

beforeEach(async () => {
  db = await createTestDb();
  alice = { id: await createUser(db, "alice@a.test"), email: "alice@a.test" };
  dan = { id: await createUser(db, "dan@a.test"), email: "dan@a.test" };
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
    `insert into public.memberships (tenant_id, user_id, role)
     values ($1, $2, 'member'), ($1, $3, 'admin')`,
    [tenantA, carol.id, dan.id],
  );
  await as(alice, "select public.set_tools_per_person($1, true, $2::text[])", [tenantA, []]);
  const { rows } = await db.query<{ id: string }>(
    "select id from public.brands where tenant_id = $1 and is_default",
    [tenantA],
  );
  brandA = rows[0].id;
  await db.query(
    `insert into public.social_accounts (tenant_id, brand_id, network, platform_id, page_id, active)
     values ($1, $2, 'instagram', 'ig-1', 'page-1', true), ($1, $2, 'tiktok', 'tt-1', null, true)`,
    [tenantA, brandA],
  );
  await save(alice, tenantA, { version: 1, sources: ["wave-machine"] }, "video_sources");
});

/** A run two days ahead that passed its look, ready to finish. */
async function passedRun(more: object = { mode: "automatic" }) {
  await save(alice, tenantA, setting(brandA, more));
  await claim();
  await onlyLast();
  await service(
    "select public.release_social_autopilot_step(id) from public.social_autopilot_runs",
  );
  const step = await worded();
  await look("passed");
  const [judge] = await claim();
  expect(judge).toMatchObject({ id: step.id, step: "judge" });
  return { run: judge.id, postId: step.post_id! };
}
const lastRun = async () => (await runs()).find((r) => r.status !== "skipped") as Run;

describe("on Automatic", () => {
  it("schedules a pass for its time, with nobody's name on it", async () => {
    const { run, postId } = await passedRun();
    expect(await end(run, "ready")).toBe(true);
    const p = await post(postId);
    expect(p).toMatchObject({
      status: "scheduled",
      review: null,
      approved_by: null,
      approved_via: "autopilot",
      planned_for: null,
    });
    expect(p.scheduled_for).not.toBeNull();
    expect(await lastRun()).toMatchObject({ status: "ready", went: "scheduled", problem: "" });
    // TikTok: "Only you" until the owner picks otherwise, nothing else switched on.
    const [{ target_options }] = await service<{ target_options: Record<string, object> }>(
      "select target_options from public.social_posts where id = $1",
      [postId],
    );
    expect(Object.values(target_options)).toEqual([
      {
        privacy_level: "SELF_ONLY",
        allow_comment: false,
        allow_duet: false,
        allow_stitch: false,
        brand_organic: false,
        brand_content: false,
      },
    ]);
  });

  it("uses the owner's TikTok choice", async () => {
    const { run, postId } = await passedRun({
      mode: "automatic",
      tiktok_privacy: "PUBLIC_TO_EVERYONE",
      tiktok_brand: true,
    });
    await end(run, "ready");
    const [{ target_options }] = await service<{ target_options: Record<string, object> }>(
      "select target_options from public.social_posts where id = $1",
      [postId],
    );
    expect(Object.values(target_options)[0]).toMatchObject({
      privacy_level: "PUBLIC_TO_EVERYONE",
      brand_organic: true,
    });
    expect(await post(postId)).toMatchObject({ status: "scheduled" });
  });

  it("still waits in Review on Ask me first", async () => {
    const { run, postId } = await passedRun({});
    await end(run, "ready");
    expect(await post(postId)).toMatchObject({ status: "draft", review: "waiting" });
    expect(await lastRun()).toMatchObject({ went: "review", problem: "" });
  });

  it("waits in Review, saying why, when an account needs connecting again", async () => {
    const { run, postId } = await passedRun();
    await db.query(
      "update public.social_accounts set needs_login = true where platform_id = 'ig-1'",
    );
    await end(run, "ready");
    expect(await post(postId)).toMatchObject({ status: "draft", review: "waiting" });
    expect((await lastRun()).problem).toMatch(/connecting again/);
  });

  it("waits in Review when its time is less than 12 hours away", async () => {
    const { run, postId } = await passedRun();
    await db.query(
      "update public.social_autopilot_runs set slot_at = now() + interval '6 hours' where id = $1",
      [run],
    );
    await end(run, "ready");
    expect(await post(postId)).toMatchObject({ status: "draft", review: "waiting" });
    expect((await lastRun()).problem).toMatch(/12 hours/);
  });

  it("waits in Review after its last two posts made by itself both failed", async () => {
    const { run, postId } = await passedRun();
    await db.query("alter table public.social_posts disable trigger user");
    for (const days of [3, 4]) {
      await db.query(
        `insert into public.social_posts (tenant_id, brand_id, status, scheduled_for, caption,
           channels, approved_via, updated_at)
         values ($1, $2, 'failed', now() - make_interval(days => $3), 'x',
           array['instagram']::text[], 'autopilot', now())`,
        [tenantA, brandA, days],
      );
    }
    await db.query("alter table public.social_posts enable trigger user");
    await end(run, "ready");
    expect(await post(postId)).toMatchObject({ status: "draft", review: "waiting" });
    expect((await lastRun()).problem).toMatch(/last two posts/);
  });
});

describe("once scheduled by itself", () => {
  it("goes back to Review when its words change", async () => {
    const { run, postId } = await passedRun();
    await end(run, "ready");
    await db.query("update public.social_posts set caption = 'Changed words' where id = $1", [
      postId,
    ]);
    expect(await post(postId)).toMatchObject({
      status: "draft",
      review: "waiting",
      scheduled_for: null,
      approved_via: null,
    });
    expect((await post(postId)).planned_for).not.toBeNull();
  });

  it("is stopped by anyone who approves posts, in their own workspace only", async () => {
    const { run, postId } = await passedRun();
    await end(run, "ready");
    const stop = (user: User, tenant = tenantA) =>
      as(user, "select public.stop_social_autopilot_post($1, $2)", [tenant, postId]);
    await expect(stop(carol)).rejects.toThrow();
    await expect(stop(bob, tenantB)).rejects.toThrow(/not found/i);
    await expect(stop(bob)).rejects.toThrow();
    await stop(dan);
    expect(await post(postId)).toMatchObject({
      status: "draft",
      review: "waiting",
      approved_via: null,
    });
    await expect(stop(alice)).rejects.toThrow(/not_waiting/);
  });

  it("goes back to Review when the brand leaves Automatic", async () => {
    const { run, postId } = await passedRun();
    await end(run, "ready");
    await save(alice, tenantA, setting(brandA, { mode: "ask" }));
    expect(await post(postId)).toMatchObject({ status: "draft", review: "waiting" });
  });

  it("goes back to Review when the apps are no longer for the brand", async () => {
    const { run, postId } = await passedRun();
    await end(run, "ready");
    const apps = (brands: string[]) =>
      save(alice, tenantA, { version: 1, sources: ["wave-machine"], brands }, "video_sources");
    await apps([brandA]);
    expect(await post(postId)).toMatchObject({ status: "scheduled" });
    const { rows } = await db.query<{ id: string }>(
      `insert into public.brands (tenant_id, name, slug, kit_key)
       values ($1, 'Night Sounds', 'night-sounds', 'kit-' || gen_random_uuid()) returning id`,
      [tenantA],
    );
    await apps([rows[0].id]);
    expect(await post(postId)).toMatchObject({ status: "draft", review: "waiting" });
  });

  it("is refused for any post the autopilot didn't make, and a person's OK clears it", async () => {
    const { run, postId } = await passedRun();
    await end(run, "ready");
    const {
      rows: [other],
    } = await db.query<{ id: string }>(
      `insert into public.social_posts (tenant_id, brand_id, status, caption, channels)
       values ($1, $2, 'draft', 'Mine', array['instagram']::text[])
       returning id`,
      [tenantA, brandA],
    );
    // Whoever writes the row.
    await expect(
      db.query(
        `update public.social_posts set status = 'scheduled', scheduled_for = now() + interval '1 day',
           approved_via = 'autopilot' where id = $1`,
        [other.id],
      ),
    ).rejects.toThrow(/needs_approval/);
    await db.query(
      "update public.social_posts set approved_by = $2, approved_at = now() where id = $1",
      [postId, alice.id],
    );
    expect(await post(postId)).toMatchObject({ status: "scheduled", approved_via: null });
  });
});
