import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { asService, asUser, createTestDb, createUser } from "./harness";

/**
 * Apps for some of a workspace's brands only (`brands` in `social` /
 * `video_sources`): held for a video asked for, the autopilot and a studio
 * film's draft. None named is every brand. Every name here is invented.
 */

type User = { id: string; email: string };
let db: PGlite;
let owner: User;
let other: User;
let tenant: string;
let tenantB: string;
let main: string;
let second: string;

const as = <T = Record<string, unknown>>(user: User, sql: string, params: unknown[] = []) =>
  asUser(db, user, async (tx) => (await tx.query<T>(sql, params)).rows);
const save = (user: User, id: string, key: string, body: object) =>
  as(user, "select public.save_config($1, 'social', $2, $3)", [id, key, body]);
const only = (brands?: string[]) =>
  save(owner, tenant, "video_sources", {
    version: 1,
    sources: ["wave-machine"],
    ...(brands ? { brands } : {}),
  });
const ask = async (brand: string | null) => {
  const [{ id }] = await asService(
    db,
    async (tx) =>
      (
        await tx.query<{ id: string }>(
          "select public.request_video_render($1, $2, $3, 'wave-machine', 'night', 'drop', 15, 7, 50) as id",
          [tenant, owner.id, brand],
        )
      ).rows,
  );
  const { rows } = await db.query<{ brand_id: string }>(
    "delete from public.reel_renders where id = $1 returning brand_id",
    [id],
  );
  return rows[0].brand_id;
};
const film = async () => {
  const { rows } = await db.query<{ id: string }>(
    `insert into public.social_assets (tenant_id, storage_path, mime_type, bytes)
     values ($1::uuid, $1 || '/' || gen_random_uuid() || '.mp4', 'video/mp4', 1000) returning id`,
    [tenant],
  );
  const [{ id }] = await as<{ id: string }>(
    owner,
    "select public.file_social_studio_draft($1, $2, 'Moss', null) as id",
    [tenant, rows[0].id],
  );
  const post = await db.query<{ brand_id: string }>(
    "select brand_id from public.social_posts where id = $1",
    [id],
  );
  return post.rows[0].brand_id;
};
const going = async () =>
  (
    await db.query<{ brand_id: string }>(
      "select brand_id from private.social_autopilot_rows() where tenant_id = $1",
      [tenant],
    )
  ).rows
    .map((r) => r.brand_id)
    .sort();

beforeAll(async () => {
  db = await createTestDb();
  owner = { id: await createUser(db, "owner@a.test"), email: "owner@a.test" };
  other = { id: await createUser(db, "other@b.test"), email: "other@b.test" };
  const make = async (user: User, name: string) =>
    (
      await as<{ id: string }>(user, `select id from public.create_tenant('${name}', 'UTC', 'USD')`)
    )[0].id;
  tenant = await make(owner, "Moss Rugs");
  tenantB = await make(other, "Fern Rugs");
  main = (
    await db.query<{ id: string }>(
      "select id from public.brands where tenant_id = $1 and is_default",
      [tenant],
    )
  ).rows[0].id;
  second = (
    await db.query<{ id: string }>(
      `insert into public.brands (tenant_id, name, slug, kit_key)
       select $1, 'Night Sounds', 'night-sounds', 'kit-' || x from (select gen_random_uuid() x) g
       returning id`,
      [tenant],
    )
  ).rows[0].id;
  await save(owner, tenant, "autopilot", {
    version: 1,
    brands: [main, second].map((brand_id) => ({
      brand_id,
      on: true,
      days: [1],
      time: "18:00",
      sources: ["wave-machine"],
      length: 15,
    })),
  });
});

describe("apps for some brands", () => {
  it("is every brand while none is named", async () => {
    for (const brands of [undefined, []]) {
      await only(brands);
      expect(await ask(null)).toBe(main);
      expect(await ask(second)).toBe(second);
      expect(await film()).toBe(main);
      expect(await going()).toEqual([main, second].sort());
    }
  });

  it("keeps videos, the autopilot and studio films to the brand named", async () => {
    await only([second]);
    expect(await ask(null)).toBe(second);
    await expect(ask(main)).rejects.toThrow(/brand_off/);
    expect(await film()).toBe(second);
    expect(await going()).toEqual([second]);
  });

  it("says nothing about another workspace, whose brands stay out of reach", async () => {
    const [{ on }] = (
      await db.query<{ on: boolean }>("select private.video_brand_on($1, $2) as on", [
        tenantB,
        crypto.randomUUID(),
      ])
    ).rows;
    expect(on).toBe(true);
    const { rows } = await db.query<{ id: string }>(
      "select id from public.brands where tenant_id = $1",
      [tenantB],
    );
    await expect(ask(rows[0].id)).rejects.toThrow(/Brand not found/);
  });
});
