import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { asService, asUser, createTestDb, createUser } from "./harness";

/**
 * "Duplicate": a new draft from any post, as it is or at another size. The post it
 * came from is never changed, and nothing is scheduled. Every name here is invented.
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

type Copy = {
  id: string;
  caption: string;
  channels: string[];
  asset_ids: string[];
  slides: { format: string } | null;
  status: string;
  copy_of: string;
  planned_for: string | null;
  scheduled_for: string | null;
  account_ids: string[];
};
async function copy(
  user: User,
  tenant: string,
  post: string,
  place: string,
  designs: unknown[] = [],
  key: string = crypto.randomUUID(),
): Promise<Copy[]> {
  const [{ ids }] = await as<{ ids: string[] }>(
    user,
    "select public.file_social_post_copies($1, $2, $3, $4, $5) as ids",
    [tenant, post, key, place, JSON.stringify(designs)],
  );
  const { rows } = await db.query<Copy>("select * from public.social_posts where id = any ($1)", [
    ids,
  ]);
  return ids.map((id) => rows.find((row) => row.id === id)!);
}
const row = async (id: string) =>
  (await db.query<Record<string, unknown>>("select * from public.social_posts where id = $1", [id]))
    .rows[0];

describe("duplicating a post", () => {
  it("a member copies one that went out, as it is, and the first is untouched", async () => {
    const post = await feedPost({ status: "published" });
    const before = await row(post);
    const [made] = await copy(member, tenantA, post, "same");
    expect(made).toMatchObject({
      caption: "Moss runner, start to finish",
      channels: ["facebook", "instagram"],
      asset_ids: [photos[0], photos[1]],
      status: "draft",
      copy_of: post,
      planned_for: null,
      scheduled_for: null,
    });
    expect(made.account_ids).toHaveLength(2);
    expect(await row(post)).toEqual(before);
  });

  it("leaves the pictures its slides were made into behind; they are made again", async () => {
    const post = await feedPost();
    await db.query(
      "update public.social_posts set slides = $2, slide_asset_ids = array[$3]::uuid[] where id = $1",
      [post, JSON.stringify(STORY(null, "4:5")), photos[0]],
    );
    const [made] = await copy(owner, tenantA, post, "same");
    expect(made.slides?.format).toBe("4:5");
    expect(made.asset_ids).toEqual([photos[1]]);
  });

  it("a Story for each picture, in order, once per press", async () => {
    const post = await feedPost({ status: "published" });
    const key = crypto.randomUUID();
    const designs = [STORY(`${tenantA}/one.jpg`), STORY(`${tenantA}/two.jpg`)];
    const made = await copy(owner, tenantA, post, "story", designs, key);
    expect(made).toHaveLength(2);
    expect(JSON.stringify(made[1].slides)).toContain("two.jpg");
    for (const each of made) {
      expect(each).toMatchObject({ channels: ["instagram_story"], caption: "", status: "draft" });
      expect(each.account_ids).toHaveLength(1);
    }
    const again = await copy(owner, tenantA, post, "story", designs, key);
    expect(again.map((each) => each.id)).toEqual(made.map((each) => each.id));
    expect((await copy(owner, tenantA, post, "story", designs))[0].id).not.toBe(made[0].id);
  });

  it("another feed shape; a Story copied back to the feed gets the brand's places", async () => {
    const story = await feedPost({ channels: ["instagram_story"] });
    const [made] = await copy(owner, tenantA, story, "feed", [STORY(null, "1:1", 3)]);
    expect(made).toMatchObject({ channels: ["facebook", "instagram"], asset_ids: [] });
    expect(made.slides?.format).toBe("1:1");
  });

  it("a video goes to a Story as it is", async () => {
    const post = await feedPost({ status: "published", assets: [video] });
    const [made] = await copy(owner, tenantA, post, "story");
    expect(made.asset_ids).toEqual([video]);
  });

  it("refuses designs that don't match the place", async () => {
    const post = await feedPost();
    for (const [place, designs] of [
      ["story", []],
      ["story", [STORY(null, "4:5")]],
      ["story", [STORY(null, "9:16", 2)]],
      ["feed", [STORY(null, "9:16")]],
      ["feed", []],
      ["same", [STORY(null, "4:5")]],
      ["elsewhere", []],
    ] as const) {
      await expect(copy(owner, tenantA, post, place, [...designs])).rejects.toThrow();
    }
  });

  it("another workspace can't copy it, by either workspace's name", async () => {
    const post = await feedPost();
    await expect(copy(other, tenantA, post, "same")).rejects.toThrow();
    await expect(copy(other, tenantB, post, "same")).rejects.toThrow();
  });
});
