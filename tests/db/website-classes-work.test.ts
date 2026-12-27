import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import {
  applyMigrationsAfter,
  asAnon,
  asService,
  asUser,
  createTestDb,
  createTestDbUntil,
  createUser,
} from "./harness";

/**
 * A Classes page and a Work portfolio (docs/website-classes-work.md, the
 * site's §4.7), held in the database:
 *  - `website_piece_categories`, the workspace's own, read only by people with
 *    the tool, written only through checked functions, every change moving the
 *    draft revision on; pieces' `category_ids`; class extras' `photos`;
 *  - what a save refuses, in plain words: categories, one classes section a
 *    page, where a work section may show the categories, a class's photos;
 *  - deleting a category taking it off pieces and work sections at once;
 *  - the two helpers, each all or nothing;
 *  - the snapshot (the new fields only in schema-2 answers; a schema-1 answer
 *    unchanged byte for byte), `_draft` and restore, which never delete.
 */

type User = { id: string; email: string };
type Section = Record<string, unknown> & { id: string; type: string };
type Page = Record<string, unknown> & { id: string; slug: string; sections: Section[] };
type Snap = Record<string, unknown> & {
  schema?: number;
  pages?: Page[];
  pieces: (Record<string, unknown> & { id: string })[];
  class_extras: (Record<string, unknown> & { service: string })[];
  piece_categories?: Record<string, unknown>[];
  menu?: { link: string | null }[];
};
type Category = {
  id: string;
  position: number;
  slug: string;
  name: string;
  description: string | null;
};
type SectionRow = {
  id: string;
  page_id: string;
  position: number;
  type: string;
  hidden: boolean;
  anchor: string | null;
  nav_label: string | null;
  fields: Record<string, unknown>;
};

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
const anon = (sql: string, params: unknown[] = []) =>
  asAnon(db, async (tx) => (await tx.query(sql, params)).rows);

async function newUser(email: string): Promise<User> {
  return { id: await createUser(db, email), email };
}
async function tenantFor(owner: User, name: string): Promise<string> {
  return (
    await as<{ id: string }>(owner, "select id from public.create_tenant($1, 'UTC', 'USD')", [name])
  )[0].id;
}
async function freshSite(name: string) {
  const owner = await newUser(`${name.toLowerCase()}@${name.toLowerCase()}.test`);
  const tenant = await tenantFor(owner, name);
  await saveText(owner, { display_name: name }, tenant);
  return { owner, tenant };
}

let photoSeq = 500;
async function photo(tenant: string): Promise<string> {
  photoSeq += 1;
  const path = `${tenant}/00000000-0000-4000-8000-${String(photoSeq).padStart(12, "0")}.jpg`;
  return (
    await service<{ id: string }>(
      "select public.website_register_photo($1, $2, 'image/jpeg', 1200, 800, 300000, 'upload', null) as id",
      [tenant, path],
    )
  )[0].id;
}
const photoPath = async (id: string) =>
  (await db.query<{ path: string }>("select path from public.website_photos where id = $1", [id]))
    .rows[0].path;
async function serviceIn(tenant: string, slug: string, active = true): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    `insert into public.services (tenant_id, kind, name, slug, duration_minutes, capacity, active)
     values ($1, 'workshop', $2, $2, 120, 6, $3) returning id`,
    [tenant, slug, active],
  );
  return rows[0].id;
}

const saveText = (user: User, text: object, tenant: string) =>
  as(user, "select public.website_save_text($1, $2::jsonb)", [tenant, JSON.stringify(text)]);
const savePiece = async (user: User, id: string | null, piece: object, tenant: string) =>
  (
    await as<{ id: string }>(user, "select public.website_save_piece($1, $2, $3::jsonb) as id", [
      tenant,
      id,
      JSON.stringify(piece),
    ])
  )[0].id;
const deletePiece = (user: User, id: string, tenant: string) =>
  as(user, "select public.website_delete_piece($1, $2)", [tenant, id]);
const ensure = async (user: User, tenant: string) =>
  (await as<{ id: string }>(user, "select public.website_ensure_pages($1) as id", [tenant]))[0].id;
const savePage = async (user: User, id: string | null, page: object, tenant: string) =>
  (
    await as<{ id: string }>(user, "select public.website_save_page($1, $2, $3::jsonb) as id", [
      tenant,
      id,
      JSON.stringify(page),
    ])
  )[0].id;
const saveSection = async (
  user: User,
  id: string | null,
  pageId: string | null,
  section: object,
  tenant: string,
) =>
  (
    await as<{ id: string }>(
      user,
      "select public.website_save_section($1, $2, $3, null, $4::jsonb) as id",
      [tenant, id, pageId, JSON.stringify(section)],
    )
  )[0].id;
const deleteSection = (user: User, id: string, tenant: string) =>
  as(user, "select public.website_delete_section($1, $2)", [tenant, id]);
const duplicateSection = async (user: User, id: string, tenant: string) =>
  (
    await as<{ id: string }>(user, "select public.website_duplicate_section($1, $2) as id", [
      tenant,
      id,
    ])
  )[0].id;
const saveCategory = async (user: User, id: string | null, category: object, tenant: string) =>
  (
    await as<{ id: string }>(user, "select public.website_save_category($1, $2, $3::jsonb) as id", [
      tenant,
      id,
      JSON.stringify(category),
    ])
  )[0].id;
const deleteCategory = (user: User, id: string, tenant: string) =>
  as(user, "select public.website_delete_category($1, $2)", [tenant, id]);
const orderCategories = (user: User, ids: string[], tenant: string) =>
  as(user, "select public.website_order_categories($1, $2::uuid[])", [tenant, ids]);
const setPieceCategories = (user: User, piece: string, ids: string[] | null, tenant: string) =>
  as(user, "select public.website_set_piece_categories($1, $2, $3::uuid[])", [tenant, piece, ids]);
const saveExtra = (user: User, serviceId: string, extra: object, tenant: string) =>
  as(user, "select public.website_save_class_extra($1, $2, $3::jsonb)", [
    tenant,
    serviceId,
    JSON.stringify(extra),
  ]);
const giveClasses = async (user: User, tenant: string) =>
  (await as<{ id: string }>(user, "select public.website_give_classes_page($1) as id", [tenant]))[0]
    .id;
const giveWork = async (user: User, tenant: string) =>
  (await as<{ id: string }>(user, "select public.website_give_work_page($1) as id", [tenant]))[0]
    .id;
const saveItem = async (user: User, id: string | null, item: object, tenant: string) =>
  (
    await as<{ id: string }>(
      user,
      "select public.website_save_menu_item($1, $2, $3::jsonb) as id",
      [tenant, id, JSON.stringify(item)],
    )
  )[0].id;
const startMenu = (user: User, tenant: string) =>
  as(user, "select public.website_start_menu($1)", [tenant]);
const publish = async (user: User, tenant: string) =>
  (
    await as<{ r: { version: number } }>(user, "select public.website_publish($1) as r", [tenant])
  )[0].r.version;
const restore = (user: User, version: number, tenant: string) =>
  as(user, "select public.website_restore($1, $2)", [tenant, version]);
const snapshot = async (tenant: string) =>
  (await db.query<{ s: Snap }>("select private.website_snapshot($1) as s", [tenant])).rows[0].s;
const draftCopy = async (tenant: string) =>
  (
    await db.query<{ d: { _draft?: Record<string, unknown> } }>(
      "select private.website_draft_copy($1) as d",
      [tenant],
    )
  ).rows[0].d;
const versionContent = async (tenant: string, version: number) =>
  (
    await db.query<{ c: Record<string, unknown> & { _draft?: Record<string, unknown> } }>(
      "select content as c from public.website_versions where tenant_id = $1 and version = $2",
      [tenant, version],
    )
  ).rows[0].c;
const published = async (tenant: string) =>
  (
    await db.query<{ p: { content: Record<string, unknown> } }>(
      "select public.website_published_content($1) as p",
      [tenant],
    )
  ).rows[0].p.content;
const revision = async (tenant: string) =>
  (
    await db.query<{ r: number }>(
      "select draft_revision as r from public.website_sites where tenant_id = $1",
      [tenant],
    )
  ).rows[0]?.r ?? 0;
const categoriesOf = async (tenant: string) =>
  (
    await db.query<Category>(
      `select id, position, slug, name, description from public.website_piece_categories
       where tenant_id = $1 order by position`,
      [tenant],
    )
  ).rows;
const pieceCategories = async (piece: string) =>
  (
    await db.query<{ c: string[] }>(
      "select category_ids as c from public.website_pieces where id = $1",
      [piece],
    )
  ).rows[0].c;
const pagesOf = async (tenant: string) =>
  (
    await db.query<{
      id: string;
      slug: string;
      title: string;
      position: number;
      in_nav: boolean;
      nav_label: string | null;
    }>(
      `select id, slug, title, position, in_nav, nav_label from public.website_pages
       where tenant_id = $1 order by position`,
      [tenant],
    )
  ).rows;
const sectionsOf = async (pageId: string) =>
  (
    await db.query<SectionRow>(
      `select id, page_id, position, type, hidden, anchor, nav_label, fields
       from public.website_sections where page_id = $1 order by position`,
      [pageId],
    )
  ).rows;
const sectionRow = async (id: string) =>
  (
    await db.query<SectionRow>(
      `select id, page_id, position, type, hidden, anchor, nav_label, fields
       from public.website_sections where id = $1`,
      [id],
    )
  ).rows[0];
const extraPhotos = async (serviceId: string) =>
  (
    await db.query<{ p: unknown[] }>(
      "select photos as p from public.website_class_extras where service_id = $1",
      [serviceId],
    )
  ).rows[0]?.p;
const menuLinks = async (tenant: string) =>
  (
    await db.query<{ label: string; link: string | null }>(
      `select label, link from public.website_menu_items where tenant_id = $1
       order by parent_id is not null, position`,
      [tenant],
    )
  ).rows;
const refusal = (message: string | RegExp) => ({
  code: "22023",
  message: typeof message === "string" ? message : expect.stringMatching(message),
});
const firstOfType = async (pageId: string, type: string) =>
  (await sectionsOf(pageId)).find((s) => s.type === type)!;

beforeAll(async () => {
  db = await createTestDb();
  alice = await newUser("alice@a.test");
  carol = await newUser("carol@a.test");
  bob = await newUser("bob@b.test");
  tenantA = await tenantFor(alice, "Alice Rugs");
  tenantB = await tenantFor(bob, "Bob Pottery");
  await db.query(
    "insert into public.memberships (tenant_id, user_id, role) values ($1, $2, 'member')",
    [tenantA, carol.id],
  );
});

describe("the categories table and the new columns", () => {
  it("has RLS, the tool's restrictive read policy, its write guard and the revision trigger", async () => {
    const { rows } = await db.query<{
      rls: boolean;
      held: boolean;
      guard: boolean;
      bump: boolean;
      member: boolean;
    }>(
      `select c.relrowsecurity as rls,
              exists (select 1 from pg_policies p where p.tablename = c.relname
                        and p.permissive = 'RESTRICTIVE' and p.cmd = 'SELECT'
                        and p.qual like '%website%') as held,
              exists (select 1 from pg_policies p where p.tablename = c.relname
                        and p.permissive = 'PERMISSIVE' and p.cmd = 'SELECT') as member,
              exists (select 1 from pg_trigger tg where tg.tgrelid = c.oid
                        and tg.tgname = 'tool_write_guard') as guard,
              exists (select 1 from pg_trigger tg where tg.tgrelid = c.oid
                        and tg.tgname = 'website_draft_revision') as bump
       from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relname = 'website_piece_categories'`,
    );
    expect(rows).toEqual([{ rls: true, held: true, member: true, guard: true, bump: true }]);
  });

  it("lets no client insert, update or delete, even with the tool", async () => {
    const id = await saveCategory(alice, null, { slug: "mine", name: "Mine" }, tenantA);
    const piece = await savePiece(alice, null, { title: "P" }, tenantA);
    const service = await serviceIn(tenantA, "client-writes");
    await saveExtra(alice, service, { summary: "S" }, tenantA);
    const attempts = [
      `insert into public.website_piece_categories (tenant_id, position, slug, name) values ('${tenantA}', 9, 'x', 'x')`,
      `update public.website_piece_categories set name = 'Hacked' where id = '${id}'`,
      `delete from public.website_piece_categories where id = '${id}'`,
      `update public.website_pieces set category_ids = '{${id}}' where id = '${piece}'`,
      `update public.website_class_extras set photos = '[]' where service_id = '${service}'`,
    ];
    for (const sql of attempts) {
      await expect(as(alice, sql), sql).rejects.toMatchObject({ code: "42501" });
    }
    await deleteCategory(alice, id, tenantA);
    await deletePiece(alice, piece, tenantA);
  });

  it("starts every piece with no category and every class with no more photos", async () => {
    const piece = await savePiece(alice, null, { title: "Fresh" }, tenantA);
    expect(await pieceCategories(piece)).toEqual([]);
    const service = await serviceIn(tenantA, "fresh-class");
    await saveExtra(alice, service, { summary: "S" }, tenantA);
    expect(await extraPhotos(service)).toEqual([]);
    await deletePiece(alice, piece, tenantA);
  });
});

describe("categories", () => {
  it("adds at the end, changes only the keys given, keeps names trimmed and a blank description as none", async () => {
    const { owner, tenant } = await freshSite("Cats");
    const a = await saveCategory(owner, null, { slug: "vases", name: "  Vases  " }, tenant);
    const b = await saveCategory(
      owner,
      null,
      { slug: "bowls", name: "Bowls", description: "  Thrown on the wheel.  " },
      tenant,
    );
    const c = await saveCategory(
      owner,
      null,
      { slug: "classes", name: "Classes", description: "   " },
      tenant,
    );
    expect(await categoriesOf(tenant)).toEqual([
      { id: a, position: 1, slug: "vases", name: "Vases", description: null },
      { id: b, position: 2, slug: "bowls", name: "Bowls", description: "Thrown on the wheel." },
      { id: c, position: 3, slug: "classes", name: "Classes", description: null },
    ]);
    await saveCategory(owner, a, { name: "Tall vases" }, tenant);
    await saveCategory(owner, b, { description: null }, tenant);
    await saveCategory(owner, c, { slug: "classes-2" }, tenant);
    expect(await categoriesOf(tenant)).toMatchObject([
      { id: a, slug: "vases", name: "Tall vases", description: null },
      { id: b, slug: "bowls", name: "Bowls", description: null },
      { id: c, slug: "classes-2", name: "Classes" },
    ]);
    // Its own address handed back is not "taken".
    await saveCategory(owner, a, { slug: "vases", name: "Vases" }, tenant);
  });

  it("refuses everything the rule and the save say, in plain words, changing nothing", async () => {
    const { owner, tenant } = await freshSite("CatRefuse");
    const a = await saveCategory(owner, null, { slug: "vases", name: "Vases" }, tenant);
    const cases: [string | null, object, ReturnType<typeof refusal> | object][] = [
      [null, { slug: "", name: "X" }, refusal("Give the category an address.")],
      [null, { slug: "Big Vases", name: "X" }, refusal(/only small letters, numbers and dashes/)],
      [null, { slug: "admin", name: "X" }, refusal(/kept for the site itself/)],
      [null, { slug: "x", name: "  " }, refusal("Give the category a name.")],
      [null, { slug: "x", name: "n".repeat(41) }, refusal(/up to 40 characters/)],
      [null, { slug: "x", name: "N", description: "d".repeat(501) }, refusal(/up to 500/)],
      [
        null,
        { slug: "vases", name: "Again" },
        refusal(/Another category already uses that address/),
      ],
      [null, { name: "No address" }, refusal(/needs an address/)],
      [null, { slug: "no-name" }, refusal("Give the category a name.")],
      [null, { slug: "x", name: "X", colour: "red" }, refusal(/We don't keep "colour"/)],
      [null, { slug: 5, name: "X" }, refusal(/should be words/)],
      [a, { name: "" }, refusal("Give the category a name.")],
      [a, { slug: "API" }, refusal(/only small letters/)],
      ["00000000-0000-4000-8000-000000000999", { name: "X" }, { code: "P0002" }],
    ];
    const before = await categoriesOf(tenant);
    for (const [id, category, expected] of cases) {
      await expect(
        saveCategory(owner, id, category, tenant),
        JSON.stringify(category),
      ).rejects.toMatchObject(expected);
    }
    expect(await categoriesOf(tenant)).toEqual(before);
  });

  it("refuses a 21st category", async () => {
    const { owner, tenant } = await freshSite("Twenty");
    for (let i = 1; i <= 20; i += 1) {
      await saveCategory(owner, null, { slug: `c${i}`, name: `C${i}` }, tenant);
    }
    await expect(
      saveCategory(owner, null, { slug: "c21", name: "C21" }, tenant),
    ).rejects.toMatchObject(refusal("You can have at most 20 categories"));
    expect(await categoriesOf(tenant)).toHaveLength(20);
  });

  it("orders exactly the workspace's categories", async () => {
    const { owner, tenant } = await freshSite("CatOrder");
    const a = await saveCategory(owner, null, { slug: "a", name: "A" }, tenant);
    const b = await saveCategory(owner, null, { slug: "b", name: "B" }, tenant);
    const c = await saveCategory(owner, null, { slug: "c", name: "C" }, tenant);
    await orderCategories(owner, [c, a, b], tenant);
    expect((await categoriesOf(tenant)).map((x) => [x.id, x.position])).toEqual([
      [c, 1],
      [a, 2],
      [b, 3],
    ]);
    for (const ids of [
      [c, a],
      [c, a, b, b],
      [c, a, null as never],
      [c, a, b, a],
    ]) {
      await expect(orderCategories(owner, ids, tenant)).rejects.toMatchObject(
        refusal(/list of categories has changed/),
      );
    }
  });

  it("sets a piece's categories: each the workspace's, each once, in the order given", async () => {
    const { owner, tenant } = await freshSite("PieceCats");
    const a = await saveCategory(owner, null, { slug: "a", name: "A" }, tenant);
    const b = await saveCategory(owner, null, { slug: "b", name: "B" }, tenant);
    const piece = await savePiece(owner, null, { title: "P" }, tenant);
    await setPieceCategories(owner, piece, [b, a], tenant);
    expect(await pieceCategories(piece)).toEqual([b, a]);
    await setPieceCategories(owner, piece, null, tenant);
    expect(await pieceCategories(piece)).toEqual([]);
    await setPieceCategories(owner, piece, [a], tenant);
    const theirs = await saveCategory(bob, null, { slug: "theirs", name: "Theirs" }, tenantB);
    await expect(setPieceCategories(owner, piece, [a, a], tenant)).rejects.toMatchObject(
      refusal("A piece can be in a category only once"),
    );
    await expect(setPieceCategories(owner, piece, [theirs], tenant)).rejects.toMatchObject({
      code: "P0002",
    });
    await expect(
      setPieceCategories(owner, piece, ["00000000-0000-4000-8000-000000000998"], tenant),
    ).rejects.toMatchObject({ code: "P0002" });
    await expect(
      setPieceCategories(owner, "00000000-0000-4000-8000-000000000997", [a], tenant),
    ).rejects.toMatchObject({ code: "P0002" });
    expect(await pieceCategories(piece)).toEqual([a]);
    await deleteCategory(bob, theirs, tenantB);
  });

  it("a duplicated piece keeps its categories, in their order, and the rest as before", async () => {
    const { owner, tenant } = await freshSite("DupCats");
    const a = await saveCategory(owner, null, { slug: "a", name: "A" }, tenant);
    const b = await saveCategory(owner, null, { slug: "b", name: "B" }, tenant);
    const piece = await savePiece(owner, null, { title: "Jar", materials: "Clay" }, tenant);
    const after = await savePiece(owner, null, { title: "After" }, tenant);
    await setPieceCategories(owner, piece, [b, a], tenant);
    const copy = (
      await as<{ id: string }>(owner, "select public.website_duplicate_piece($1, $2) as id", [
        tenant,
        piece,
      ])
    )[0].id;
    expect(await pieceCategories(copy)).toEqual([b, a]);
    expect(await pieceCategories(piece)).toEqual([b, a]);
    const rows = (
      await db.query<{ id: string; position: number; title: string; materials: string | null }>(
        `select id, position, title, materials from public.website_pieces
         where tenant_id = $1 order by position`,
        [tenant],
      )
    ).rows;
    expect(rows.map((r) => r.id)).toEqual([piece, copy, after]);
    expect(rows[1]).toMatchObject({ title: "Jar", materials: "Clay" });
    // A piece in no category copies as none.
    const plain = (
      await as<{ id: string }>(owner, "select public.website_duplicate_piece($1, $2) as id", [
        tenant,
        after,
      ])
    )[0].id;
    expect(await pieceCategories(plain)).toEqual([]);
  });

  it("deleting one takes it off every piece and every work section in the same transaction", async () => {
    const { owner, tenant } = await freshSite("CatDelete");
    const home = await ensure(owner, tenant);
    const a = await saveCategory(owner, null, { slug: "a", name: "A" }, tenant);
    const b = await saveCategory(owner, null, { slug: "b", name: "B" }, tenant);
    const c = await saveCategory(owner, null, { slug: "c", name: "C" }, tenant);
    const p1 = await savePiece(owner, null, { title: "P1" }, tenant);
    const p2 = await savePiece(owner, null, { title: "P2" }, tenant);
    await setPieceCategories(owner, p1, [a, b], tenant);
    await setPieceCategories(owner, p2, [b], tenant);
    const work = await firstOfType(home, "work");
    await saveSection(owner, work.id, null, { fields: { category_id: b, limit: 4 } }, tenant);
    const other = await saveSection(
      owner,
      null,
      home,
      { type: "work", anchor: "more", fields: { category_id: a } },
      tenant,
    );
    const r0 = await revision(tenant);
    await deleteCategory(owner, b, tenant);
    expect(await revision(tenant)).toBeGreaterThan(r0);
    expect(await pieceCategories(p1)).toEqual([a]);
    expect(await pieceCategories(p2)).toEqual([]);
    expect((await sectionRow(work.id)).fields).toEqual({ limit: 4 });
    expect((await sectionRow(other)).fields).toEqual({ category_id: a });
    expect((await categoriesOf(tenant)).map((x) => [x.id, x.position])).toEqual([
      [a, 1],
      [c, 2],
    ]);
    await expect(deleteCategory(owner, b, tenant)).rejects.toMatchObject({ code: "P0002" });
  });

  it("a work section names only the workspace's categories", async () => {
    const { owner, tenant } = await freshSite("SecCat");
    const home = await ensure(owner, tenant);
    const work = await firstOfType(home, "work");
    const mine = await saveCategory(owner, null, { slug: "mine", name: "Mine" }, tenant);
    const theirs = await saveCategory(bob, null, { slug: "theirs2", name: "Theirs" }, tenantB);
    await saveSection(
      owner,
      work.id,
      null,
      { fields: { category_id: mine.toUpperCase() } },
      tenant,
    );
    expect((await sectionRow(work.id)).fields).toEqual({ category_id: mine });
    await expect(
      saveSection(owner, work.id, null, { fields: { category_id: theirs } }, tenant),
    ).rejects.toMatchObject({ code: "P0002", message: expect.stringMatching(/category/) });
    await expect(
      saveSection(owner, work.id, null, { fields: { category_id: "vases" } }, tenant),
    ).rejects.toMatchObject({ code: "22023" });
    await deleteCategory(bob, theirs, tenantB);
  });
});

describe("classes sections: any number a page (§4.8)", () => {
  it("lets a page have several, each with its own anchor, copied and published", async () => {
    const { owner, tenant } = await freshSite("ManyPerPage");
    const home = await ensure(owner, tenant);
    const learn = await savePage(owner, null, { slug: "learn", title: "Learn" }, tenant);
    const second = await saveSection(owner, null, learn, { type: "classes" }, tenant);
    expect(await sectionRow(second)).toMatchObject({ type: "classes", hidden: false });
    // A second on home needs an anchor of its own: #classes is home's first one's.
    await expect(saveSection(owner, null, home, { type: "classes" }, tenant)).rejects.toMatchObject(
      refusal(/already uses #classes/),
    );
    const print = await saveSection(
      owner,
      null,
      home,
      { type: "classes", anchor: "printmaking", fields: { heading: "Printmaking" } },
      tenant,
    );
    expect(await sectionRow(print)).toMatchObject({ anchor: "printmaking", hidden: false });
    await expect(
      saveSection(owner, null, home, { type: "classes", anchor: "printmaking" }, tenant),
    ).rejects.toMatchObject(refusal(/already uses #printmaking/));
    // Copied: the copy gets the first free classes-<n>.
    const copy = await duplicateSection(owner, second, tenant);
    expect(await sectionRow(copy)).toMatchObject({ type: "classes", anchor: "classes-2" });
    // Hidden, then shown again beside the others: fine now.
    await saveSection(owner, copy, null, { hidden: true }, tenant);
    await saveSection(owner, copy, null, { hidden: false }, tenant);
    await publish(owner, tenant);
    const snap = await snapshot(tenant);
    expect(snap.pages!.map((p) => p.sections.filter((s) => s.type === "classes").length)).toEqual([
      2, 2,
    ]);
  });
});

describe("classes sections: which class types (§4.8)", () => {
  const addType = async (tenant: string, slug: string, kind = "workshop") =>
    (
      await db.query<{ id: string }>(
        `insert into public.services (tenant_id, kind, name, slug, duration_minutes)
         values ($1, $2, $3, $4, 60) returning id`,
        [tenant, kind, slug, slug],
      )
    ).rows[0].id;

  it("keeps the workspace's class types by id, and refuses others, repeats and more than 20", async () => {
    const { owner, tenant } = await freshSite("ClassTypes");
    const { tenant: tenantB } = await freshSite("ClassTypesB");
    const home = await ensure(owner, tenant);
    const classes = await firstOfType(home, "classes");
    const tufting = await addType(tenant, "tufting");
    const print = await addType(tenant, "printmaking");
    const appointment = await addType(tenant, "studio-time", "appointment");
    const theirs = await addType(tenantB, "theirs");
    await saveSection(
      owner,
      classes.id,
      null,
      { fields: { class_type_ids: [print, tufting.toUpperCase()] } },
      tenant,
    );
    expect((await sectionRow(classes.id)).fields.class_type_ids).toEqual([print, tufting]);
    // [] is kept: the section then shows its "nothing on" words.
    await saveSection(owner, classes.id, null, { fields: { class_type_ids: [] } }, tenant);
    expect((await sectionRow(classes.id)).fields.class_type_ids).toEqual([]);
    // null is every class: left out of what's kept.
    await saveSection(owner, classes.id, null, { fields: { class_type_ids: null } }, tenant);
    expect((await sectionRow(classes.id)).fields).not.toHaveProperty("class_type_ids");
    for (const bad of [[theirs], [appointment]]) {
      await expect(
        saveSection(owner, classes.id, null, { fields: { class_type_ids: bad } }, tenant),
      ).rejects.toMatchObject({ code: "P0002", message: expect.stringMatching(/class types/) });
    }
    for (const bad of [[print, print], ["printmaking"], print, [1]]) {
      await expect(
        saveSection(owner, classes.id, null, { fields: { class_type_ids: bad } }, tenant),
      ).rejects.toMatchObject({ code: "22023" });
    }
    const many: string[] = [];
    for (let i = 0; i < 21; i += 1) many.push(await addType(tenant, `type-${i}`));
    await saveSection(
      owner,
      classes.id,
      null,
      { fields: { class_type_ids: many.slice(0, 20) } },
      tenant,
    );
    await expect(
      saveSection(owner, classes.id, null, { fields: { class_type_ids: many } }, tenant),
    ).rejects.toMatchObject(refusal(/at most 20 class types/));
  });

  it("doesn't look again for a type already in the list once it's deleted", async () => {
    const { owner, tenant } = await freshSite("ClassTypesGone");
    const home = await ensure(owner, tenant);
    const classes = await firstOfType(home, "classes");
    const tufting = await addType(tenant, "tufting");
    const print = await addType(tenant, "printmaking");
    await saveSection(
      owner,
      classes.id,
      null,
      { fields: { class_type_ids: [tufting, print] } },
      tenant,
    );
    await db.query("delete from public.services where id = $1", [print]);
    // The heading changes; the list handed back as kept isn't checked again.
    await saveSection(
      owner,
      classes.id,
      null,
      { fields: { heading: "Tufting", class_type_ids: [tufting, print] } },
      tenant,
    );
    // Nor is a deleted type kept from the list when another is taken off.
    await saveSection(owner, classes.id, null, { fields: { class_type_ids: [print] } }, tenant);
    expect((await sectionRow(classes.id)).fields.class_type_ids).toEqual([print]);
  });

  it("answers with the types' slugs as they are now, published and draft", async () => {
    const { owner, tenant } = await freshSite("ClassTypeSlugs");
    const home = await ensure(owner, tenant);
    const classes = await firstOfType(home, "classes");
    const tufting = await addType(tenant, "tufting");
    const { tenant: tenantB } = await freshSite("ClassTypeSlugsB");
    await addType(tenantB, "theirs");
    await saveSection(owner, classes.id, null, { fields: { class_type_ids: [tufting] } }, tenant);
    await publish(owner, tenant);
    await db.query("update public.services set slug = 'punch-needle' where id = $1", [tufting]);
    const published = await asService(db, async (tx) => {
      const { rows } = await tx.query<{ c: { class_type_slugs: Record<string, string> } }>(
        "select public.website_published_content($1) as c",
        [tenant],
      );
      return rows[0].c;
    });
    // Only her own class types, under their slugs now.
    expect(published.class_type_slugs).toEqual({ [tufting]: "punch-needle" });
    const section = (
      published as unknown as {
        content: { pages: { sections: { type: string; class_type_ids: unknown }[] }[] };
      }
    ).content.pages[0].sections.find((s) => s.type === "classes")!;
    expect(section.class_type_ids).toEqual([tufting]);
    await db.query(
      "update public.website_sites set draft_token_hash = repeat('a', 64) where tenant_id = $1",
      [tenant],
    );
    const draft = await asService(db, async (tx) => {
      const { rows } = await tx.query<{ c: { class_type_slugs: Record<string, string> } }>(
        "select public.website_draft_content($1, repeat('a', 64)) as c",
        [tenant],
      );
      return rows[0].c;
    });
    expect(draft.class_type_slugs).toEqual({ [tufting]: "punch-needle" });
  });

  it("is no one's to read but the server's", async () => {
    const { owner, tenant } = await freshSite("ClassTypeGrants");
    await expect(
      as(owner, "select private.website_class_type_slugs($1)", [tenant]),
    ).rejects.toMatchObject({ code: "42501" });
    await expect(
      as(owner, "select public.website_published_content($1)", [tenant]),
    ).rejects.toMatchObject({ code: "42501" });
  });

  it("keeps the classes section's new fields and refuses bad ones", async () => {
    const { owner, tenant } = await freshSite("ClassFields");
    const home = await ensure(owner, tenant);
    const classes = await firstOfType(home, "classes");
    await saveSection(
      owner,
      classes.id,
      null,
      {
        fields: {
          heading: "Coming up",
          layout: "cards",
          limit: 3,
          button: { label: "See all classes", link: "/classes" },
        },
      },
      tenant,
    );
    expect((await sectionRow(classes.id)).fields).toEqual({
      heading: "Coming up",
      layout: "cards",
      limit: 3,
      button: { label: "See all classes", link: "/classes" },
    });
    for (const fields of [{ layout: "grid" }, { limit: 51 }, { limit: 0 }, { limit: "3" }]) {
      await expect(
        saveSection(owner, classes.id, null, { fields }, tenant),
        JSON.stringify(fields),
      ).rejects.toMatchObject({ code: "22023" });
    }
    await expect(
      saveSection(owner, classes.id, null, { fields: { limit: 99 } }, tenant),
    ).rejects.toMatchObject(
      refusal("How many the classes section shows should be a whole number from 1 to 50"),
    );
    // A half button is kept in the draft and stops a publish.
    await saveSection(
      owner,
      classes.id,
      null,
      { fields: { button: { label: "See all classes", link: "" } } },
      tenant,
    );
    await expect(publish(owner, tenant)).rejects.toMatchObject(
      refusal(
        "The classes section on your home page needs its button's words and link before you publish",
      ),
    );
  });
});

describe("a work section showing the categories", () => {
  it("is refused on home and on /classes, and twice on the site, hidden ones counted", async () => {
    const { owner, tenant } = await freshSite("Filter");
    const home = await ensure(owner, tenant);
    const work = await firstOfType(home, "work");
    await expect(
      saveSection(owner, work.id, null, { fields: { show_filter: true } }, tenant),
    ).rejects.toMatchObject(refusal(/only on a page of its own, not on your home page/));
    await expect(
      saveSection(
        owner,
        null,
        home,
        { type: "work", anchor: "w2", fields: { show_filter: true } },
        tenant,
      ),
    ).rejects.toMatchObject(refusal(/not on your home page/));

    const classesPage = await savePage(owner, null, { slug: "classes", title: "Classes" }, tenant);
    await expect(
      saveSection(
        owner,
        null,
        classesPage,
        { type: "work", fields: { show_filter: true } },
        tenant,
      ),
    ).rejects.toMatchObject(refusal(/can't be shown on your Classes page/));
    // Off, it may sit there.
    const plain = await saveSection(owner, null, classesPage, { type: "work" }, tenant);
    await expect(
      saveSection(owner, plain, null, { fields: { show_filter: true } }, tenant),
    ).rejects.toMatchObject(refusal(/can't be shown on your Classes page/));

    const portfolio = await savePage(
      owner,
      null,
      { slug: "portfolio", title: "Portfolio" },
      tenant,
    );
    const first = await saveSection(
      owner,
      null,
      portfolio,
      { type: "work", hidden: true, fields: { show_filter: true } },
      tenant,
    );
    const shop = await savePage(owner, null, { slug: "shop", title: "Shop" }, tenant);
    await expect(
      saveSection(owner, null, shop, { type: "work", fields: { show_filter: true } }, tenant),
    ).rejects.toMatchObject(
      refusal(
        "Only one work section on your site can show the categories, and the one on Portfolio already does: turn it off there first",
      ),
    );
    // Its own again, and other fields beside it, are fine.
    await saveSection(owner, first, null, { fields: { show_filter: true, limit: 12 } }, tenant);
    // Turned off there, it may go on here.
    await saveSection(owner, first, null, { fields: { show_filter: false } }, tenant);
    const second = await saveSection(
      owner,
      null,
      shop,
      { type: "work", fields: { show_filter: true } },
      tenant,
    );
    expect((await sectionRow(second)).fields).toEqual({ show_filter: true });
    // A copy never shows them (one a site).
    const copy = await duplicateSection(owner, second, tenant);
    expect((await sectionRow(copy)).fields).toEqual({});
  });

  it("keeps a page showing them off /classes", async () => {
    const { owner, tenant } = await freshSite("Rename");
    await ensure(owner, tenant);
    const page = await savePage(owner, null, { slug: "portfolio", title: "Portfolio" }, tenant);
    const work = await saveSection(
      owner,
      null,
      page,
      { type: "work", hidden: true, fields: { show_filter: true } },
      tenant,
    );
    await expect(savePage(owner, page, { slug: "classes" }, tenant)).rejects.toMatchObject(
      refusal(/a page at \/classes can't/),
    );
    expect((await pagesOf(tenant)).find((p) => p.id === page)!.slug).toBe("portfolio");
    await saveSection(owner, work, null, { fields: { show_filter: false } }, tenant);
    await savePage(owner, page, { slug: "classes" }, tenant);
    // A second page at /classes is "taken", as any address.
    await expect(
      savePage(owner, null, { slug: "classes", title: "Again" }, tenant),
    ).rejects.toMatchObject(refusal("Another page already uses /classes"));
  });
});

describe("a class's more photos", () => {
  it("keeps up to 12, each the workspace's, with a description, and only changes what is given", async () => {
    const { owner, tenant } = await freshSite("Photos");
    const service = await serviceIn(tenant, "intro");
    const p1 = await photo(tenant);
    const p2 = await photo(tenant);
    await saveExtra(
      owner,
      service,
      {
        summary: "Learn",
        photos: [
          { photo_id: p1, alt: " On the loom " },
          { photo_id: p2, alt: "  " },
        ],
      },
      tenant,
    );
    expect(await extraPhotos(service)).toEqual([
      { photo_id: p1, alt: " On the loom " },
      { photo_id: p2 },
    ]);
    await saveExtra(owner, service, { what_to_bring: "Apron" }, tenant);
    expect(await extraPhotos(service)).toHaveLength(2);
    // Only photos: the words stay.
    await saveExtra(owner, service, { photos: [{ photo_id: p2 }] }, tenant);
    const row = (
      await db.query(
        "select summary, what_to_bring, photos from public.website_class_extras where service_id = $1",
        [service],
      )
    ).rows[0];
    expect(row).toEqual({ summary: "Learn", what_to_bring: "Apron", photos: [{ photo_id: p2 }] });
    // Twelve is the most, each photo once.
    const twelve = [p1, p2];
    while (twelve.length < 12) twelve.push(await photo(tenant));
    await saveExtra(owner, service, { photos: twelve.map((photo_id) => ({ photo_id })) }, tenant);
    expect(await extraPhotos(service)).toHaveLength(12);

    const theirs = await photo(tenantB);
    const refused: [object, object][] = [
      [
        { photos: Array.from({ length: 13 }, () => ({ photo_id: p1 })) },
        refusal("A class can have at most 12 more photos"),
      ],
      [{ photos: [{ photo_id: theirs }] }, { code: "P0002" }],
      [{ photos: [{ alt: "No photo" }] }, refusal(/needs its photo/)],
      [
        { photos: [{ photo_id: p1 }, { photo_id: p2, alt: "x" }, { photo_id: p1, alt: "Again" }] },
        refusal("That photo is already in this class's more photos"),
      ],
      [
        { photos: [{ photo_id: p1, caption: "x" }] },
        refusal(/keeps only the photo and its description/),
      ],
      [{ photos: [{ photo_id: p1, alt: "a".repeat(301) }] }, refusal(/too long/)],
      [{ photos: "nope" }, refusal(/should be a list/)],
      [{ photos: [p1] }, refusal(/should be a photo with its description/)],
      [{ photos: [], summary: 5 }, refusal(/should be words/)],
    ];
    for (const [extra, expected] of refused) {
      await expect(
        saveExtra(owner, service, extra, tenant),
        JSON.stringify(extra),
      ).rejects.toMatchObject(expected);
    }
    expect(await extraPhotos(service)).toHaveLength(12);
    await saveExtra(owner, service, { photos: null }, tenant);
    expect(await extraPhotos(service)).toEqual([]);
  });
});

describe("give classes their own page", () => {
  it("in the automatic header: makes /classes, points home's classes and opening sections at it, and moves the header link", async () => {
    const { owner, tenant } = await freshSite("GiveClasses");
    const home = await ensure(owner, tenant);
    const before = await sectionsOf(home);
    const r0 = await revision(tenant);
    const page = await giveClasses(owner, tenant);
    expect(await revision(tenant)).toBeGreaterThan(r0);

    const pages = await pagesOf(tenant);
    expect(pages.map((p) => [p.slug, p.title, p.in_nav, p.nav_label])).toEqual([
      ["", "GiveClasses", true, null],
      ["classes", "Classes", true, "Classes"],
    ]);
    expect(pages[1].id).toBe(page);
    expect(await sectionsOf(page)).toMatchObject([
      {
        type: "classes",
        position: 1,
        hidden: false,
        anchor: null,
        nav_label: null,
        fields: { heading: "Coming up", layout: "cards" },
      },
    ]);
    const after = await sectionsOf(home);
    const classes = after.find((s) => s.type === "classes")!;
    expect(classes).toMatchObject({
      nav_label: null,
      fields: { limit: 3, button: { label: "See all classes", link: "/classes" } },
    });
    // The opening section's button kept its words.
    expect(after.find((s) => s.type === "hero")!.fields.button).toEqual({
      label: "See upcoming classes",
      link: "/classes",
    });
    // Nothing else on home changed.
    expect(after.filter((s) => !["hero", "classes"].includes(s.type))).toEqual(
      before.filter((s) => !["hero", "classes"].includes(s.type)),
    );
    // The answer: the page with its classes section (cards, every class), and
    // the header link on the page, not home's section.
    await publish(owner, tenant);
    const snap = await snapshot(tenant);
    const classesPage = snap.pages!.find((p) => p.slug === "classes")!;
    expect(classesPage).toMatchObject({ in_nav: true, nav_label: "Classes" });
    expect(classesPage.sections).toEqual([
      {
        id: expect.any(String),
        type: "classes",
        theme: null,
        anchor: null,
        nav_label: null,
        heading: "Coming up",
        empty_text: null,
        layout: "cards",
        limit: null,
        button: null,
        class_type_ids: null,
      },
    ]);
  });

  it("sets the opening section's button when it has none, and works from a workspace with no pages yet", async () => {
    const { owner, tenant } = await freshSite("NoButton");
    const home = await ensure(owner, tenant);
    const hero = await firstOfType(home, "hero");
    await saveSection(owner, hero.id, null, { fields: { heading: "Hi", button: null } }, tenant);
    await giveClasses(owner, tenant);
    expect((await sectionRow(hero.id)).fields).toEqual({
      heading: "Hi",
      button: { label: "See upcoming classes", link: "/classes" },
    });
    await saveSection(
      owner,
      hero.id,
      null,
      { fields: { button: { label: "", link: "/x" } } },
      tenant,
    );

    const { owner: o2, tenant: t2 } = await freshSite("NoPagesYet");
    await giveClasses(o2, t2);
    expect((await pagesOf(t2)).map((p) => p.slug)).toEqual(["", "classes"]);
  });

  it("with her own menu: re-points the items linking to home's classes section and leaves the header switches alone", async () => {
    const { owner, tenant } = await freshSite("OwnMenu");
    const home = await ensure(owner, tenant);
    await startMenu(owner, tenant);
    const top = await saveItem(owner, null, { label: "Learn", link: null }, tenant);
    await saveItem(
      owner,
      null,
      { parent_id: top, label: "Classes here", link: "#classes" },
      tenant,
    );
    await saveItem(owner, null, { parent_id: top, label: "Work", link: "/#work" }, tenant);
    await giveClasses(owner, tenant);
    expect(await menuLinks(tenant)).toEqual([
      { label: "Classes", link: "/classes" },
      { label: "Work", link: "/#work" },
      { label: "About", link: "/#about" },
      { label: "Newsletter", link: "/#news" },
      { label: "Learn", link: null },
      { label: "Classes here", link: "/classes" },
      { label: "Work", link: "/#work" },
    ]);
    // The automatic header is left as it was: home's classes section keeps
    // its menu name and the page stays out of it.
    expect((await firstOfType(home, "classes")).nav_label).toBe("Classes");
    expect((await pagesOf(tenant)).find((p) => p.slug === "classes")).toMatchObject({
      in_nav: false,
      nav_label: null,
    });
    expect((await snapshot(tenant)).menu!.map((i) => i.link)).toEqual([
      "/classes",
      "/#work",
      "/#about",
      "/#news",
      null,
    ]);
  });

  it("is refused when /classes is taken or there's no room, changing nothing", async () => {
    const { owner, tenant } = await freshSite("Taken");
    const home = await ensure(owner, tenant);
    await savePage(owner, null, { slug: "classes", title: "Mine" }, tenant);
    const pagesBefore = await pagesOf(tenant);
    const sectionsBefore = await sectionsOf(home);
    const r0 = await revision(tenant);
    await expect(giveClasses(owner, tenant)).rejects.toMatchObject(
      refusal("Your site already has a page at /classes, so nothing was changed"),
    );
    expect(await pagesOf(tenant)).toEqual(pagesBefore);
    expect(await sectionsOf(home)).toEqual(sectionsBefore);
    expect(await revision(tenant)).toBe(r0);

    const { owner: o2, tenant: t2 } = await freshSite("Full");
    await ensure(o2, t2);
    for (let i = 2; i <= 20; i += 1)
      await savePage(o2, null, { slug: `p${i}`, title: `P${i}` }, t2);
    await expect(giveClasses(o2, t2)).rejects.toMatchObject(refusal(/at most 20 pages/));
    await expect(giveWork(o2, t2)).rejects.toMatchObject(refusal(/at most 20 pages/));
  });

  it("moves home's own header name to the page, and leaves a section that wasn't in the header out", async () => {
    // Home's classes section in the header under its own name: the page takes
    // that name, and the section's goes.
    const { owner, tenant } = await freshSite("MoveName");
    const home = await ensure(owner, tenant);
    const classes = await firstOfType(home, "classes");
    await saveSection(owner, classes.id, null, { nav_label: "Workshops" }, tenant);
    await giveClasses(owner, tenant);
    expect((await pagesOf(tenant)).find((p) => p.slug === "classes")).toMatchObject({
      in_nav: true,
      nav_label: "Workshops",
    });
    expect((await sectionRow(classes.id)).nav_label).toBeNull();

    // Not in the header: the page stays out too, and the section's header
    // setting is untouched (its limit and button are still set).
    const { owner: o2, tenant: t2 } = await freshSite("NotInHeader");
    const home2 = await ensure(o2, t2);
    const classes2 = await firstOfType(home2, "classes");
    await saveSection(o2, classes2.id, null, { nav_label: null }, t2);
    await giveClasses(o2, t2);
    expect((await pagesOf(t2)).find((p) => p.slug === "classes")).toMatchObject({
      in_nav: false,
      nav_label: null,
    });
    expect(await sectionRow(classes2.id)).toMatchObject({
      nav_label: null,
      fields: { limit: 3, button: { label: "See all classes", link: "/classes" } },
    });

    // No classes section on home: the page is in the header as "Classes".
    const { owner: o3, tenant: t3 } = await freshSite("NoHomeClasses");
    const home3 = await ensure(o3, t3);
    await as(o3, "select public.website_delete_section($1, $2)", [
      t3,
      (await firstOfType(home3, "classes")).id,
    ]);
    await giveClasses(o3, t3);
    expect((await pagesOf(t3)).find((p) => p.slug === "classes")).toMatchObject({
      in_nav: true,
      nav_label: "Classes",
    });
  });

  it("with her own menu: re-points only the section's own anchor, never 'classes' as well", async () => {
    const { owner, tenant } = await freshSite("OwnAnchor");
    const home = await ensure(owner, tenant);
    const classes = await firstOfType(home, "classes");
    await saveSection(owner, classes.id, null, { anchor: "upcoming" }, tenant);
    const about = await firstOfType(home, "about");
    await saveSection(owner, about.id, null, { anchor: "classes" }, tenant);
    await startMenu(owner, tenant);
    await saveItem(owner, null, { label: "Up", link: "/#upcoming" }, tenant);
    await saveItem(owner, null, { label: "Up here", link: "#upcoming" }, tenant);
    await saveItem(owner, null, { label: "Story", link: "/#classes" }, tenant);
    await giveClasses(owner, tenant);
    const links = await menuLinks(tenant);
    expect(links.filter((i) => ["Up", "Up here", "Story"].includes(i.label))).toEqual([
      { label: "Up", link: "/classes" },
      { label: "Up here", link: "/classes" },
      { label: "Story", link: "/#classes" },
    ]);
    expect(links.some((i) => i.link === "/#upcoming" || i.link === "#upcoming")).toBe(false);
  });
});

describe("give your work its own page", () => {
  it("in the automatic header: makes /work with the categories, points home's first work section at it and moves the header link", async () => {
    const { owner, tenant } = await freshSite("GiveWork");
    const home = await ensure(owner, tenant);
    const heroBefore = await firstOfType(home, "hero");
    const r0 = await revision(tenant);
    const page = await giveWork(owner, tenant);
    expect(await revision(tenant)).toBeGreaterThan(r0);
    expect((await pagesOf(tenant)).find((p) => p.id === page)).toMatchObject({
      slug: "work",
      title: "Work",
      in_nav: true,
      nav_label: "Work",
    });
    expect(await sectionsOf(page)).toMatchObject([
      { type: "work", fields: { heading: "All work", show_filter: true } },
    ]);
    expect(await firstOfType(home, "work")).toMatchObject({
      nav_label: null,
      fields: { limit: 6, button: { label: "See all work", link: "/work" } },
    });
    // The opening section isn't changed.
    expect(await firstOfType(home, "hero")).toEqual(heroBefore);
    // Its filter is the one a site: no other may turn it on.
    const other = await savePage(owner, null, { slug: "shop", title: "Shop" }, tenant);
    await expect(
      saveSection(owner, null, other, { type: "work", fields: { show_filter: true } }, tenant),
    ).rejects.toMatchObject(refusal(/the one on Work already does/));
    await publish(owner, tenant);
  });

  it("with her own menu: re-points the section's own anchor only, not #work as well", async () => {
    const { owner, tenant } = await freshSite("WorkMenu");
    const home = await ensure(owner, tenant);
    const work = await firstOfType(home, "work");
    await saveSection(owner, work.id, null, { anchor: "pieces" }, tenant);
    await startMenu(owner, tenant);
    await saveItem(owner, null, { label: "Old work link", link: "#work" }, tenant);
    await saveItem(owner, null, { label: "Pieces here", link: "#pieces" }, tenant);
    await giveWork(owner, tenant);
    expect((await menuLinks(tenant)).map((i) => i.link)).toEqual([
      "/#classes",
      "/work",
      "/#about",
      "/#news",
      "#work",
      "/work",
    ]);
    expect((await firstOfType(home, "work")).nav_label).toBe("Work");
  });

  it("is refused when /work is taken or another work section shows the categories, changing nothing", async () => {
    const { owner, tenant } = await freshSite("WorkTaken");
    await ensure(owner, tenant);
    const page = await savePage(owner, null, { slug: "work", title: "Mine" }, tenant);
    const r0 = await revision(tenant);
    await expect(giveWork(owner, tenant)).rejects.toMatchObject(
      refusal("Your site already has a page at /work, so nothing was changed"),
    );
    await savePage(owner, page, { slug: "portfolio" }, tenant);
    await saveSection(owner, null, page, { type: "work", fields: { show_filter: true } }, tenant);
    const before = await pagesOf(tenant);
    const r1 = await revision(tenant);
    expect(r1).toBeGreaterThan(r0);
    await expect(giveWork(owner, tenant)).rejects.toMatchObject(
      refusal(/The work section on Mine already shows your categories/),
    );
    expect(await pagesOf(tenant)).toEqual(before);
    expect(await revision(tenant)).toBe(r1);
  });

  it("moves the header link as the classes helper does", async () => {
    const { owner, tenant } = await freshSite("WorkNotInHeader");
    const home = await ensure(owner, tenant);
    const work = await firstOfType(home, "work");
    await saveSection(owner, work.id, null, { nav_label: null }, tenant);
    await giveWork(owner, tenant);
    expect((await pagesOf(tenant)).find((p) => p.slug === "work")).toMatchObject({
      in_nav: false,
      nav_label: null,
    });
    expect((await sectionRow(work.id)).nav_label).toBeNull();

    const { owner: o2, tenant: t2 } = await freshSite("WorkOwnName");
    const home2 = await ensure(o2, t2);
    const work2 = await firstOfType(home2, "work");
    await saveSection(o2, work2.id, null, { nav_label: "Portfolio" }, t2);
    await giveWork(o2, t2);
    expect((await pagesOf(t2)).find((p) => p.slug === "work")).toMatchObject({
      in_nav: true,
      nav_label: "Portfolio",
    });
    expect((await sectionRow(work2.id)).nav_label).toBeNull();

    const { owner: o3, tenant: t3 } = await freshSite("NoHomeWork");
    const home3 = await ensure(o3, t3);
    await as(o3, "select public.website_delete_section($1, $2)", [
      t3,
      (await firstOfType(home3, "work")).id,
    ]);
    await giveWork(o3, t3);
    expect((await pagesOf(t3)).find((p) => p.slug === "work")).toMatchObject({
      in_nav: true,
      nav_label: "Work",
    });
  });
});

describe("the revision", () => {
  it("moves on with every category, piece-category and photo change", async () => {
    const { owner, tenant } = await freshSite("Revs");
    const service = await serviceIn(tenant, "rev-class");
    const pic = await photo(tenant);
    const piece = await savePiece(owner, null, { title: "P" }, tenant);
    let r = await revision(tenant);
    const step = async (what: string, run: () => Promise<unknown>) => {
      await run();
      const now = await revision(tenant);
      expect(now, what).toBeGreaterThan(r);
      r = now;
    };
    let a = "";
    let b = "";
    await step("add", async () => {
      a = await saveCategory(owner, null, { slug: "a", name: "A" }, tenant);
    });
    await step("add another", async () => {
      b = await saveCategory(owner, null, { slug: "b", name: "B" }, tenant);
    });
    await step("rename", () => saveCategory(owner, a, { name: "A2" }, tenant));
    await step("order", () => orderCategories(owner, [b, a], tenant));
    await step("piece", () => setPieceCategories(owner, piece, [a], tenant));
    await step("photos", () => saveExtra(owner, service, { photos: [{ photo_id: pic }] }, tenant));
    await step("delete", () => deleteCategory(owner, a, tenant));
  });
});

describe("the snapshot", () => {
  it("adds the categories, pieces' categories, class photos and the new section fields to a schema-2 answer", async () => {
    const { owner, tenant } = await freshSite("Snap2");
    await ensure(owner, tenant);
    const vases = await saveCategory(
      owner,
      null,
      { slug: "vases", name: "Vases", description: "Tall ones." },
      tenant,
    );
    const bowls = await saveCategory(owner, null, { slug: "bowls", name: "Bowls" }, tenant);
    const pic = await photo(tenant);
    const pic2 = await photo(tenant);
    const piece = await savePiece(owner, null, { title: "Jar", photo_id: pic }, tenant);
    const loose = await savePiece(owner, null, { title: "Loose", photo_id: pic }, tenant);
    await setPieceCategories(owner, piece, [bowls, vases], tenant);
    const withWords = await serviceIn(tenant, "wheel");
    const onlyPhotos = await serviceIn(tenant, "glaze");
    const inactive = await serviceIn(tenant, "gone", false);
    await saveExtra(
      owner,
      withWords,
      { summary: "Throw", photos: [{ photo_id: pic2, alt: "Hands" }, { photo_id: pic }] },
      tenant,
    );
    await saveExtra(owner, onlyPhotos, { photos: [{ photo_id: pic }] }, tenant);
    await saveExtra(owner, inactive, { photos: [{ photo_id: pic }] }, tenant);
    const page = await giveWork(owner, tenant);
    const workPageSection = (await sectionsOf(page))[0];
    await saveSection(
      owner,
      workPageSection.id,
      null,
      { fields: { heading: "All work", show_filter: true, category_id: vases, limit: 24 } },
      tenant,
    );

    const s = await snapshot(tenant);
    expect(Object.keys(s).sort()).toEqual([
      "class_extras",
      "labels",
      "pages",
      "piece_categories",
      "pieces",
      "schema",
      "site",
    ]);
    expect(s.piece_categories).toEqual([
      { id: vases, slug: "vases", name: "Vases", description: "Tall ones." },
      { id: bowls, slug: "bowls", name: "Bowls", description: null },
    ]);
    expect(s.pieces.map((p) => [p.id, p.category_ids])).toEqual([
      [piece, [bowls, vases]],
      [loose, []],
    ]);
    const path = await photoPath(pic);
    const path2 = await photoPath(pic2);
    expect(s.class_extras).toEqual([
      {
        service: "glaze",
        photo: null,
        photos: [{ photo: { path, width: 1200, height: 800 }, alt: null }],
        summary: "",
        whats_included: "",
        what_to_bring: "",
      },
      {
        service: "wheel",
        photo: null,
        photos: [
          { photo: { path: path2, width: 1200, height: 800 }, alt: "Hands" },
          { photo: { path, width: 1200, height: 800 }, alt: null },
        ],
        summary: "Throw",
        whats_included: "",
        what_to_bring: "",
      },
    ]);
    const workPage = s.pages!.find((p) => p.slug === "work")!;
    expect(workPage.sections).toEqual([
      {
        id: workPageSection.id,
        type: "work",
        theme: null,
        anchor: null,
        nav_label: null,
        heading: "All work",
        piece_ids: null,
        show_count: null,
        category_id: vases,
        limit: 24,
        show_filter: true,
        button: null,
      },
    ]);
    expect(s.pages![0].sections.find((x) => x.type === "work")).toMatchObject({
      limit: 6,
      button: { label: "See all work", link: "/work" },
      show_filter: null,
      category_id: null,
    });
    // A category gone from a piece's list behind the functions' backs is left out.
    await db.query(
      "update public.website_pieces set category_ids = category_ids || '{00000000-0000-4000-8000-0000000000ff}'::uuid[] where id = $1",
      [piece],
    );
    expect((await snapshot(tenant)).pieces[0].category_ids).toEqual([bowls, vases]);
    // The published answer is the snapshot.
    await publish(owner, tenant);
    expect(await published(tenant)).toEqual(await snapshot(tenant));
  });

  it("leaves a schema-1 answer exactly as it was, byte for byte", async () => {
    // A database as it stood before this change, with a schema-1 site.
    const before = await createTestDbUntil("20270412000200_website_menu.sql");
    const owner = { id: await createUser(before, "old@old.test"), email: "old@old.test" };
    const run = <T>(sql: string, params: unknown[] = []) =>
      asUser(before, owner, async (tx) => (await tx.query<T>(sql, params)).rows);
    const tenant = (
      await run<{ id: string }>("select id from public.create_tenant('Old', 'UTC', 'USD')")
    )[0].id;
    const pic = (
      await asService(
        before,
        async (tx) =>
          (
            await tx.query<{ id: string }>(
              "select public.website_register_photo($1, $2, 'image/jpeg', 1200, 800, 300000, 'upload', null) as id",
              [tenant, `${tenant}/00000000-0000-4000-8000-000000000001.jpg`],
            )
          ).rows,
      )
    )[0].id;
    await run("select public.website_save_text($1, $2::jsonb)", [
      tenant,
      JSON.stringify({ display_name: "Old", intro: "Hi", about_photo_id: pic }),
    ]);
    const piece = (
      await run<{ id: string }>("select public.website_save_piece($1, null, $2::jsonb) as id", [
        tenant,
        JSON.stringify({ title: "Rug", photo_id: pic, hero: true }),
      ])
    )[0].id;
    const services: string[] = [];
    for (const slug of ["wheel", "glaze"]) {
      services.push(
        (
          await before.query<{ id: string }>(
            `insert into public.services (tenant_id, kind, name, slug, duration_minutes, capacity, active)
             values ($1, 'workshop', $2, $2, 120, 6, true) returning id`,
            [tenant, slug],
          )
        ).rows[0].id,
      );
    }
    await run("select public.website_save_class_extra($1, $2, $3::jsonb)", [
      tenant,
      services[0],
      JSON.stringify({ summary: "Throw", photo_id: pic }),
    ]);
    const snapText = async () =>
      (
        await before.query<{ t: string }>("select private.website_snapshot($1)::text as t", [
          tenant,
        ])
      ).rows[0].t;
    const old = await snapText();
    const oldVersion = await run<{ r: { version: number } }>(
      "select public.website_publish($1) as r",
      [tenant],
    );

    // This change applied: the same answer.
    await applyMigrationsAfter(before, "20270412000200_website_menu.sql");
    expect(await snapText()).toBe(old);

    // And with categories, a piece in one and class photos: still the same
    // (they're schema 2 only), a class with only photos left out as before.
    const cat = (
      await run<{ id: string }>(
        'select public.website_save_category($1, null, \'{"slug":"rugs","name":"Rugs"}\') as id',
        [tenant],
      )
    )[0].id;
    await run("select public.website_set_piece_categories($1, $2, $3::uuid[])", [
      tenant,
      piece,
      [cat],
    ]);
    await run("select public.website_save_class_extra($1, $2, $3::jsonb)", [
      tenant,
      services[0],
      JSON.stringify({ photos: [{ photo_id: pic }] }),
    ]);
    await run("select public.website_save_class_extra($1, $2, $3::jsonb)", [
      tenant,
      services[1],
      JSON.stringify({ photos: [{ photo_id: pic, alt: "Glaze" }] }),
    ]);
    expect(await snapText()).toBe(old);
    // The published answer of a schema-1 site is that answer too: the new
    // facts ride only in `_draft`, which is never served.
    const v = (
      await run<{ r: { version: number } }>("select public.website_publish($1) as r", [tenant])
    )[0].r.version;
    expect(v).toBe(oldVersion[0].r.version + 1);
    const served = (
      await before.query<{ t: string }>(
        "select (public.website_published_content($1) -> 'content')::text as t",
        [tenant],
      )
    ).rows[0].t;
    expect(served).toBe(old);
    await before.close();
  });
});

describe("_draft", () => {
  it("keeps the categories, every piece's categories and every class's photos", async () => {
    const { owner, tenant } = await freshSite("DraftKeys");
    // Nothing of §4.7 and nothing else: nothing kept, as before.
    expect(await draftCopy(tenant)).toEqual({});
    const pic = await photo(tenant);
    const piece = await savePiece(owner, null, { title: "P", photo_id: pic }, tenant);
    const hidden = await savePiece(owner, null, { title: "H", visible: false }, tenant);
    expect(await draftCopy(tenant)).toEqual({});
    const a = await saveCategory(owner, null, { slug: "a", name: "A", description: "D" }, tenant);
    await setPieceCategories(owner, hidden, [a], tenant);
    const service = await serviceIn(tenant, "draft-class");
    await saveExtra(owner, service, { photos: [{ photo_id: pic, alt: "x" }] }, tenant);
    const copy = (await draftCopy(tenant))._draft!;
    expect(copy.piece_categories).toEqual([
      {
        id: a,
        position: 1,
        slug: "a",
        name: "A",
        description: "D",
        created_at: expect.any(String),
        updated_at: expect.any(String),
      },
    ]);
    expect(copy.piece_category_ids).toEqual({ [piece]: [], [hidden]: [a] });
    expect(copy.class_extra_photos).toEqual({ [service]: [{ photo_id: pic, alt: "x" }] });
    // Never served.
    await publish(owner, tenant);
    const served = JSON.stringify(await published(tenant));
    expect(served).not.toContain("piece_category_ids");
    expect(served).not.toContain("class_extra_photos");
  });
});

describe("restore", () => {
  it("with _draft: categories by id (a deleted one comes back), pieces' categories, class photos and sections' categories; nothing deleted", async () => {
    const { owner, tenant } = await freshSite("Back");
    await ensure(owner, tenant);
    const a = await saveCategory(owner, null, { slug: "a", name: "A" }, tenant);
    const b = await saveCategory(owner, null, { slug: "b", name: "B", description: "Bee" }, tenant);
    const pic = await photo(tenant);
    const p1 = await savePiece(owner, null, { title: "P1", photo_id: pic }, tenant);
    const p2 = await savePiece(owner, null, { title: "P2", photo_id: pic }, tenant);
    await setPieceCategories(owner, p1, [b, a], tenant);
    const withWords = await serviceIn(tenant, "words");
    const onlyPhotos = await serviceIn(tenant, "only-photos");
    await saveExtra(
      owner,
      withWords,
      { summary: "S", photos: [{ photo_id: pic, alt: "A" }] },
      tenant,
    );
    await saveExtra(owner, onlyPhotos, { photos: [{ photo_id: pic }] }, tenant);
    const workPage = await giveWork(owner, tenant);
    const workSection = (await sectionsOf(workPage))[0];
    await saveSection(
      owner,
      workSection.id,
      null,
      { fields: { show_filter: true, category_id: b } },
      tenant,
    );
    const v = await publish(owner, tenant);
    const thenCats = await categoriesOf(tenant);
    const thenSnap = await snapshot(tenant);

    // Since: b deleted (off p1 and the section), a renamed onto b's address,
    // a new category taking a's old one, p2 in it, photos changed, the class
    // with only photos emptied.
    await deleteCategory(owner, b, tenant);
    await saveCategory(owner, a, { slug: "b", name: "A, renamed" }, tenant);
    const c = await saveCategory(owner, null, { slug: "a", name: "C" }, tenant);
    await setPieceCategories(owner, p2, [c], tenant);
    await saveExtra(owner, withWords, { photos: [] }, tenant);
    await saveExtra(owner, onlyPhotos, { photos: [] }, tenant);
    expect((await sectionRow(workSection.id)).fields).toEqual({ show_filter: true });

    const r0 = await revision(tenant);
    await restore(owner, v, tenant);
    expect(await revision(tenant)).toBeGreaterThan(r0);
    const now = await categoriesOf(tenant);
    // The version's exactly, first; the new one kept after, on a free address.
    expect(now.slice(0, 2)).toEqual(thenCats);
    expect(now[2]).toMatchObject({ id: c, position: 3, name: "C", slug: "a-2" });
    expect(await pieceCategories(p1)).toEqual([b, a]);
    expect(await pieceCategories(p2)).toEqual([]);
    expect(await extraPhotos(withWords)).toEqual([{ photo_id: pic, alt: "A" }]);
    expect(await extraPhotos(onlyPhotos)).toEqual([{ photo_id: pic }]);
    expect((await sectionRow(workSection.id)).fields).toMatchObject({ category_id: b });
    const snap = await snapshot(tenant);
    expect(snap.piece_categories).toEqual([
      ...(thenSnap.piece_categories as object[]),
      { id: c, slug: "a-2", name: "C", description: null },
    ]);
    expect(snap.class_extras).toEqual(thenSnap.class_extras);
    expect(snap.pages).toEqual(thenSnap.pages);
  });

  it("brings back a class with only photos from a schema-1 version (its answer leaves it out)", async () => {
    const { owner, tenant } = await freshSite("Schema1Photos");
    const pic = await photo(tenant);
    const service = await serviceIn(tenant, "only");
    await saveExtra(owner, service, { photos: [{ photo_id: pic }] }, tenant);
    const cat = await saveCategory(owner, null, { slug: "rugs", name: "Rugs" }, tenant);
    const piece = await savePiece(owner, null, { title: "Rug", photo_id: pic }, tenant);
    await setPieceCategories(owner, piece, [cat], tenant);
    const v = await publish(owner, tenant);
    const content = await versionContent(tenant, v);
    expect(content).not.toHaveProperty("schema");
    expect(content.class_extras).toEqual([]);
    expect(content._draft).toMatchObject({
      class_extra_photos: { [service]: [{ photo_id: pic }] },
      piece_category_ids: { [piece]: [cat] },
    });
    await saveExtra(owner, service, { photos: [] }, tenant);
    await setPieceCategories(owner, piece, [], tenant);
    await restore(owner, v, tenant);
    expect(await extraPhotos(service)).toEqual([{ photo_id: pic }]);
    expect(await pieceCategories(piece)).toEqual([cat]);
  });

  it("from a version without §4.7 data: keeps every category, and pieces and classes keep their own", async () => {
    const { owner, tenant } = await freshSite("Older");
    await ensure(owner, tenant);
    const pic = await photo(tenant);
    const piece = await savePiece(owner, null, { title: "P", photo_id: pic }, tenant);
    const service = await serviceIn(tenant, "old-class");
    await saveExtra(owner, service, { summary: "S" }, tenant);
    const v = await publish(owner, tenant);
    // As a version published before §4.7.
    await db.query(
      `update public.website_versions set content = jsonb_set(content, '{_draft}',
         (content -> '_draft') - 'piece_categories' - 'piece_category_ids' - 'class_extra_photos')
       where tenant_id = $1 and version = $2`,
      [tenant, v],
    );
    const a = await saveCategory(owner, null, { slug: "a", name: "A" }, tenant);
    await setPieceCategories(owner, piece, [a], tenant);
    await saveExtra(owner, service, { photos: [{ photo_id: pic }] }, tenant);
    const before = await categoriesOf(tenant);
    await restore(owner, v, tenant);
    expect(await categoriesOf(tenant)).toEqual(before);
    expect(await pieceCategories(piece)).toEqual([a]);
    expect(await extraPhotos(service)).toEqual([{ photo_id: pic }]);
  });

  it("keeps a second classes section on a page hidden (on an anchor of its own), and a second filter hidden, and won't show the filter while the other shows", async () => {
    const { owner, tenant } = await freshSite("Kept");
    const home = await ensure(owner, tenant);
    const portfolio = await savePage(
      owner,
      null,
      { slug: "portfolio", title: "Portfolio" },
      tenant,
    );
    const filtered = await saveSection(
      owner,
      null,
      portfolio,
      { type: "work", fields: { show_filter: true } },
      tenant,
    );
    const classes = await firstOfType(home, "classes");
    const v = await publish(owner, tenant);
    // Since: the filter moved to another page, home's classes section swapped.
    await saveSection(owner, filtered, null, { fields: { show_filter: false } }, tenant);
    const shop = await savePage(owner, null, { slug: "shop", title: "Shop" }, tenant);
    const shopWork = await saveSection(
      owner,
      null,
      shop,
      { type: "work", fields: { show_filter: true } },
      tenant,
    );
    await deleteSection(owner, classes.id, tenant);
    const classes2 = await saveSection(owner, null, home, { type: "classes" }, tenant);
    await restore(owner, v, tenant);
    expect(await sectionRow(shopWork)).toMatchObject({
      hidden: true,
      fields: { show_filter: true },
    });
    expect(await sectionRow(classes2)).toMatchObject({ hidden: true });
    expect(await sectionRow(filtered)).toMatchObject({
      hidden: false,
      fields: { show_filter: true },
    });
    await expect(
      saveSection(owner, shopWork, null, { hidden: false }, tenant),
    ).rejects.toMatchObject(refusal(/the one on Portfolio already does/));
    // §4.8: a second classes section may show beside the first; its anchor
    // was moved off the one the version's section uses.
    expect(await sectionRow(classes2)).toMatchObject({ anchor: "classes-2" });
    await saveSection(owner, classes2, null, { hidden: false }, tenant);
    // Its words can still change while hidden.
    await saveSection(
      owner,
      shopWork,
      null,
      { fields: { show_filter: true, heading: "Shop" } },
      tenant,
    );
    // The other hidden: then it may show.
    await saveSection(owner, filtered, null, { hidden: true }, tenant);
    await saveSection(owner, shopWork, null, { hidden: false }, tenant);
    await publish(owner, tenant);
  });

  it("won't show a hidden filter on a page a restore moved to /classes", async () => {
    const { owner, tenant } = await freshSite("Moved");
    await ensure(owner, tenant);
    const page = await savePage(owner, null, { slug: "classes", title: "Classes" }, tenant);
    const v = await publish(owner, tenant);
    await savePage(owner, page, { slug: "portfolio" }, tenant);
    const work = await saveSection(
      owner,
      null,
      page,
      { type: "work", fields: { show_filter: true } },
      tenant,
    );
    await restore(owner, v, tenant);
    expect((await pagesOf(tenant)).find((p) => p.id === page)!.slug).toBe("classes");
    expect(await sectionRow(work)).toMatchObject({ hidden: true });
    await expect(saveSection(owner, work, null, { hidden: false }, tenant)).rejects.toMatchObject(
      refusal(/can't be shown on your Classes page/),
    );
    await publish(owner, tenant);
  });

  it("can leave more than 20 categories, which publishing then refuses", async () => {
    const { owner, tenant } = await freshSite("OverCats");
    await ensure(owner, tenant);
    const ids: string[] = [];
    for (let i = 1; i <= 20; i += 1) {
      ids.push(await saveCategory(owner, null, { slug: `c${i}`, name: `C${i}` }, tenant));
    }
    const v = await publish(owner, tenant);
    await deleteCategory(owner, ids[0], tenant);
    const late = await saveCategory(owner, null, { slug: "late", name: "Late" }, tenant);
    await restore(owner, v, tenant);
    expect(await categoriesOf(tenant)).toHaveLength(21);
    await expect(publish(owner, tenant)).rejects.toMatchObject(
      refusal("Your work can have at most 20 categories: delete one or more before you publish"),
    );
    await expect(
      saveCategory(owner, null, { slug: "more", name: "More" }, tenant),
    ).rejects.toMatchObject(refusal("You can have at most 20 categories"));
    await deleteCategory(owner, late, tenant);
    await publish(owner, tenant);
  });
});

describe("links to a category", () => {
  it("are taken by buttons and menu items, and an anchor after one is refused", async () => {
    const { owner, tenant } = await freshSite("Links");
    const home = await ensure(owner, tenant);
    const hero = await firstOfType(home, "hero");
    await saveSection(
      owner,
      hero.id,
      null,
      { fields: { button: { label: "Vases", link: "/work/vases" } } },
      tenant,
    );
    await saveItem(owner, null, { label: "Vases", link: "/work/vases" }, tenant);
    await expect(
      saveSection(
        owner,
        hero.id,
        null,
        { fields: { button: { label: "V", link: "/work/vases#x" } } },
        tenant,
      ),
    ).rejects.toMatchObject({ code: "22023" });
    await expect(
      saveItem(owner, null, { label: "V", link: "/work/api" }, tenant),
    ).rejects.toMatchObject({ code: "22023" });
  });
});

describe("who can do what", () => {
  let catA: string;
  let pieceA: string;
  let serviceA: string;

  const TEAM_CALLS: [string, (tenant: string) => unknown[]][] = [
    ['select public.website_save_category($1, null, \'{"slug":"x","name":"X"}\')', (t) => [t]],
    ["select public.website_order_categories($1, '{}'::uuid[])", (t) => [t]],
    ["select public.website_give_classes_page($1)", (t) => [t]],
    ["select public.website_give_work_page($1)", (t) => [t]],
  ];
  const idCalls = (): [string, unknown[]][] => [
    ['select public.website_save_category($1, $2, \'{"name":"Hacked"}\')', [catA]],
    ["select public.website_delete_category($1, $2)", [catA]],
    ["select public.website_set_piece_categories($1, $2, '{}'::uuid[])", [pieceA]],
    ["select public.website_save_class_extra($1, $2, '{\"photos\":[]}')", [serviceA]],
  ];

  beforeAll(async () => {
    catA = await saveCategory(alice, null, { slug: "alices", name: "Alice's" }, tenantA);
    pieceA = await savePiece(alice, null, { title: "Alice's piece" }, tenantA);
    await setPieceCategories(alice, pieceA, [catA], tenantA);
    serviceA = await serviceIn(tenantA, "alices-class");
    await saveCategory(bob, null, { slug: "bobs", name: "Bob's" }, tenantB);
  });

  it("keeps the categories to their own workspace", async () => {
    const rows = await as<{ tenant_id: string }>(
      bob,
      "select tenant_id from public.website_piece_categories",
    );
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => r.tenant_id === tenantB)).toBe(true);
  });

  it("refuses every function on another workspace, and another's ids from one's own", async () => {
    for (const [sql, params] of TEAM_CALLS) {
      await expect(as(bob, sql, params(tenantA)), sql).rejects.toMatchObject({ code: "42501" });
    }
    for (const [sql, rest] of idCalls()) {
      await expect(as(bob, sql, [tenantA, ...rest]), sql).rejects.toMatchObject({ code: "42501" });
      await expect(as(bob, sql, [tenantB, ...rest]), sql).rejects.toMatchObject({ code: "P0002" });
    }
    expect(await categoriesOf(tenantA)).toMatchObject([{ id: catA, name: "Alice's" }]);
    expect(await pieceCategories(pieceA)).toEqual([catA]);
    // A category of A on B's piece, or B's order with A's id, is refused.
    const bobPiece = await savePiece(bob, null, { title: "Bob's piece" }, tenantB);
    await expect(setPieceCategories(bob, bobPiece, [catA], tenantB)).rejects.toMatchObject({
      code: "P0002",
    });
    const bobs = (await categoriesOf(tenantB)).map((c) => c.id);
    await expect(orderCategories(bob, [...bobs, catA], tenantB)).rejects.toThrow(
      /list of categories has changed/,
    );
    expect((await pagesOf(tenantA)).some((p) => p.slug === "classes" || p.slug === "work")).toBe(
      false,
    );
  });

  it("refuses signed-out callers everything, and the rules to clients", async () => {
    for (const [sql, params] of TEAM_CALLS) {
      await expect(anon(sql, params(tenantA)), sql).rejects.toMatchObject({ code: "42501" });
    }
    for (const [sql, rest] of idCalls()) {
      await expect(anon(sql, [tenantA, ...rest]), sql).rejects.toMatchObject({ code: "42501" });
    }
    await expect(anon("select 1 from public.website_piece_categories")).rejects.toMatchObject({
      code: "42501",
    });
    for (const fn of [
      "private.website_category_ok('a', 'A', null)",
      "private.website_limit_value('3'::jsonb, 50, 'x')",
      "private.website_extra_photos_value($1, '[]'::jsonb)",
      "private.website_category_renumber($1)",
      "private.website_free_category_slug($1, 'a')",
      "private.website_shows_filter('{}'::jsonb)",
      "private.website_repoint_menu($1, 'x', '/x')",
      "private.website_snapshot($1)",
      "private.website_draft_copy($1)",
    ]) {
      const params = fn.includes("$1") ? [tenantA] : [];
      await expect(as(alice, `select ${fn}`, params), fn).rejects.toMatchObject({ code: "42501" });
    }
  });

  it("holds categories and helpers for a member without the tool once tools per person is on", async () => {
    await as(alice, "select public.set_tools_per_person($1, true, $2::text[])", [
      tenantA,
      ["helpdesk"],
    ]);
    expect(
      await as(carol, "select 1 from public.website_piece_categories where tenant_id = $1", [
        tenantA,
      ]),
    ).toEqual([]);
    for (const [sql, params] of TEAM_CALLS) {
      await expect(as(carol, sql, params(tenantA)), sql).rejects.toMatchObject({ code: "42501" });
    }
    for (const [sql, rest] of idCalls()) {
      await expect(as(carol, sql, [tenantA, ...rest]), sql).rejects.toMatchObject({
        code: "42501",
      });
    }
    await as(alice, "select public.set_member_tools($1, $2, $3::text[])", [
      tenantA,
      carol.id,
      ["website"],
    ]);
    expect(
      (
        await as(carol, "select 1 from public.website_piece_categories where tenant_id = $1", [
          tenantA,
        ])
      ).length,
    ).toBeGreaterThan(0);
    const id = await saveCategory(carol, null, { slug: "from-carol", name: "From Carol" }, tenantA);
    await deleteCategory(carol, id, tenantA);
    await as(alice, "select public.set_tools_per_person($1, false, '{}')", [tenantA]);
  });
});

describe("a workspace deleted", () => {
  it("takes its categories with it", async () => {
    const { owner, tenant } = await freshSite("Gone");
    await saveCategory(owner, null, { slug: "a", name: "A" }, tenant);
    await db.query("delete from public.tenants where id = $1", [tenant]);
    expect(
      (
        await db.query("select 1 from public.website_piece_categories where tenant_id = $1", [
          tenant,
        ])
      ).rows,
    ).toEqual([]);
  });
});
