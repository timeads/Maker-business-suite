import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { asUser, createTestDb, createUser } from "./harness";

/**
 * A person's own designs in the studio: theirs alone, in a bucket no browser reaches, and
 * out of storage once they are gone. Every name here is invented.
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
const keep = (user: User, tenant: string, doc: string, body: object | null, list = "designs") =>
  as(user, "select public.keep_social_studio_doc($1, $2, $3, $4)", [
    tenant,
    list,
    doc,
    body && JSON.stringify(body),
  ]);
const mine = async (user: User) =>
  (
    await as<{ doc: string }>(
      user,
      "select doc from public.social_studio_kept where list = 'designs' order by doc",
    )
  ).map((row) => row.doc);
const queued = async () =>
  (
    await db.query<{ storage_path: string }>(
      "select storage_path from private.studio_design_removals order by storage_path",
    )
  ).rows.map((row) => row.storage_path);
const claim = async () =>
  (
    await db.query<{ path: string }>(
      "select claim_studio_design_removals as path from public.claim_studio_design_removals(50)",
    )
  ).rows
    .map((row) => row.path)
    .sort();
const star = { kind: "svg", name: "Star", folder: "f-cuts" };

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

describe("a person's designs", () => {
  it("are theirs alone, in that workspace", async () => {
    await keep(owner, tenantA, "d1", star);
    await keep(member, tenantA, "d2", star);
    await keep(other, tenantB, "d3", star);
    expect(await mine(owner)).toEqual(["d1"]);
    expect(await mine(member)).toEqual(["d2"]);
    expect(await mine(other)).toEqual(["d3"]);
    await expect(keep(other, tenantA, "d1", star)).rejects.toThrow();
    await expect(keep(owner, tenantA, "../d", star)).rejects.toThrow();
    await expect(keep(owner, tenantA, "d9", { name: "x".repeat(200_000) })).rejects.toThrow(
      /design_not_valid/,
    );
  });

  it("have files no browser can reach, whatever else storage allows", async () => {
    const { rows } = await db.query<{ public: boolean; file_size_limit: number }>(
      "select public, file_size_limit from storage.buckets where id = 'studio-designs'",
    );
    expect(rows[0].public).toBe(false);
    await db.query(
      "insert into storage.objects (bucket_id, name) values ('studio-designs', $1), ('social', 'x/y')",
      [`${tenantA}/${owner.id}/d1`],
    );
    await db.exec(
      'create policy "test: everything open" on storage.objects for all to authenticated, anon using (true) with check (true)',
    );
    const seen = await as<{ bucket_id: string }>(owner, "select bucket_id from storage.objects");
    expect(seen.map((row) => row.bucket_id)).toEqual(["social"]);
    await expect(
      as(owner, "insert into storage.objects (bucket_id, name) values ('studio-designs', 'mine')"),
    ).rejects.toThrow();
    await db.exec('drop policy "test: everything open" on storage.objects');
  });

  it("are never dropped to make room, and scenes still are", async () => {
    await db.query(
      `insert into public.social_studio_kept (tenant_id, user_id, list, doc, body)
       select $1, $2, 'designs', 'm' || n, '{"kind":"svg"}' from generate_series(1, 4999) n`,
      [tenantA, owner.id],
    );
    expect((await mine(owner)).length).toBe(5000);
    await expect(keep(owner, tenantA, "one-more", star)).rejects.toThrow(/designs_full/);
    await keep(owner, tenantA, "m5", { ...star, name: "Renamed" });
    expect((await mine(owner)).length).toBe(5000);
    await db.query(
      `insert into public.social_studio_kept (tenant_id, user_id, list, doc, body, updated_at)
       select $1, $2, 'scenes', 's' || n, '{}', now() - interval '1 day' from generate_series(1, 200) n`,
      [tenantA, owner.id],
    );
    await keep(owner, tenantA, "newest", {}, "scenes");
    const { rows } = await db.query<{ n: number }>(
      "select count(*)::int as n from public.social_studio_kept where list = 'scenes'",
    );
    expect(rows[0].n).toBe(200);
  });

  it("leave storage ten minutes after they are gone, unless they came back", async () => {
    await db.query("delete from private.studio_design_removals");
    await keep(member, tenantA, "gone", star);
    await keep(member, tenantA, "back", star);
    await keep(member, tenantA, "f-cuts", { kind: "folder", name: "Cuts" });
    for (const doc of ["gone", "back", "f-cuts"]) await keep(member, tenantA, doc, null);
    const at = `${tenantA}/${member.id}`;
    expect(await queued()).toEqual([`${at}/back`, `${at}/back.t`, `${at}/gone`, `${at}/gone.t`]);
    expect(await claim()).toEqual([]);
    await keep(member, tenantA, "back", star);
    await db.query(
      "update private.studio_design_removals set queued_at = now() - interval '11 minutes'",
    );
    expect(await claim()).toEqual([`${at}/gone`, `${at}/gone.t`]);
    expect(await claim()).toEqual([]);
    await db.query("select public.finish_studio_design_removals($1)", [
      [`${at}/gone`, `${at}/gone.t`],
    ]);
    expect(await queued()).toEqual([]);
    await expect(
      as(owner, "select * from public.claim_studio_design_removals(5)"),
    ).rejects.toThrow();
  });

  it("go with the workspace, and a member without Social has none", async () => {
    await as(owner, "select public.set_tools_per_person($1, true, '{}'::text[])", [tenantA]);
    await as(owner, "select public.set_member_tools($1, $2, '{}'::text[])", [tenantA, member.id]);
    expect(await mine(member)).toEqual([]);
    await expect(keep(member, tenantA, "d8", star)).rejects.toThrow();
    await db.query("delete from public.tenants where id = $1", [tenantB]);
    expect(await queued()).toEqual([`${tenantB}/${other.id}/d3`, `${tenantB}/${other.id}/d3.t`]);
  });
});
