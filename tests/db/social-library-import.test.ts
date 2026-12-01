import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { asAnon, asService, asUser, createTestDb, createUser } from "./harness";

type User = { id: string; email: string };
type Counts = {
  filed: number;
  missing: number;
  folders_made: number;
  projects_made: number;
  taken_from_photo: number;
  taken_from_list: number;
  results: { source_id: string; taken: string }[];
  repeated: boolean;
};

let db: PGlite;
let alice: User;
let ada: User;
let mel: User;
let bob: User;
let tenantA: string;
let tenantB: string;

const as = <T>(user: User, sql: string, params: unknown[] = []) =>
  asUser(db, user, async (tx) => (await tx.query<T>(sql, params)).rows);
const service = <T>(sql: string, params: unknown[] = []) =>
  asService(db, async (tx) => (await tx.query<T>(sql, params)).rows);

let keys = 0;
const key = () => `00000000-0000-4000-8000-${String(++keys).padStart(12, "0")}`;
let paths = 0;

async function tenantFor(owner: User, name: string): Promise<string> {
  const rows = await as<{ id: string }>(
    owner,
    "select id from public.create_tenant($1, 'America/New_York', 'USD')",
    [name],
  );
  return rows[0].id;
}

/** What the server does once a file has arrived and passed its checks. */
async function register(
  tenant: string,
  sourceId: string,
  opts: { path?: string; mime?: string } = {},
): Promise<string | null> {
  const path =
    opts.path ?? `${tenant}/00000000-0000-4000-8000-${String(++paths).padStart(12, "0")}.jpg`;
  const [{ id }] = await service<{ id: string | null }>(
    "select public.register_imported_social_asset($1, $2, $3, 100, null, 'A file', $4) as id",
    [tenant, path, opts.mime ?? "image/jpeg", sourceId],
  );
  return id;
}

async function file(
  who: User,
  tenant: string,
  files: Record<string, unknown>[],
  requestKey: string | null = key(),
): Promise<Counts> {
  const [{ r }] = await as<{ r: Counts }>(
    who,
    "select public.file_social_library($1, $2, $3::jsonb) as r",
    [tenant, requestKey, JSON.stringify(files)],
  );
  return r;
}

const asset = async (tenant: string, sourceId: string) =>
  (
    await db.query<{
      id: string;
      tags: string[];
      folder_id: string | null;
      project_id: string | null;
      role: string | null;
      taken_at: string | null;
      import_pending: boolean;
      source_ref: string;
    }>(
      "select id, tags, folder_id, project_id, role, taken_at, import_pending, source_ref from public.social_assets where tenant_id = $1 and source_ref = $2",
      [tenant, `library:${sourceId}`],
    )
  ).rows[0];

beforeAll(async () => {
  db = await createTestDb();
  alice = { id: await createUser(db, "alice@a.test"), email: "alice@a.test" };
  ada = { id: await createUser(db, "ada@a.test"), email: "ada@a.test" };
  mel = { id: await createUser(db, "mel@a.test"), email: "mel@a.test" };
  bob = { id: await createUser(db, "bob@b.test"), email: "bob@b.test" };
  tenantA = await tenantFor(alice, "Alice Rugs");
  tenantB = await tenantFor(bob, "Bob Pottery");
  for (const [user, role] of [
    [ada, "admin"],
    [mel, "member"],
  ] as const) {
    await db.query(
      "insert into public.memberships (tenant_id, user_id, role) values ($1, $2, $3::public.membership_role)",
      [tenantA, user.id, role],
    );
  }
});

describe("registering a file brought across", () => {
  it("keeps it under its old id, waiting to be filed", async () => {
    const id = await register(tenantA, "old-1");
    expect(id).toBeTruthy();
    const row = await asset(tenantA, "old-1");
    expect(row).toMatchObject({ id, import_pending: true, source_ref: "library:old-1" });
  });

  it("never brings the same old id in twice in one workspace", async () => {
    expect(await register(tenantA, "old-1")).toBeNull();
    const { rows } = await db.query<{ n: number }>(
      "select count(*)::int as n from public.social_assets where tenant_id = $1 and source_ref = 'library:old-1'",
      [tenantA],
    );
    expect(rows[0].n).toBe(1);
  });

  it("answers a repeated press for the same stored file with the same id", async () => {
    const path = `${tenantA}/00000000-0000-4000-8000-00000000aaaa.jpg`;
    const first = await register(tenantA, "old-repeat", { path });
    expect(await register(tenantA, "old-repeat", { path })).toBe(first);
  });

  it("lets another workspace hold the same old id", async () => {
    expect(await register(tenantB, "old-1")).toBeTruthy();
  });

  it("can't collide with a shop product photo's reference", async () => {
    await service(
      "select public.register_product_photo($1, $2, 'image/jpeg', 100, null, 'Rug', '{}', 'shopify:product:1')",
      [tenantA, `${tenantA}/00000000-0000-4000-8000-00000000bbbb.jpg`],
    );
    // An old id that looks like a product reference is kept under the library's own prefix.
    expect(await register(tenantA, "shopify:product:1")).toBeTruthy();
    const { rows } = await db.query<{ source_ref: string }>(
      "select source_ref from public.social_assets where tenant_id = $1 and source_ref like '%shopify:product:1' order by source_ref",
      [tenantA],
    );
    expect(rows.map((r) => r.source_ref)).toEqual([
      "library:shopify:product:1",
      "shopify:product:1",
    ]);
  });

  it("is for the server only, and checks the path and the id", async () => {
    await expect(
      as(
        alice,
        "select public.register_imported_social_asset($1, $2, 'image/jpeg', 1, null, '', 'x')",
        [tenantA, `${tenantA}/x.jpg`],
      ),
    ).rejects.toThrow(/permission denied/i);
    await expect(register(tenantA, "x", { path: `${tenantB}/y.jpg` })).rejects.toThrow(/Bad path/);
    await expect(register(tenantA, "  ")).rejects.toThrow(/source is needed/);
    await expect(register(tenantA, "a".repeat(101))).rejects.toThrow(/source is needed/);
  });
});

describe("filing what arrived", () => {
  it("files tags, folder, project, role and the list's time, making folders and projects once", async () => {
    await register(tenantA, "f-1");
    await register(tenantA, "f-2");
    await register(tenantA, "f-3", { mime: "video/mp4" });
    const project = {
      source_id: "p-1",
      name: "Leopard rug",
      note: "Big",
      topic: "",
      archived: false,
    };
    const counts = await file(alice, tenantA, [
      {
        source_id: "f-1",
        tags: ["WIP", "blue rug"],
        folder: "Rugs",
        role: "finished",
        taken_at: "2025-05-01T10:00:00Z",
        project,
      },
      { source_id: "f-2", tags: [], folder: " rugs ", role: "process", project },
      // A video can only be a process shot.
      {
        source_id: "f-3",
        folder: "Clips",
        role: "finished",
        taken_at: "2025-05-02T10:00:00Z",
        project,
      },
      { source_id: "nowhere", folder: "Rugs" },
    ]);
    expect(counts).toMatchObject({
      filed: 3,
      missing: 1,
      folders_made: 2,
      projects_made: 1,
      taken_from_list: 2,
      taken_from_photo: 0,
      repeated: false,
    });
    expect(counts.results).toEqual([
      { source_id: "f-1", taken: "list" },
      { source_id: "f-2", taken: "none" },
      { source_id: "f-3", taken: "list" },
    ]);
    const one = await asset(tenantA, "f-1");
    const two = await asset(tenantA, "f-2");
    const three = await asset(tenantA, "f-3");
    expect(one).toMatchObject({
      tags: ["blue rug", "wip"],
      role: "finished",
      import_pending: false,
    });
    expect(new Date(one.taken_at!).toISOString()).toBe("2025-05-01T10:00:00.000Z");
    expect(two.folder_id).toBe(one.folder_id);
    expect(two.project_id).toBe(one.project_id);
    expect(three.role).toBeNull();
    expect(three.folder_id).not.toBe(one.folder_id);
    const { rows } = await db.query<{ name: string; note: string; source_ref: string }>(
      "select name, note, source_ref from public.social_projects where tenant_id = $1",
      [tenantA],
    );
    expect(rows).toEqual([{ name: "Leopard rug", note: "Big", source_ref: "library:p-1" }]);
  });

  it("keeps the photo's own taken time over the list's", async () => {
    await register(tenantA, "exif");
    const id = (await asset(tenantA, "exif")).id;
    await service("select public.set_social_asset_taken_at($1, $2, '2024-01-01T00:00:00Z')", [
      tenantA,
      id,
    ]);
    const counts = await file(alice, tenantA, [
      { source_id: "exif", taken_at: "2025-01-01T00:00:00Z" },
    ]);
    expect(counts.results).toEqual([{ source_id: "exif", taken: "photo" }]);
    expect(new Date((await asset(tenantA, "exif")).taken_at!).toISOString()).toBe(
      "2024-01-01T00:00:00.000Z",
    );
  });

  it("ignores a taken time that can't be true", async () => {
    await register(tenantA, "odd");
    const counts = await file(alice, tenantA, [
      { source_id: "odd", taken_at: "1970-01-01T00:00:00Z" },
    ]);
    expect(counts.results).toEqual([{ source_id: "odd", taken: "none" }]);
    await register(tenantA, "junk");
    const junk = await file(alice, tenantA, [{ source_id: "junk", taken_at: "not a time" }]);
    expect(junk.results).toEqual([{ source_id: "junk", taken: "none" }]);
  });

  it("finds a project by its old id after it was renamed, else by name", async () => {
    await db.query(
      "update public.social_projects set name = 'Renamed' where source_ref = 'library:p-1'",
    );
    await register(tenantA, "g-1");
    await register(tenantA, "g-2");
    const made = await as<{ id: string }>(
      alice,
      "select public.save_social_project($1, null, 'Owl', '', null) as id",
      [tenantA],
    );
    const counts = await file(alice, tenantA, [
      { source_id: "g-1", project: { source_id: "p-1", name: "Leopard rug" } },
      { source_id: "g-2", project: { source_id: "p-2", name: "owl" } },
    ]);
    expect(counts.projects_made).toBe(0);
    expect((await asset(tenantA, "g-2")).project_id).toBe(made[0].id);
    // The project made by hand now remembers the old id too.
    const { rows } = await db.query<{ source_ref: string }>(
      "select source_ref from public.social_projects where id = $1",
      [made[0].id],
    );
    expect(rows[0].source_ref).toBe("library:p-2");
  });

  it("never files a file twice, so a person's later changes stand", async () => {
    const before = await asset(tenantA, "f-1");
    const counts = await file(alice, tenantA, [
      { source_id: "f-1", folder: "Elsewhere", tags: ["new"] },
    ]);
    expect(counts).toMatchObject({ filed: 0, missing: 1, folders_made: 0 });
    expect(await asset(tenantA, "f-1")).toEqual(before);
  });

  it("does a repeated press nothing twice", async () => {
    await register(tenantA, "k-1");
    const requestKey = key();
    const first = await file(alice, tenantA, [{ source_id: "k-1", folder: "Keyed" }], requestKey);
    expect(first).toMatchObject({ filed: 1, folders_made: 1, repeated: false });
    // Even had it arrived again, the same key finds the first answer.
    await register(tenantA, "k-2");
    const again = await file(
      alice,
      tenantA,
      [{ source_id: "k-2", folder: "Keyed again" }],
      requestKey,
    );
    expect(again).toMatchObject({ filed: 1, folders_made: 1, repeated: true });
    expect((await asset(tenantA, "k-2")).import_pending).toBe(true);
    const { rows } = await db.query<{ n: number }>(
      "select count(*)::int as n from public.social_library_imports where tenant_id = $1 and request_key = $2",
      [tenantA, requestKey],
    );
    expect(rows[0].n).toBe(1);
    await expect(file(alice, tenantA, [], null)).rejects.toThrow(/request key/);
  });

  it("is for owners and admins of the workspace", async () => {
    await register(tenantA, "who");
    await expect(file(mel, tenantA, [{ source_id: "who" }])).rejects.toMatchObject({
      code: "42501",
    });
    await expect(file(bob, tenantA, [{ source_id: "who" }])).rejects.toMatchObject({
      code: "42501",
    });
    await expect(
      asAnon(db, (tx) =>
        tx.query("select public.file_social_library($1, $2, '[]'::jsonb)", [tenantA, key()]),
      ),
    ).rejects.toThrow(/permission denied/i);
    expect(await file(ada, tenantA, [{ source_id: "who" }])).toMatchObject({ filed: 1 });
  });

  it("only ever files the caller's own workspace's files", async () => {
    // tenantB holds "old-1" too; bob can't reach tenantA's, alice can't reach tenantB's.
    await expect(file(alice, tenantB, [{ source_id: "old-1" }])).rejects.toMatchObject({
      code: "42501",
    });
    const counts = await file(bob, tenantB, [{ source_id: "old-1", folder: "Pots" }]);
    expect(counts.filed).toBe(1);
    expect((await asset(tenantA, "old-1")).import_pending).toBe(true);
  });
});

describe("what's already here", () => {
  it("answers which old ids are here and which still wait, for owners and admins", async () => {
    const rows = await as<{ source_id: string; pending: boolean }>(
      alice,
      "select * from public.social_library_here($1, $2) order by source_id",
      [tenantA, ["old-1", "f-1", "never"]],
    );
    expect(rows).toEqual([
      { source_id: "f-1", pending: false },
      { source_id: "old-1", pending: true },
    ]);
    await expect(
      as(mel, "select * from public.social_library_here($1, $2)", [tenantA, ["old-1"]]),
    ).rejects.toMatchObject({ code: "42501" });
    await expect(
      as(bob, "select * from public.social_library_here($1, $2)", [tenantA, ["old-1"]]),
    ).rejects.toMatchObject({ code: "42501" });
  });
});

describe("the import log", () => {
  it("is read by the workspace's owners and admins only", async () => {
    const count = async (user: User, tenant: string) =>
      (
        await as<{ n: number }>(
          user,
          "select count(*)::int as n from public.social_library_imports where tenant_id = $1",
          [tenant],
        )
      )[0].n;
    expect(await count(alice, tenantA)).toBeGreaterThan(0);
    expect(await count(ada, tenantA)).toBe(await count(alice, tenantA));
    expect(await count(mel, tenantA)).toBe(0);
    expect(await count(bob, tenantA)).toBe(0);
    expect(await count(alice, tenantB)).toBe(0);
    expect(await count(bob, tenantB)).toBe(1);
  });

  it("can't be written to directly", async () => {
    await expect(
      as(
        alice,
        "insert into public.social_library_imports (tenant_id, request_key, counts) values ($1, $2, '{}')",
        [tenantA, key()],
      ),
    ).rejects.toThrow(/permission denied/i);
  });
});
