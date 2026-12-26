import type { PGlite } from "@electric-sql/pglite";
import { beforeEach, describe, expect, it } from "vitest";
import { asService, asUser, createTestDb, createUser } from "./harness";

/**
 * The autopilot on "Ask me first" (docs/social-autopilot.md, step 4): an
 * owner's setting alone; one run per brand and day; three tries at most; only
 * a real pass reaches Review, and nothing is ever scheduled. It lets go of a
 * draft a person touched, and never reaches across workspaces.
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
type Run = { status: string; tries: number; problem: string; post_id: string; reasons: string[] };
type Post = { id: string; status: string; review: string | null; planned_for: string | null };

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
/** Leaves only one run, so the next claim is always about it. */
const onlyOne = () =>
  db.query(
    `update public.social_autopilot_runs set status = 'skipped', finished_at = now()
     where id not in (select id from public.social_autopilot_runs order by slot_at limit 1)`,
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

describe("the setting", () => {
  it("is an owner's alone, and can't be proposed by anyone", async () => {
    await expect(save(dan, tenantA, setting(brandA))).rejects.toThrow(/owner_only/);
    await expect(save(carol, tenantA, setting(brandA))).rejects.toThrow();
    await expect(save(bob, tenantA, setting(brandA))).rejects.toThrow();
    for (const user of [alice, dan]) {
      await expect(
        as(user, "select public.propose_config_change($1, 'social', 'autopilot', $2, 's')", [
          tenantA,
          setting(brandA),
        ]),
      ).rejects.toThrow(/owner_only/);
    }
    await save(alice, tenantA, setting(brandA));
    await expect(save(dan, tenantA, setting(brandA, { on: false }))).rejects.toThrow(/owner_only/);
    // Other settings are as they were.
    await save(dan, tenantA, { version: 1, sources: ["wave-machine"] }, "video_sources");
  });

  it("starts nothing when it's off, unreadable, another workspace's brand, or has no account", async () => {
    expect(await claim()).toEqual([]);
    for (const more of [
      { on: false },
      { days: [] },
      { time: "25:00" },
      { sources: ["never-switched-on"] },
      { brand_id: "main" },
    ]) {
      await save(alice, tenantA, setting(brandA, more));
      expect(await claim()).toEqual([]);
    }
    await save(bob, tenantB, { version: 1, sources: ["wave-machine"] }, "video_sources");
    await save(bob, tenantB, setting(brandA));
    expect(await claim()).toEqual([]);
    await save(alice, tenantA, setting(brandA));
    await db.query("update public.social_accounts set active = false");
    expect(await claim()).toEqual([]);
    expect(await runs()).toEqual([]);
  });
});

describe("a run", () => {
  it("is made once for each day, two days ahead, and handed to one worker", async () => {
    await save(alice, tenantA, setting(brandA));
    const [step] = await claim();
    expect(step).toMatchObject({
      tenant_id: tenantA,
      step: "pick",
      tries: 0,
      sources: ["wave-machine"],
      length_s: 15,
    });
    const made = (await runs()).length;
    // Today only counts with three hours to go.
    expect([2, 3]).toContain(made);
    const again = await claim();
    expect(again[0]?.id).not.toBe(step.id);
    expect(await runs()).toHaveLength(made);
    // A step that never came back waits for a person.
    await db.query(
      "update public.social_autopilot_runs set locked_at = now() - interval '21 minutes' where id = $1",
      [step.id],
    );
    await claim();
    expect((await runs())[0]).toMatchObject({ status: "stuck", problem: "It didn't finish." });
  });

  it("asks for its check once the words are on, and a pass waits in Review, unscheduled", async () => {
    await save(alice, tenantA, setting(brandA));
    await claim();
    await onlyOne();
    await service(
      "select public.release_social_autopilot_step(id) from public.social_autopilot_runs",
    );
    const step = await worded();
    expect(await db.query("select 1 from public.social_video_reviews")).toMatchObject({
      rows: [{}],
    });
    expect(await claim()).toEqual([]);
    expect(await look("passed")).toMatchObject({ caption: "Loud lines at night" });
    const [judge] = await claim();
    expect(judge).toMatchObject({ id: step.id, step: "judge", post_id: step.post_id });
    expect(await end(judge.id, "ready")).toBe(true);
    const done = await post(step.post_id!);
    expect(done).toMatchObject({
      status: "draft",
      review: "waiting",
      scheduled_for: null,
      approved_by: null,
      captions: { tiktok: "Short" },
    });
    expect(done.planned_for).not.toBeNull();
    expect((await runs())[0]).toMatchObject({ status: "ready", tries: 1 });
    // Over: nothing more can be done to it.
    await expect(end(judge.id, "stuck")).rejects.toThrow(/run_closed/);
    await expect(start(judge.id)).rejects.toThrow(/run_closed/);
    await expect(words(judge.id, "Other")).rejects.toThrow(/run_closed/);

    // A person sends it back with a note: the reviewer is shown it from then on.
    await as(alice, "select public.send_back_social_post($1, $2, 'The colors look muddy.')", [
      tenantA,
      step.post_id,
    ]);
    expect(await as(alice, "select missed from public.social_video_reviews")).toEqual([
      { missed: "The colors look muddy." },
    ]);
  });

  it("is never ready without a pass, however it is asked", async () => {
    await save(alice, tenantA, setting(brandA));
    await claim();
    await onlyOne();
    await service(
      "select public.release_social_autopilot_step(id) from public.social_autopilot_runs",
    );
    const step = await worded();
    const lock = () => db.query("update public.social_autopilot_runs set locked_at = now()");
    await lock();
    await expect(end(step.id, "ready")).rejects.toThrow(/not_passed/);
    await db.query("update public.social_autopilot_runs set locked_at = null");
    await look("broken");
    const [judge] = await claim();
    await expect(end(judge.id, "ready")).rejects.toThrow(/not_passed/);
    // The same words may be looked at again, since nobody did.
    await words(judge.id, "Loud lines at night", "It broke.");
    await look("failed");
    const [second] = await claim();
    expect(second).toMatchObject({ step: "judge", tries: 2 });
    await expect(end(second.id, "ready")).rejects.toThrow(/not_passed/);
    // But never twice for a better answer.
    await expect(words(second.id, "Loud lines at night")).rejects.toThrow(/already_reviewed/);
    await words(second.id, "Loud lines, late", "Wvae");
    await look("failed");
    const [third] = await claim();
    expect(third.tries).toBe(3);
    await expect(words(third.id, "Once more")).rejects.toThrow(/no_more_tries/);
    await expect(start(third.id)).rejects.toThrow(/no_more_tries/);
    expect(await end(third.id, "stuck", "Wvae")).toBe(true);
    // Not in Review, so "Approve all" can't take it along.
    expect(await post(step.post_id!)).toMatchObject({ status: "draft", review: null });
    expect((await runs())[0]).toMatchObject({ status: "stuck", reasons: ["It broke.", "Wvae"] });
  });

  it("films again in place of a draft that wasn't good enough", async () => {
    await save(alice, tenantA, setting(brandA));
    await claim();
    await onlyOne();
    await service(
      "select public.release_social_autopilot_step(id) from public.social_autopilot_runs",
    );
    const step = await worded();
    await look("failed");
    const [judge] = await claim();
    await start(judge.id, "The picture was empty.");
    expect(await post(step.post_id!)).toBeUndefined();
    await film(false);
    const [retry] = await claim();
    expect(retry).toMatchObject({ step: "retry", tries: 2, post_id: null });
    await start(retry.id, "It was silent.");
    await film();
    const [last] = await claim();
    expect(last).toMatchObject({ step: "words", tries: 3 });
    const drafts = await db.query("select 1 from public.social_posts");
    expect(drafts.rows).toHaveLength(1);
  });

  it("stays inside the month's allowance and the apps switched on", async () => {
    await save(alice, tenantA, setting(brandA));
    const [pick] = await claim();
    await expect(start(pick.id, "", 0)).rejects.toThrow(/monthly_limit/);
    await expect(start(pick.id, "", 50, "never-switched-on")).rejects.toThrow(/source_off/);
    expect(await end(pick.id, "skipped", "None left.")).toBe(true);
    const [next] = await claim();
    // The same reason twice in a row is told once.
    expect(await end(next.id, "skipped", "None left.")).toBe(false);
  });
});

describe("letting go", () => {
  const change: [string, string][] = [
    ["words", "update public.social_posts set caption = 'Mine now'"],
    ["time", "update public.social_posts set planned_for = now() + interval '1 day'"],
    ["review", "update public.social_posts set review = 'waiting'"],
    ["the draft itself", "delete from public.social_posts"],
  ];
  it.each(change)("leaves it alone once a person changes the %s", async (_what, sql) => {
    await save(alice, tenantA, setting(brandA));
    await claim();
    await onlyOne();
    await service(
      "select public.release_social_autopilot_step(id) from public.social_autopilot_runs",
    );
    await worded();
    await look("passed");
    await db.query(sql);
    const [judge] = await claim();
    await expect(end(judge.id, "ready")).rejects.toThrow(/taken_over/);
    await expect(start(judge.id)).rejects.toThrow(/taken_over/);
    await expect(words(judge.id, "Other")).rejects.toThrow(/taken_over/);
    expect(await end(judge.id, "handed")).toBe(false);
  });

  it("stops when it's switched off, and starts nothing after two that needed a person", async () => {
    await save(alice, tenantA, setting(brandA));
    await claim();
    await save(alice, tenantA, setting(brandA, { on: false }));
    expect(await claim()).toEqual([]);
    expect(new Set((await runs()).map((r) => r.status))).toEqual(new Set(["skipped"]));

    const old = (days: number, status: string) =>
      db.query(
        `insert into public.social_autopilot_runs
           (tenant_id, brand_id, slot_day, slot_at, status, finished_at)
         values ($1, $2, current_date - $3::int, now(), $4, now() + interval '1 minute' * (10 - $3::int))`,
        [tenantA, brandA, days, status],
      );
    await db.query("delete from public.social_autopilot_runs");
    await save(alice, tenantA, setting(brandA));
    await old(5, "ready");
    await old(4, "stuck");
    await old(3, "stuck");
    expect(await claim()).toEqual([]);
    // An allowance that ran out doesn't count either way; a good one starts it again.
    await old(2, "skipped");
    expect(await claim()).toEqual([]);
    await old(1, "ready");
    expect(await claim()).toHaveLength(1);
  });
});

describe("who can see and do it", () => {
  it("is read only in its own workspace, by people with Social, and written by no one", async () => {
    await save(alice, tenantA, setting(brandA));
    const [step] = await claim();
    expect((await runs(alice)).length).toBeGreaterThan(0);
    expect((await runs(dan)).length).toBeGreaterThan(0);
    expect(await runs(bob)).toEqual([]);
    expect(await runs(carol)).toEqual([]);
    for (const sql of [
      "update public.social_autopilot_runs set status = 'ready'",
      "delete from public.social_autopilot_runs",
      `insert into public.social_autopilot_runs (tenant_id, brand_id, slot_day, slot_at)
       values ('${tenantA}', '${brandA}', '2030-01-01', now())`,
      "select * from public.claim_social_autopilot_steps(1)",
      `select public.release_social_autopilot_step('${step.id}')`,
      `select public.start_social_autopilot_video('${step.id}', 'wave-machine', 'a', 'b', 15, 1, '', 9, '')`,
      `select public.file_social_autopilot_words('${step.id}', 'x', '{}', '')`,
      `select public.finish_social_autopilot_run('${step.id}', 'stuck', '')`,
    ]) {
      for (const user of [alice, bob]) await expect(as(user, sql)).rejects.toThrow(/permission/);
    }
  });
});
