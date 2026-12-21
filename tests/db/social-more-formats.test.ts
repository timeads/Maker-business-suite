import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { asService, asUser, createTestDb, createUser } from "./harness";

/**
 * One post, more formats: the Story beside a feed post (a person's "Add a
 * Story" and the monthly run's) and posting a post that did well again with
 * fresh words. Every name here is invented.
 */

type User = { id: string; email: string };

let db: PGlite;
let owner: User;
let member: User;
let other: User;
let tenantA: string;
let tenantB: string;
let brandA: string;
let photos: string[];
let video: string;

function as<T>(user: User, sql: string, params: unknown[] = []): Promise<T[]> {
  return asUser(db, user, async (tx) => (await tx.query<T>(sql, params)).rows);
}
function service<T>(sql: string, params: unknown[] = []): Promise<T[]> {
  return asService(db, async (tx) => (await tx.query<T>(sql, params)).rows);
}

const STORY = (path: string | null, format = "9:16", count = 1) => ({
  v: 1,
  format,
  slides: Array.from({ length: count }, (_, i) => ({
    id: `s${i + 1}`,
    bg: "#223344",
    image: path ? `https://files.test/storage/v1/object/public/social/${path}` : null,
    layers: [],
    pics: [],
  })),
});

async function feedPost(
  extra: { status?: string; assets?: string[]; planned?: string; channels?: string[] } = {},
): Promise<string> {
  const assets = extra.assets ?? [photos[0], photos[1]];
  const status = extra.status ?? "draft";
  return (
    await db.query<{ id: string }>(
      `insert into public.social_posts
         (tenant_id, caption, ai_draft, channels, status, asset_id, asset_ids, planned_for,
          scheduled_for, published_at)
       values ($1, 'Moss runner, start to finish', 'Moss runner, start to finish', $2::text[], $3::public.social_post_status,
               $6, $4::uuid[], $5::timestamptz, case when $3 <> 'draft' then now() - interval '100 days' end,
               case when $3 = 'published' then now() - interval '100 days' end)
       returning id`,
      [
        tenantA,
        extra.channels ?? ["facebook", "instagram"],
        status,
        assets,
        extra.planned ?? null,
        assets[0],
      ],
    )
  ).rows[0].id;
}

beforeAll(async () => {
  db = await createTestDb();
  owner = { id: await createUser(db, "owner@a.test"), email: "owner@a.test" };
  member = { id: await createUser(db, "member@a.test"), email: "member@a.test" };
  other = { id: await createUser(db, "other@b.test"), email: "other@b.test" };
  tenantA = (
    await as<{ id: string }>(owner, "select id from public.create_tenant('Studio A', 'UTC', 'USD')")
  )[0].id;
  tenantB = (
    await as<{ id: string }>(other, "select id from public.create_tenant('Studio B', 'UTC', 'USD')")
  )[0].id;
  await db.query(
    "insert into public.memberships (tenant_id, user_id, role) values ($1, $2, 'member')",
    [tenantA, member.id],
  );
  brandA = (
    await db.query<{ id: string }>(
      "select id from public.brands where tenant_id = $1 and is_default",
      [tenantA],
    )
  ).rows[0].id;
  photos = [];
  for (const name of ["one", "two", "three"]) {
    photos.push(
      (
        await service<{ id: string }>(
          "select public.register_social_asset($1, $2, 'image/jpeg', 1000, null) as id",
          [tenantA, `${tenantA}/${name}.jpg`],
        )
      )[0].id,
    );
  }
  video = (
    await service<{ id: string }>(
      "select public.register_social_asset($1, $2, 'video/mp4', 1000, null) as id",
      [tenantA, `${tenantA}/clip.mp4`],
    )
  )[0].id;
  await db.query(
    `insert into public.social_accounts (tenant_id, brand_id, network, platform_id, page_id, active)
     values ($1, $2, 'facebook', 'page-1', 'page-1', true),
            ($1, $2, 'instagram', 'ig-1', 'page-1', true)`,
    [tenantA, brandA],
  );
});

describe("a Story beside a post", () => {
  it("a member adds one from the post's photo, a few hours after it, once", async () => {
    const at = new Date(Date.now() + 5 * 86_400_000).toISOString();
    const post = await feedPost({ planned: at });
    const [{ id }] = await as<{ id: string }>(
      member,
      "select public.file_social_story_draft($1, $2, $3) as id",
      [tenantA, post, JSON.stringify({ asset_id: photos[0] })],
    );
    expect(id).toBeTruthy();
    const [story] = (
      await db.query<{
        channels: string[];
        asset_ids: string[];
        story_of: string;
        status: string;
        planned_for: string;
        account_ids: string[];
        ai_draft: string | null;
      }>(
        "select channels, asset_ids, story_of, status, planned_for, account_ids, ai_draft from public.social_posts where id = $1",
        [id],
      )
    ).rows;
    expect(story.channels).toEqual(["instagram_story"]);
    expect(story.asset_ids).toEqual([photos[0]]);
    expect(story.story_of).toBe(post);
    expect(story.status).toBe("draft");
    expect(story.ai_draft).toBeNull();
    expect(story.account_ids).toHaveLength(1);
    expect(new Date(story.planned_for).getTime() - new Date(at).getTime()).toBe(3 * 3_600_000);

    // Asking again hands back the same one.
    const [again] = await as<{ id: string }>(
      member,
      "select public.file_social_story_draft($1, $2, $3) as id",
      [tenantA, post, JSON.stringify({ asset_id: photos[1] })],
    );
    expect(again.id).toBe(id);
  });

  it("a Story can be the cover laid out as 9:16 slide, picturing the post's photo", async () => {
    const post = await feedPost();
    const [{ id }] = await as<{ id: string }>(
      owner,
      "select public.file_social_story_draft($1, $2, $3) as id",
      [
        tenantA,
        post,
        JSON.stringify({ slides: STORY(`${tenantA}/one.jpg`), pictured_ids: [photos[0]] }),
      ],
    );
    const [story] = (
      await db.query<{ slides: { format: string }; asset_ids: string[]; planned_for: string }>(
        "select slides, asset_ids, planned_for from public.social_posts where id = $1",
        [id],
      )
    ).rows;
    expect(story.slides.format).toBe("9:16");
    expect(story.asset_ids).toEqual([]);
    expect(story.planned_for).toBeNull();
  });

  it("refuses slides that aren't one 9:16 slide, and photos that aren't the post's", async () => {
    const post = await feedPost();
    for (const draft of [
      { slides: STORY(null, "4:5") },
      { slides: STORY(null, "9:16", 2) },
      { asset_id: photos[2] },
      { slides: STORY(null), pictured_ids: [photos[2]] },
      {},
    ]) {
      await expect(
        as(owner, "select public.file_social_story_draft($1, $2, $3)", [
          tenantA,
          post,
          JSON.stringify(draft),
        ]),
      ).rejects.toThrow();
    }
  });

  it("a post's video becomes its Story", async () => {
    const post = await feedPost({ assets: [video] });
    const [{ id }] = await as<{ id: string }>(
      owner,
      "select public.file_social_story_draft($1, $2, $3) as id",
      [tenantA, post, JSON.stringify({ asset_id: video })],
    );
    const { rows } = await db.query<{ asset_id: string }>(
      "select asset_id from public.social_posts where id = $1",
      [id],
    );
    expect(rows[0].asset_id).toBe(video);
  });

  it("no Story for a Story, and none without an Instagram account", async () => {
    const story = (
      await db.query<{ id: string }>(
        `insert into public.social_posts (tenant_id, caption, channels, status, asset_id, asset_ids)
         values ($1, '', array['instagram_story'], 'draft', $2, array[$2]::uuid[]) returning id`,
        [tenantA, photos[0]],
      )
    ).rows[0].id;
    await expect(
      as(owner, "select public.file_social_story_draft($1, $2, $3)", [
        tenantA,
        story,
        JSON.stringify({ asset_id: photos[0] }),
      ]),
    ).rejects.toThrow(/not_a_feed_post/);

    const post = await feedPost();
    await db.query("update public.social_accounts set active = false where network = 'instagram'");
    const [{ id }] = await as<{ id: string | null }>(
      owner,
      "select public.file_social_story_draft($1, $2, $3) as id",
      [tenantA, post, JSON.stringify({ asset_id: photos[0] })],
    );
    expect(id).toBeNull();
    await db.query("update public.social_accounts set active = true where network = 'instagram'");
  });

  it("another workspace can't add one, and only the service role files the run's", async () => {
    const post = await feedPost();
    await expect(
      as(other, "select public.file_social_story_draft($1, $2, $3)", [
        tenantA,
        post,
        JSON.stringify({ asset_id: photos[0] }),
      ]),
    ).rejects.toThrow();
    await expect(
      as(other, "select public.file_social_story_draft($1, $2, $3)", [
        tenantB,
        post,
        JSON.stringify({ asset_id: photos[0] }),
      ]),
    ).rejects.toThrow();
    await expect(
      as(owner, "select public.file_social_month_story($1, $2, $3)", [
        crypto.randomUUID(),
        post,
        "{}",
      ]),
    ).rejects.toThrow();
  });

  it("the monthly run files a Story only beside its own drafts", async () => {
    const run = (
      await db.query<{ id: string }>(
        `insert into public.social_month_runs (tenant_id, brand_id, window_start, window_end, status)
         values ($1, $2, current_date, current_date + 30, 'running') returning id`,
        [tenantA, brandA],
      )
    ).rows[0].id;
    const outside = await feedPost();
    await expect(
      service("select public.file_social_month_story($1, $2, $3)", [
        run,
        outside,
        JSON.stringify({ asset_id: photos[0] }),
      ]),
    ).rejects.toThrow(/not found/);
    const mine = await feedPost();
    await db.query("update public.social_posts set month_run_id = $1 where id = $2", [run, mine]);
    const [{ id }] = await service<{ id: string }>(
      "select public.file_social_month_story($1, $2, $3) as id",
      [run, mine, JSON.stringify({ asset_id: photos[0] })],
    );
    const { rows } = await db.query<{ month_run_id: string; story_of: string }>(
      "select month_run_id, story_of from public.social_posts where id = $1",
      [id],
    );
    expect(rows[0]).toEqual({ month_run_id: run, story_of: mine });
  });
});

describe("posting a post again", () => {
  it("a published post comes back as a draft with its pictures and fresh words, once", async () => {
    const post = await feedPost({ status: "published" });
    const [{ id }] = await as<{ id: string }>(
      member,
      "select public.file_social_again_draft($1, $2, $3) as id",
      [tenantA, post, JSON.stringify({ caption: "The moss runner, one more time" })],
    );
    const [again] = (
      await db.query<{
        caption: string;
        ai_draft: string;
        asset_ids: string[];
        again_of: string;
        status: string;
        channels: string[];
      }>(
        "select caption, ai_draft, asset_ids, again_of, status, channels from public.social_posts where id = $1",
        [id],
      )
    ).rows;
    expect(again).toMatchObject({
      caption: "The moss runner, one more time",
      ai_draft: "The moss runner, one more time",
      asset_ids: [photos[0], photos[1]],
      again_of: post,
      status: "draft",
      channels: ["facebook", "instagram"],
    });
    const [second] = await as<{ id: string }>(
      member,
      "select public.file_social_again_draft($1, $2, $3) as id",
      [tenantA, post, JSON.stringify({ caption: "Different words" })],
    );
    expect(second.id).toBe(id);
  });

  it("only a post that went out, with words, in the caller's own workspace", async () => {
    const draft = await feedPost();
    await expect(
      as(owner, "select public.file_social_again_draft($1, $2, $3)", [
        tenantA,
        draft,
        JSON.stringify({ caption: "Again" }),
      ]),
    ).rejects.toThrow(/not_published/);
    const out = await feedPost({ status: "published" });
    await expect(
      as(owner, "select public.file_social_again_draft($1, $2, $3)", [
        tenantA,
        out,
        JSON.stringify({ caption: "  " }),
      ]),
    ).rejects.toThrow(/bad_caption/);
    await expect(
      as(other, "select public.file_social_again_draft($1, $2, $3)", [
        tenantB,
        out,
        JSON.stringify({ caption: "Again" }),
      ]),
    ).rejects.toThrow();
  });
});
