import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { asUser, createTestDb, createUser } from "./harness";

/**
 * The studio's films: one draft from a film, with its cover, and what each person
 * keeps, theirs alone. Every name here is invented.
 */

type User = { id: string; email: string };

let db: PGlite;
let owner: User;
let member: User;
let other: User;
let tenantA: string;
let tenantB: string;

function as<T>(user: User, sql: string, params: unknown[] = []): Promise<T[]> {
  return asUser(db, user, async (tx) => (await tx.query<T>(sql, params)).rows);
}
const asset = async (tenant: string, mime = "video/mp4") =>
  (
    await db.query<{ id: string }>(
      `insert into public.social_assets (tenant_id, storage_path, mime_type, bytes)
       values ($1::uuid, $1 || '/' || gen_random_uuid() || '.mp4', $2, 1000) returning id`,
      [tenant, mime],
    )
  ).rows[0].id;
const draft = async (user: User, tenant: string, id: string, cover: number | null = 1500) =>
  (
    await as<{ id: string }>(
      user,
      "select public.file_social_studio_draft($1, $2, '  Moss, moving  ', $3) as id",
      [tenant, id, cover],
    )
  )[0].id;
const keep = (user: User, tenant: string, list: string, doc: string, body: object | null) =>
  as(user, "select public.keep_social_studio_doc($1, $2, $3, $4)", [
    tenant,
    list,
    doc,
    body && JSON.stringify(body),
  ]);
const mine = (user: User) =>
  as<{ list: string; doc: string; body: { at: number } }>(
    user,
    "select list, doc, body from public.social_studio_kept order by list, doc",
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

describe("a film to a draft", () => {
  it("makes one draft with no day on it, and keeps the cover", async () => {
    const film = await asset(tenantA);
    const id = await draft(member, tenantA, film);
    const { rows } = await db.query(
      `select p.status, p.caption, p.scheduled_for, p.planned_for, p.asset_ids, a.cover_ms, b.is_default
       from public.social_posts p join public.social_assets a on a.id = p.asset_id
       join public.brands b on b.id = p.brand_id where p.id = $1`,
      [id],
    );
    expect(rows[0]).toEqual({
      status: "draft",
      caption: "Moss, moving",
      scheduled_for: null,
      planned_for: null,
      asset_ids: [film],
      cover_ms: 1500,
      is_default: true,
    });
    expect(await draft(member, tenantA, film, 9)).toBe(id);
  });

  it("takes videos of the workspace's own, and nothing else", async () => {
    await expect(draft(owner, tenantA, await asset(tenantA, "image/jpeg"))).rejects.toThrow();
    await expect(draft(owner, tenantA, await asset(tenantB))).rejects.toThrow();
    await expect(draft(other, tenantA, await asset(tenantA))).rejects.toThrow();
    await expect(draft(owner, tenantA, await asset(tenantA), -1)).rejects.toThrow();
  });
});

describe("what a person keeps in the studio", () => {
  it("is theirs alone, in that workspace", async () => {
    await keep(owner, tenantA, "scenes", "m1", { at: 1 });
    await keep(owner, tenantA, "scenes", "m1", { at: 2 });
    await keep(member, tenantA, "films", "f1", { at: 3 });
    await keep(other, tenantB, "scenes", "m1", { at: 4 });
    expect(await mine(owner)).toEqual([{ list: "scenes", doc: "m1", body: { at: 2 } }]);
    expect(await mine(member)).toEqual([{ list: "films", doc: "f1", body: { at: 3 } }]);
    expect(await mine(other)).toEqual([{ list: "scenes", doc: "m1", body: { at: 4 } }]);
    await expect(keep(other, tenantA, "scenes", "m1", { at: 9 })).rejects.toThrow();
    await keep(member, tenantA, "films", "f1", null);
    expect(await mine(member)).toEqual([]);
  });

  it("can't be written directly, under another list, or by a member without Social", async () => {
    await expect(
      as(owner, "delete from public.social_studio_kept where tenant_id = $1", [tenantA]),
    ).rejects.toThrow();
    await expect(keep(owner, tenantA, "secrets", "x", {})).rejects.toThrow();
    await expect(keep(owner, tenantA, "scenes", "../x", {})).rejects.toThrow();
    await keep(member, tenantA, "scenes", "m2", { at: 5 });
    await as(owner, "select public.set_tools_per_person($1, true, '{}'::text[])", [tenantA]);
    await as(owner, "select public.set_member_tools($1, $2, '{}'::text[])", [tenantA, member.id]);
    expect(await mine(member)).toEqual([]);
    await expect(keep(member, tenantA, "scenes", "m3", {})).rejects.toThrow();
    await expect(draft(member, tenantA, await asset(tenantA))).rejects.toThrow();
  });
});
