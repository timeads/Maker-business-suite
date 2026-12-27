import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { asAnon, asService, asUser, createTestDb, createUser } from "./harness";

/**
 * Website v2 (docs/website-v2.md), held in the database:
 *  - `website_pages` and `website_sections`, each the workspace's own, read
 *    and written only by people with the tool, written only through checked
 *    functions, every change moving the draft revision on;
 *  - what a save refuses, in plain words;
 *  - the home page made once from v1's words (§4.4);
 *  - the schema-2 snapshot, publish refusing an unfinished visible section,
 *    and restore of both schemas.
 */

type User = { id: string; email: string };
type Snap = Record<string, unknown> & {
  schema?: number;
  site: Record<string, unknown>;
  labels?: Record<string, unknown>;
  pages?: SnapPage[];
};
type SnapPage = Record<string, unknown> & { slug: string; sections: SnapSection[] };
type SnapSection = Record<string, unknown> & { id: string; type: string };

let db: PGlite;
let alice: User; // owner of A
let carol: User; // member of A
let bob: User; // owner of B
let tenantA: string;
let tenantB: string;
let photoA: string;
let photoB: string;

const TABLES = ["website_pages", "website_sections"];

const as = <T = Record<string, unknown>>(user: User, sql: string, params: unknown[] = []) =>
  asUser(db, user, async (tx) => (await tx.query<T>(sql, params)).rows);
const service = <T = Record<string, unknown>>(sql: string, params: unknown[] = []) =>
  asService(db, async (tx) => (await tx.query<T>(sql, params)).rows);
const anon = (sql: string, params: unknown[] = []) =>
  asAnon(db, async (tx) => (await tx.query(sql, params)).rows);

let photoSeq = 100;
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

async function tenantFor(owner: User, name: string): Promise<string> {
  return (
    await as<{ id: string }>(owner, "select id from public.create_tenant($1, 'UTC', 'USD')", [name])
  )[0].id;
}
async function newUser(email: string): Promise<User> {
  return { id: await createUser(db, email), email };
}

const saveText = (user: User, text: object, tenant = tenantA) =>
  as(user, "select public.website_save_text($1, $2::jsonb)", [tenant, JSON.stringify(text)]);
const ensure = async (user: User, tenant = tenantA) =>
  (await as<{ id: string }>(user, "select public.website_ensure_pages($1) as id", [tenant]))[0].id;
const savePage = async (user: User, id: string | null, page: object, tenant = tenantA) =>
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
  after: string | null,
  section: object,
  tenant = tenantA,
) =>
  (
    await as<{ id: string }>(
      user,
      "select public.website_save_section($1, $2, $3, $4, $5::jsonb) as id",
      [tenant, id, pageId, after, JSON.stringify(section)],
    )
  )[0].id;
const deleteSection = (user: User, id: string, tenant = tenantA) =>
  as(user, "select public.website_delete_section($1, $2)", [tenant, id]);
const deletePage = (user: User, id: string, tenant = tenantA) =>
  as(user, "select public.website_delete_page($1, $2)", [tenant, id]);
const publish = async (user: User, tenant = tenantA) =>
  (
    await as<{ r: { version: number } }>(user, "select public.website_publish($1) as r", [tenant])
  )[0].r;
const restore = (user: User, version: number, tenant = tenantA) =>
  as(user, "select public.website_restore($1, $2)", [tenant, version]);
const status = async (user: User, tenant = tenantA) =>
  (await as<Record<string, unknown>>(user, "select * from public.website_status($1)", [tenant]))[0];
const snapshot = async (tenant = tenantA) =>
  (await db.query<{ s: Snap }>("select private.website_snapshot($1) as s", [tenant])).rows[0].s;
const revision = async (tenant = tenantA) =>
  (
    await db.query<{ r: number }>(
      "select draft_revision as r from public.website_sites where tenant_id = $1",
      [tenant],
    )
  ).rows[0]?.r ?? 0;
const pagesOf = async (tenant = tenantA) =>
  (
    await db.query<{ id: string; slug: string; title: string; position: number }>(
      "select id, slug, title, position from public.website_pages where tenant_id = $1 order by position",
      [tenant],
    )
  ).rows;
const sectionsOf = async (pageId: string) =>
  (
    await db.query<{
      id: string;
      type: string;
      position: number;
      anchor: string | null;
      nav_label: string | null;
      theme: string | null;
      hidden: boolean;
      fields: Record<string, unknown>;
    }>(
      "select id, type, position, anchor, nav_label, theme, hidden, fields from public.website_sections where page_id = $1 order by position",
      [pageId],
    )
  ).rows;

/** A fresh workspace with its owner, for tests that need a clean site. */
async function freshSite(name: string) {
  const owner = await newUser(`${name.toLowerCase()}@${name.toLowerCase()}.test`);
  const tenant = await tenantFor(owner, name);
  return { owner, tenant };
}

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
  photoA = await photo(tenantA);
  photoB = await photo(tenantB);
});

describe("the tables", () => {
  it("each has RLS, the tool's restrictive read policy, its write guard and the revision trigger", async () => {
    const { rows } = await db.query<{
      t: string;
      rls: boolean;
      held: boolean;
      guard: boolean;
      bump: boolean;
    }>(
      `select c.relname as t, c.relrowsecurity as rls,
              exists (select 1 from pg_policies p where p.tablename = c.relname
                        and p.permissive = 'RESTRICTIVE' and p.cmd = 'SELECT'
                        and p.qual like '%website%') as held,
              exists (select 1 from pg_trigger tg where tg.tgrelid = c.oid
                        and tg.tgname = 'tool_write_guard') as guard,
              exists (select 1 from pg_trigger tg where tg.tgrelid = c.oid
                        and tg.tgname = 'website_draft_revision') as bump
       from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relname = any($1) order by 1`,
      [TABLES],
    );
    expect(rows).toEqual(
      TABLES.map((t) => ({ t, rls: true, held: true, guard: true, bump: true })),
    );
  });

  it("keep a section on a page of its own workspace", async () => {
    const homeB = await ensure(bob, tenantB);
    await expect(
      db.query(
        "insert into public.website_sections (tenant_id, page_id, position, type) values ($1, $2, 1, 'text')",
        [tenantA, homeB],
      ),
    ).rejects.toMatchObject({ code: "23503" });
  });

  it("let no client insert, update or delete, even with the tool", async () => {
    const home = await ensure(alice);
    const attempts = [
      `insert into public.website_pages (tenant_id, position, slug, title) values ('${tenantA}', 9, 'x', 'X')`,
      `update public.website_pages set title = 'Hacked' where id = '${home}'`,
      `delete from public.website_sections where page_id = '${home}'`,
      `insert into public.website_sections (tenant_id, page_id, position, type) values ('${tenantA}', '${home}', 9, 'text')`,
    ];
    for (const sql of attempts) {
      await expect(as(alice, sql), sql).rejects.toMatchObject({ code: "42501" });
    }
  });
});

describe("the rules", () => {
  it("know a page's address", async () => {
    const ok = async (slug: string | null) =>
      (await db.query<{ ok: boolean }>("select private.website_slug_ok($1) as ok", [slug])).rows[0]
        .ok;
    // `classes` is a page address like any other since §4.7 (one page may use it).
    for (const slug of ["press", "a", "2025", "press-and-shows", "p".repeat(60), "classes"])
      expect(await ok(slug), slug).toBe(true);
    for (const slug of [
      "",
      null,
      "Press",
      "-press",
      "press-",
      "p".repeat(61),
      "api",
      "admin",
      "site-version",
      "content-export",
      "preview",
      "404",
      "robots",
      "sitemap",
      "assets",
      "_astro",
    ])
      expect(await ok(slug), String(slug)).toBe(false);
  });
});

describe("blank words", () => {
  it("are what JavaScript's trim() takes off, Unicode spaces included", async () => {
    const { rows } = await db.query<{ v: string; has: boolean; trimmed: string }>(
      `select v, private.website_has_text(v) as has, private.website_trim(v) as trimmed
       from unnest($1::text[]) with ordinality as x (v, n) order by n`,
      [
        [
          " ",
          "\u00a0",
          "\u2000\u200a\u2028\u2029\u3000\ufeff\u1680\u202f\u205f\t\n\r\v\f",
          "\u00a0Hi\u3000",
          "\u200b",
        ],
      ],
    );
    expect(rows.map((r) => [r.has, r.trimmed])).toEqual([
      [false, ""],
      [false, ""],
      [false, ""],
      [true, "Hi"],
      // Not blank to trim() either (a zero-width space isn't a space to it).
      [true, "\u200b"],
    ]);
    for (const r of rows) expect(r.has, JSON.stringify(r.v)).toBe(r.v.trim() !== "");
  });

  it("are blank in a section's menu name and the site's name at publish", async () => {
    const { owner, tenant } = await freshSite("Blanks");
    const home = await ensure(owner, tenant);
    const [hero] = await sectionsOf(home);
    await saveSection(owner, hero.id, null, null, { nav_label: "\u00a0\u3000" }, tenant);
    expect((await sectionsOf(home))[0].nav_label).toBeNull();
    await saveText(owner, { display_name: "\u00a0" }, tenant);
    await expect(publish(owner, tenant)).rejects.toMatchObject({
      code: "22023",
      message: expect.stringMatching(/Give your site a name \(Site-wide\)/),
    });
  });
});

describe("the home page made from v1's words", () => {
  it("is the §4.4 page, made once, and the answer keeps v1's intro, bio and about photo", async () => {
    const { owner, tenant } = await freshSite("Vera");
    const pic = await photo(tenant);
    await saveText(
      owner,
      {
        display_name: "Vera Weaves",
        intro: "Hand-tufted rugs.",
        bio: "I weave.",
        about_photo_id: pic,
      },
      tenant,
    );
    const before = await snapshot(tenant);
    expect(Object.keys(before).sort()).toEqual(["class_extras", "pieces", "site"]);
    expect((await status(owner, tenant)).has_pages).toBe(false);

    const r0 = await revision(tenant);
    const home = await ensure(owner, tenant);
    expect(await revision(tenant)).toBeGreaterThan(r0);
    expect(await pagesOf(tenant)).toEqual([
      { id: home, slug: "", title: "Vera Weaves", position: 1 },
    ]);
    const sections = await sectionsOf(home);
    expect(
      sections.map((s) => [s.type, s.position, s.nav_label, s.anchor, s.theme, s.hidden]),
    ).toEqual([
      ["hero", 1, null, null, null, false],
      ["classes", 2, "Classes", null, null, false],
      ["work", 3, "Work", null, null, false],
      ["about", 4, "About", null, null, false],
      ["newsletter", 5, "Newsletter", null, null, false],
    ]);
    expect(sections[0].fields).toEqual({
      body: "Hand-tufted rugs.",
      button: { label: "See upcoming classes", link: "/#classes" },
    });
    expect(sections[3].fields).toEqual({ body: "I weave.", photo_id: pic });
    expect(sections[1].fields).toEqual({});
    expect((await status(owner, tenant)).has_pages).toBe(true);

    const after = await snapshot(tenant);
    expect(after.schema).toBe(2);
    expect(after.site.intro).toBe(before.site.intro);
    expect(after.site.bio).toBe(before.site.bio);
    expect(after.site.about_photo).toEqual(before.site.about_photo);
    expect(after.site.about_photo).toEqual({
      path: await photoPath(pic),
      width: 1200,
      height: 800,
    });
    expect(after.pages!.map((p) => p.slug)).toEqual([""]);
    expect(after.pages![0].sections.map((s) => s.type)).toEqual([
      "hero",
      "classes",
      "work",
      "about",
      "newsletter",
    ]);

    // Again: nothing more.
    const r1 = await revision(tenant);
    expect(await ensure(owner, tenant)).toBe(home);
    expect(await revision(tenant)).toBe(r1);
    expect((await sectionsOf(home)).length).toBe(5);
  });

  it("keeps a bio longer than a section's cap whole, and the about section's other words still change", async () => {
    const { owner, tenant } = await freshSite("Longbio");
    const bio = "w".repeat(6000);
    await saveText(owner, { display_name: "Long Bio", bio }, tenant);
    const home = await ensure(owner, tenant);
    const about = (await sectionsOf(home)).find((s) => s.type === "about")!;
    expect(about.fields).toEqual({ body: bio });

    // The editor sends the fields whole: the untouched long body doesn't stop the heading.
    await saveSection(
      owner,
      about.id,
      null,
      null,
      { fields: { heading: "Me", body: bio } },
      tenant,
    );
    expect((await sectionsOf(home)).find((s) => s.id === about.id)!.fields).toEqual({
      heading: "Me",
      body: bio,
    });
    // Changed words are held to the cap.
    await expect(
      saveSection(
        owner,
        about.id,
        null,
        null,
        { fields: { heading: "Me", body: `${bio}!` } },
        tenant,
      ),
    ).rejects.toMatchObject({ code: "22023", message: expect.stringMatching(/too long/) });
    // A new section is checked whole.
    await expect(
      saveSection(
        owner,
        null,
        home,
        null,
        { type: "about", anchor: "me", fields: { body: bio } },
        tenant,
      ),
    ).rejects.toMatchObject({ code: "22023", message: expect.stringMatching(/too long/) });
    // And it isn't "not finished": publishing takes it.
    await publish(owner, tenant);
    expect((await snapshot(tenant)).site.bio).toBe(bio);
  });

  it("calls home 'Home' while the site has no name", async () => {
    const { owner, tenant } = await freshSite("Nameless");
    const home = await ensure(owner, tenant);
    expect((await pagesOf(tenant))[0]).toMatchObject({ id: home, title: "Home" });
    expect((await sectionsOf(home))[0].fields).toEqual({
      button: { label: "See upcoming classes", link: "/#classes" },
    });
  });
});

describe("pages", () => {
  let home: string;
  let press: string;

  beforeAll(async () => {
    home = await ensure(alice);
  });

  it("are added at the end and changed key by key", async () => {
    press = await savePage(alice, null, { slug: "press", title: "Press" });
    const studio = await savePage(alice, null, {
      slug: "studio",
      title: "Studio",
      in_nav: false,
      seo_title: "The studio",
    });
    expect((await pagesOf()).map((p) => [p.slug, p.position])).toEqual([
      ["", 1],
      ["press", 2],
      ["studio", 3],
    ]);
    await savePage(alice, studio, { title: "Our studio", nav_label: "  " });
    const { rows } = await db.query(
      "select title, in_nav, nav_label, seo_title, seo_description from public.website_pages where id = $1",
      [studio],
    );
    expect(rows[0]).toEqual({
      title: "Our studio",
      in_nav: false,
      nav_label: null,
      seo_title: "The studio",
      seo_description: null,
    });
    await deletePage(alice, studio);
  });

  it("refuse bad, kept and taken addresses, a second home, a blank title and unknown keys", async () => {
    const refused: [string | null, object, RegExp][] = [
      [null, { slug: "Press Kit", title: "X" }, /only small letters, numbers and dashes/],
      [null, { slug: "-x", title: "X" }, /only small letters/],
      [null, { slug: "p".repeat(61), title: "X" }, /too long/],
      [null, { slug: "api", title: "X" }, /\/api is kept for the site itself/],
      [null, { slug: "admin", title: "X" }, /\/admin is kept/],
      [null, { slug: "press", title: "X" }, /Another page already uses \/press/],
      [null, { slug: "", title: "X" }, /already has a home page/],
      [null, { title: "X" }, /needs an address/],
      [null, { slug: "x" }, /Give the page a title/],
      [null, { slug: "x", title: "  " }, /Give the page a title/],
      [null, { slug: "x", title: "t".repeat(121) }, /too long/],
      [null, { slug: "x", title: "X", colour: "red" }, /We don't keep "colour"/],
      [null, { slug: "x", title: "X", seo_description: "d".repeat(501) }, /too long/],
      [null, { slug: "x", title: "X", in_nav: "yes" }, /yes or no/],
    ];
    for (const [id, page, message] of refused) {
      await expect(savePage(alice, id, page), JSON.stringify(page)).rejects.toMatchObject({
        code: "22023",
        message: expect.stringMatching(message),
      });
    }
    await expect(savePage(alice, home, { slug: "home" })).rejects.toThrow(
      /home page's address is always \//,
    );
    await expect(savePage(alice, press, { slug: "" })).rejects.toThrow(/already has a home page/);
    // Home keeps '' and can be retitled.
    await savePage(alice, home, { slug: "", title: "Alice Rugs" });
    expect((await pagesOf())[0]).toMatchObject({ slug: "", title: "Alice Rugs" });
  });

  it("never delete home, and keep it first", async () => {
    await expect(deletePage(alice, home)).rejects.toMatchObject({
      code: "22023",
      message: expect.stringMatching(/home page can't be deleted/),
    });
    const other = await savePage(alice, null, { slug: "faq", title: "FAQ" });
    const order = (ids: string[]) =>
      as(alice, "select public.website_order_pages($1, $2::uuid[])", [tenantA, ids]);
    await expect(order([press, home, other])).rejects.toThrow(/home page stays first/);
    await expect(order([home, press])).rejects.toThrow(/list of pages has changed/);
    await expect(order([home, press, press])).rejects.toThrow(/list of pages has changed/);
    await order([home, other, press]);
    expect((await pagesOf()).map((p) => p.id)).toEqual([home, other, press]);
    await deletePage(alice, other);
    expect((await pagesOf()).map((p) => [p.id, p.position])).toEqual([
      [home, 1],
      [press, 2],
    ]);
  });

  it("are at most 20", async () => {
    const { owner, tenant } = await freshSite("Many");
    await ensure(owner, tenant);
    for (let i = 2; i <= 20; i += 1)
      await savePage(owner, null, { slug: `p${i}`, title: `P${i}` }, tenant);
    await expect(savePage(owner, null, { slug: "p21", title: "P21" }, tenant)).rejects.toThrow(
      /at most 20 pages/,
    );
  });

  it("start from home when the first page is added before the editor made it", async () => {
    const { owner, tenant } = await freshSite("Early");
    await savePage(owner, null, { slug: "press", title: "Press" }, tenant);
    expect((await pagesOf(tenant)).map((p) => p.slug)).toEqual(["", "press"]);
  });
});

describe("sections", () => {
  let home: string;
  let press: string;

  beforeAll(async () => {
    home = await ensure(alice);
    press = (await pagesOf()).find((p) => p.slug === "press")!.id;
  });

  it("are added below the one named, or at the top (below an opening section)", async () => {
    const a = await saveSection(alice, null, press, null, { type: "text", fields: { body: "A" } });
    const b = await saveSection(alice, null, press, a, { type: "text", fields: { body: "B" } });
    const top = await saveSection(alice, null, press, null, {
      type: "quote",
      theme: "marigold",
      fields: { text: "Top" },
    });
    expect((await sectionsOf(press)).map((s) => [s.id, s.position])).toEqual([
      [top, 1],
      [a, 2],
      [b, 3],
    ]);
    // An opening section always goes first; then "the top" is just below it.
    const hero = await saveSection(alice, null, press, b, { type: "hero", fields: {} });
    const under = await saveSection(alice, null, press, null, { type: "text", fields: {} });
    expect((await sectionsOf(press)).map((s) => s.id)).toEqual([hero, under, top, a, b]);
    for (const id of [hero, under, top, b]) await deleteSection(alice, id);
    expect((await sectionsOf(press)).map((s) => [s.id, s.position])).toEqual([[a, 1]]);
  });

  it("change only the keys given, never their kind", async () => {
    const [a] = await sectionsOf(press);
    await saveSection(alice, a.id, null, null, { theme: "bone", anchor: "intro", hidden: true });
    let row = (await sectionsOf(press))[0];
    expect(row).toMatchObject({
      theme: "bone",
      anchor: "intro",
      hidden: true,
      fields: { body: "A" },
    });
    await saveSection(alice, a.id, null, null, {
      fields: { heading: "In the news", body: "Words" },
      anchor: "",
      theme: null,
      hidden: false,
    });
    row = (await sectionsOf(press))[0];
    expect(row).toMatchObject({
      theme: null,
      anchor: null,
      hidden: false,
      fields: { heading: "In the news", body: "Words" },
    });
    await expect(saveSection(alice, a.id, null, null, { type: "quote" })).rejects.toThrow(
      /kind can't change/,
    );
    // Naming its own kind is fine; a blank menu name is none.
    await saveSection(alice, a.id, null, null, { type: "text", nav_label: " " });
  });

  it("refuse everything the plan lists, in plain words", async () => {
    const [a] = await sectionsOf(press);
    const add = (section: object, page = press) => saveSection(alice, null, page, null, section);
    const change = (section: object) => saveSection(alice, a.id, null, null, section);
    const refused: [() => Promise<unknown>, RegExp][] = [
      [() => add({ type: "video" }), /isn't a kind of section we know/],
      [() => add({ fields: {} }), /isn't a kind of section we know/],
      [() => add({ type: "text", colour: "red" }), /We don't keep "colour"/],
      [() => add({ type: "text", theme: "teal" }), /indigo, marigold or bone/],
      [
        () => add({ type: "text", anchor: "Opening Hours" }),
        /An anchor starts with a small letter/,
      ],
      [() => add({ type: "text", anchor: "1st" }), /An anchor starts with a small letter/],
      [() => add({ type: "text", anchor: "intro-" + "x".repeat(40) }), /too long/],
      [() => add({ type: "text", nav_label: "n".repeat(121) }), /too long/],
      [() => add({ type: "text", hidden: "no" }), /yes or no/],
      [
        () => add({ type: "text", nav_label: "News" }),
        /Only sections on your home page can have a name in the menu/,
      ],
      [
        () => change({ nav_label: "News" }),
        /Only sections on your home page can have a name in the menu/,
      ],
      [
        () => add({ type: "text", fields: { subtitle: "x" } }),
        /The text section doesn't keep "subtitle"/,
      ],
      [
        () => add({ type: "text", fields: { body: "b".repeat(5001) } }),
        /words of the text section is too long/,
      ],
      [
        () => add({ type: "quote", fields: { text: "q".repeat(1001) } }),
        /quote of the quote section is too long/,
      ],
      [
        () =>
          add({ type: "button", fields: { button: { label: "Go", link: "javascript:alert(1)" } } }),
        /button's link in the button section should be/,
      ],
      [
        () =>
          add({ type: "text_photo", fields: { button: { label: "Go", link: "http://x.test" } } }),
        /should be a web address \(https/,
      ],
      [
        () =>
          add({
            type: "gallery",
            fields: { photos: Array.from({ length: 25 }, () => ({ photo_id: photoA })) },
          }),
        /at most 24 photos/,
      ],
      [
        () =>
          add({
            type: "faq",
            fields: { items: Array.from({ length: 31 }, () => ({ question: "Q", answer: "A" })) },
          }),
        /at most 30 questions/,
      ],
      // One classes section a page (§4.7): home has one already.
      // §4.8: a second classes section is welcome, but not on the first one's #classes.
      [() => add({ type: "classes" }, home), /already uses #classes/],
      [() => add({ type: "newsletter" }), /already has a newsletter section/],
      [() => add({ type: "hero" }, home), /Your home page already has an opening section/],
      [() => add({ type: "work" }, home), /Another section on your home page already uses #work/],
      [() => add({ type: "text", anchor: "about" }, home), /already uses #about/],
      [() => add({ type: "text", anchor: "news" }, home), /already uses #news/],
      [
        () => add({ type: "faq" }, home).then(() => add({ type: "faq" }, home)),
        /already uses #faq/,
      ],
      [
        () => change({ anchor: "news" }).then(() => add({ type: "text", anchor: "news" })),
        /already uses #news/,
      ],
      [() => change({ fields: { body: 5 } }), /should be words/],
      [
        () => add({ type: "text", anchor: "about" }, home),
        /already uses #about: give this one its own link name/,
      ],
    ];
    for (const [call, message] of refused) {
      await expect(call(), String(message)).rejects.toMatchObject({
        code: "22023",
        message: expect.stringMatching(message),
      });
    }
    // The faq added to home above (the first of the two) is still there; tidy up.
    const homeFaq = (await sectionsOf(home)).find((s) => s.type === "faq")!;
    await deleteSection(alice, homeFaq.id);
    await saveSection(alice, a.id, null, null, { anchor: null });

    // A second work section is fine with its own anchor.
    const work2 = await add({ type: "work", anchor: "rugs" }, home);
    await deleteSection(alice, work2);
  });

  it("refuse photos that aren't the workspace's", async () => {
    await expect(
      saveSection(alice, null, press, null, { type: "about", fields: { photo_id: photoB } }),
    ).rejects.toMatchObject({ code: "P0002" });
    await expect(
      saveSection(alice, null, press, null, {
        type: "gallery",
        fields: { photos: [{ photo_id: photoA }, { photo_id: photoB }] },
      }),
    ).rejects.toMatchObject({ code: "P0002" });
  });

  it("refuse pieces that aren't the workspace's, and keep ones already chosen", async () => {
    const pieceOf = async (tenant: string, position: number) =>
      (
        await db.query<{ id: string }>(
          "insert into public.website_pieces (tenant_id, position) values ($1, $2) returning id",
          [tenant, position],
        )
      ).rows[0].id;
    const mine = await pieceOf(tenantA, 900);
    const gone = await pieceOf(tenantA, 901);
    const theirs = await pieceOf(tenantB, 900);
    const nowhere = "00000000-0000-4000-8000-00000000abcd";

    for (const id of [theirs, nowhere]) {
      await expect(
        saveSection(alice, null, press, null, { type: "hero", fields: { piece_id: id } }),
      ).rejects.toMatchObject({
        code: "P0002",
        message: expect.stringMatching(/couldn't find that piece/),
      });
      await expect(
        saveSection(alice, null, press, null, {
          type: "work",
          anchor: "pieces-x",
          fields: { piece_ids: [mine, id] },
        }),
      ).rejects.toMatchObject({
        code: "P0002",
        message: expect.stringMatching(/couldn't find one of the pieces in the work section/),
      });
    }

    const hero = await saveSection(alice, null, press, null, {
      type: "hero",
      fields: { piece_id: mine },
    });
    const work = await saveSection(alice, null, press, null, {
      type: "work",
      anchor: "pieces-x",
      fields: { piece_ids: [mine, gone] },
    });
    // A piece taken off Pieces since doesn't stop the section changing.
    await db.query("delete from public.website_pieces where id = $1", [gone]);
    await saveSection(alice, work, null, null, {
      fields: { heading: "Rugs", piece_ids: [mine, gone] },
    });
    await saveSection(alice, work, null, null, { fields: { heading: "Rugs", piece_ids: [gone] } });
    // …but it can't be picked again once dropped, nor another workspace's added.
    await saveSection(alice, work, null, null, { fields: { piece_ids: [mine] } });
    await expect(
      saveSection(alice, work, null, null, { fields: { piece_ids: [mine, gone] } }),
    ).rejects.toMatchObject({ code: "P0002" });
    await expect(
      saveSection(alice, work, null, null, { fields: { piece_ids: [mine, theirs] } }),
    ).rejects.toMatchObject({ code: "P0002" });
    await expect(
      saveSection(alice, hero, null, null, { fields: { piece_id: theirs } }),
    ).rejects.toMatchObject({ code: "P0002" });

    await deleteSection(alice, hero);
    await deleteSection(alice, work);
    await db.query("delete from public.website_pieces where id = any($1)", [[mine, theirs]]);
  });

  it("are at most 30 a page", async () => {
    const { owner, tenant } = await freshSite("Long");
    await ensure(owner, tenant);
    const page = await savePage(owner, null, { slug: "long", title: "Long" }, tenant);
    for (let i = 0; i < 30; i += 1)
      await saveSection(
        owner,
        null,
        page,
        null,
        { type: "text", fields: { body: `${i}` } },
        tenant,
      );
    await expect(saveSection(owner, null, page, null, { type: "text" }, tenant)).rejects.toThrow(
      /at most 30 sections/,
    );
    const one = (await sectionsOf(page))[0].id;
    await expect(
      as(owner, "select public.website_duplicate_section($1, $2)", [tenant, one]),
    ).rejects.toThrow(/at most 30 sections/);
  });

  it("are copied just below, without anchor or menu name; never the one-only kinds", async () => {
    const homeSections = await sectionsOf(home);
    const about = homeSections.find((s) => s.type === "about")!;
    const copy = (
      await as<{ id: string }>(alice, "select public.website_duplicate_section($1, $2) as id", [
        tenantA,
        about.id,
      ])
    )[0].id;
    const after = await sectionsOf(home);
    const at = after.findIndex((s) => s.id === about.id);
    expect(after[at + 1]).toMatchObject({
      id: copy,
      type: "about",
      // #about is taken by the original, so the copy gets the next free one.
      anchor: "about-2",
      nav_label: null,
      fields: about.fields,
    });
    expect(after.map((s) => s.position)).toEqual(after.map((_, i) => i + 1));
    await deleteSection(alice, copy);

    // A classes section can be copied since §4.8 (website-classes-work.test.ts).
    for (const type of ["hero", "newsletter"]) {
      const id = homeSections.find((s) => s.type === type)!.id;
      await expect(
        as(alice, "select public.website_duplicate_section($1, $2)", [tenantA, id]),
      ).rejects.toMatchObject({ code: "22023", message: expect.stringMatching(/only one/) });
    }
  });

  it("take a new order only when it is exactly the page's, the opening section first", async () => {
    const ids = (await sectionsOf(home)).map((s) => s.id);
    const order = (list: string[], page = home) =>
      as(alice, "select public.website_order_sections($1, $2, $3::uuid[])", [tenantA, page, list]);
    await expect(order([ids[1], ids[0], ...ids.slice(2)])).rejects.toMatchObject({
      code: "22023",
      message: expect.stringMatching(/opening section stays at the top/),
    });
    await expect(order(ids.slice(1))).rejects.toThrow(/list of sections has changed/);
    await expect(order(ids, press)).rejects.toThrow(/list of sections has changed/);
    const swapped = [ids[0], ids[2], ids[1], ...ids.slice(3)];
    await order(swapped);
    expect((await sectionsOf(home)).map((s) => s.id)).toEqual(swapped);
    await order(ids);
  });
});

describe("the site's text", () => {
  it("keeps a footer note and the words on class pages (only §4.3's keys)", async () => {
    await saveText(alice, {
      footer_note: "Made in Philadelphia",
      labels: { book_button: "Book now", sold_out: "  ", class_eyebrow: null },
    });
    const { rows } = await db.query(
      "select footer_note, labels from public.website_text where tenant_id = $1",
      [tenantA],
    );
    expect(rows[0]).toEqual({
      footer_note: "Made in Philadelphia",
      labels: { book_button: "Book now" },
    });
    for (const [text, message] of [
      [{ footer_note: "f".repeat(201) }, /footer note is too long/],
      [
        { labels: { buy_button: "Buy" } },
        /We don't keep "buy_button" among the words on class pages/,
      ],
      [{ labels: { book_button: "b".repeat(301) } }, /too long/],
      [{ labels: { book_button: 3 } }, /should be words/],
      [{ labels: ["Book"] }, /words on class pages weren't in the shape/],
    ] as const) {
      await expect(saveText(alice, text), JSON.stringify(text)).rejects.toMatchObject({
        code: "22023",
        message: expect.stringMatching(message),
      });
    }
  });
});

describe("the draft revision", () => {
  it("moves on with every kind of change to pages and sections", async () => {
    const steps: [string, () => Promise<unknown>][] = [];
    let page = "";
    let section = "";
    let copy = "";
    steps.push([
      "add a page",
      async () => (page = await savePage(alice, null, { slug: "rev", title: "Rev" })),
    ]);
    steps.push(["change a page", () => savePage(alice, page, { title: "Revised" })]);
    steps.push([
      "order pages",
      async () => {
        const ids = (await pagesOf()).map((p) => p.id);
        await as(alice, "select public.website_order_pages($1, $2::uuid[])", [
          tenantA,
          [ids[0], ...ids.slice(1).reverse()],
        ]);
      },
    ]);
    steps.push([
      "add a section",
      async () => (section = await saveSection(alice, null, page, null, { type: "text" })),
    ]);
    steps.push([
      "change a section",
      () => saveSection(alice, section, null, null, { fields: { body: "x" } }),
    ]);
    steps.push([
      "copy a section",
      async () =>
        (copy = (
          await as<{ id: string }>(alice, "select public.website_duplicate_section($1, $2) as id", [
            tenantA,
            section,
          ])
        )[0].id),
    ]);
    steps.push([
      "order sections",
      () =>
        as(alice, "select public.website_order_sections($1, $2, $3::uuid[])", [
          tenantA,
          page,
          [copy, section],
        ]),
    ]);
    steps.push(["delete a section", () => deleteSection(alice, copy)]);
    steps.push(["change the footer note", () => saveText(alice, { footer_note: "Rev" })]);
    steps.push(["change the labels", () => saveText(alice, { labels: { sold_out: "Gone" } })]);
    steps.push(["delete a page", () => deletePage(alice, page)]);
    for (const [what, step] of steps) {
      const before = await revision();
      await step();
      expect(await revision(), what).toBeGreaterThan(before);
    }
  });
});

describe("publishing", () => {
  it("refuses a visible unfinished section, naming it, and takes a hidden one", async () => {
    await saveText(alice, { display_name: "Alice Rugs" });
    const press = (await pagesOf()).find((p) => p.slug === "press")!.id;
    const empty = await saveSection(alice, null, press, null, {
      type: "text",
      fields: { heading: "Soon" },
    });
    await expect(publish(alice)).rejects.toMatchObject({
      code: "22023",
      message: "The text section on Press needs its words before you publish",
    });
    expect((await status(alice)).published_version).toBe(0);

    const refusals: [object, string][] = [
      [
        { type: "gallery" },
        "The gallery section on Press needs at least one photo before you publish",
      ],
      [
        { type: "gallery", fields: { photos: [{ photo_id: photoA }, { alt: "x" }] } },
        "The gallery section on Press needs a photo in every place before you publish",
      ],
      [{ type: "quote" }, "The quote section on Press needs its words before you publish"],
      [
        { type: "faq" },
        "The questions section on Press needs at least one question before you publish",
      ],
      [
        { type: "faq", fields: { items: [{ question: "Q?" }] } },
        "The questions section on Press needs every question and its answer before you publish",
      ],
      [
        { type: "button" },
        "The button section on Press needs its button's words and link before you publish",
      ],
      [
        { type: "text_photo", fields: { body: "x" } },
        "The text and photo section on Press needs a photo before you publish",
      ],
      [
        { type: "hero", fields: { button: { label: "Go" } } },
        "The opening section on Press needs its button's words and link before you publish",
      ],
    ];
    await saveSection(alice, empty, null, null, { hidden: true });
    for (const [section, message] of refusals) {
      const id = await saveSection(alice, null, press, null, section);
      await expect(publish(alice), message).rejects.toMatchObject({ code: "22023", message });
      await deleteSection(alice, id);
    }
    const homeHero = (await sectionsOf((await pagesOf())[0].id))[0];
    await saveSection(alice, homeHero.id, null, null, { fields: { button: { link: "/" } } });
    await expect(publish(alice)).rejects.toThrow(
      "The opening section on your home page needs its button's words and link before you publish",
    );
    await saveSection(alice, homeHero.id, null, null, {
      fields: {
        heading: "Welcome",
        body: "Rugs by hand",
        button: { label: "See upcoming classes", link: "/#classes" },
      },
    });

    // Every unfinished section is hidden now: publish goes, without them.
    const r = await publish(alice);
    expect(r.version).toBe(1);
    const latest = (
      await service<{ c: { content: Snap } }>("select public.website_published_content($1) as c", [
        tenantA,
      ])
    )[0].c.content;
    const pressSections = latest.pages!.find((p) => p.slug === "press")!.sections;
    expect(pressSections.map((s) => s.type)).toEqual(["text"]);
  });
});

describe("the schema-2 snapshot", () => {
  it("has pages in header order with their visible, finished sections, photos resolved and fields spread", async () => {
    const { owner, tenant } = await freshSite("Shape");
    const pic = await photo(tenant);
    const pic2 = await photo(tenant);
    const piece = "6f1c2a3b-4d5e-4f60-8a71-92b3c4d5e6f7";
    await db.query(
      "insert into public.website_pieces (id, tenant_id, position, visible) values ($1, $2, 1, false)",
      [piece, tenant],
    );
    await saveText(
      owner,
      {
        display_name: "Shape Studio",
        tagline: "Shapes",
        intro: "Old intro",
        bio: "Old bio",
        footer_note: "See you soon",
        labels: { book_button: "Book now" },
      },
      tenant,
    );
    const home = await ensure(owner, tenant);
    const [hero, , work, about] = await sectionsOf(home);
    await saveSection(
      owner,
      hero.id,
      null,
      null,
      {
        theme: "marigold",
        fields: {
          heading: "Hi",
          body: "New intro",
          piece_id: piece,
          photo_id: pic,
          alt: "A rug",
          caption: "Wool",
        },
      },
      tenant,
    );
    await saveSection(
      owner,
      work.id,
      null,
      null,
      { fields: { piece_ids: [piece], show_count: false } },
      tenant,
    );
    await saveSection(
      owner,
      about.id,
      null,
      null,
      { fields: { body: "New bio", photo_id: pic2 } },
      tenant,
    );
    const studio = await savePage(
      owner,
      null,
      { slug: "studio", title: "Studio", in_nav: false, seo_title: "The studio" },
      tenant,
    );
    const faq = await savePage(
      owner,
      null,
      { slug: "faq", title: "FAQ", nav_label: "Help" },
      tenant,
    );
    await as(owner, "select public.website_order_pages($1, $2::uuid[])", [
      tenant,
      [home, faq, studio],
    ]);
    const gallery = await saveSection(
      owner,
      null,
      studio,
      null,
      {
        type: "gallery",
        anchor: "rugs",
        fields: {
          heading: "Rugs",
          photos: [{ photo_id: pic, alt: "One", caption: "First" }, { photo_id: pic2 }],
        },
      },
      tenant,
    );
    await saveSection(
      owner,
      null,
      studio,
      gallery,
      { type: "text", hidden: true, fields: { body: "Hidden" } },
      tenant,
    );
    await saveSection(owner, null, studio, gallery, { type: "quote", fields: {} }, tenant);
    const qa = await saveSection(
      owner,
      null,
      faq,
      null,
      { type: "faq", fields: { items: [{ question: "Parking?", answer: "Yes." }] } },
      tenant,
    );

    const s = await snapshot(tenant);
    const path = await photoPath(pic);
    const path2 = await photoPath(pic2);
    expect(Object.keys(s).sort()).toEqual([
      "class_extras",
      "labels",
      "pages",
      "piece_categories",
      "pieces",
      "schema",
      "site",
    ]);
    expect(s.schema).toBe(2);
    expect(s.site).toEqual({
      display_name: "Shape Studio",
      tagline: "Shapes",
      intro: "New intro",
      bio: "New bio",
      about_photo: { path: path2, width: 1200, height: 800 },
      instagram_url: "",
      contact_email: "",
      cancellation_policy: "",
      seo_title: "",
      seo_description: "",
      footer_note: "See you soon",
    });
    expect(s.labels).toEqual({
      class_eyebrow: null,
      class_about_heading: null,
      class_included_heading: null,
      class_bring_heading: null,
      class_policy_heading: null,
      book_button: "Book now",
      waitlist_button: null,
      waitlist_note: null,
      sold_out: null,
      eventbrite_note: null,
      not_found_text: null,
    });
    expect(s.pages!.map((p) => [p.slug, p.title, p.in_nav, p.nav_label])).toEqual([
      // Home is never listed (§4.1).
      ["", "Shape Studio", false, null],
      ["faq", "FAQ", true, "Help"],
      ["studio", "Studio", false, null],
    ]);
    const [homeOut, faqOut, studioOut] = s.pages!;
    expect(homeOut.sections[0]).toEqual({
      id: hero.id,
      type: "hero",
      theme: "marigold",
      anchor: null,
      nav_label: null,
      heading: "Hi",
      body: "New intro",
      button: null,
      piece_id: piece,
      photo: { path, width: 1200, height: 800 },
      alt: "A rug",
      caption: "Wool",
    });
    expect(homeOut.sections[1]).toEqual({
      id: expect.any(String),
      type: "classes",
      theme: null,
      anchor: null,
      nav_label: "Classes",
      heading: null,
      empty_text: null,
      layout: null,
      limit: null,
      button: null,
      class_type_ids: null,
    });
    expect(homeOut.sections[2]).toMatchObject({
      type: "work",
      piece_ids: [piece],
      show_count: false,
      heading: null,
    });
    expect(homeOut.sections[3]).toMatchObject({
      type: "about",
      body: "New bio",
      photo: { path: path2, width: 1200, height: 800 },
      alt: null,
    });
    expect(homeOut.sections[3]).not.toHaveProperty("photo_id");
    expect(faqOut).toEqual({
      id: faq,
      slug: "faq",
      title: "FAQ",
      in_nav: true,
      nav_label: "Help",
      seo_title: null,
      seo_description: null,
      sections: [
        {
          id: qa,
          type: "faq",
          theme: null,
          anchor: null,
          nav_label: null,
          heading: null,
          items: [{ question: "Parking?", answer: "Yes." }],
        },
      ],
    });
    // Hidden and unfinished sections are left out.
    expect(studioOut.sections).toEqual([
      {
        id: gallery,
        type: "gallery",
        theme: null,
        anchor: "rugs",
        nav_label: null,
        heading: "Rugs",
        photos: [
          { photo: { path, width: 1200, height: 800 }, alt: "One", caption: "First" },
          { photo: { path: path2, width: 1200, height: 800 }, alt: null, caption: null },
        ],
      },
    ]);
    expect(studioOut.seo_title).toBe("The studio");
  });

  it("sends a menu name only on home's sections", async () => {
    const { owner, tenant } = await freshSite("Menu");
    await saveText(owner, { display_name: "Menu" }, tenant);
    await ensure(owner, tenant);
    const other = await savePage(owner, null, { slug: "other", title: "Other" }, tenant);
    const words = await saveSection(
      owner,
      null,
      other,
      null,
      { type: "text", fields: { body: "Hi" } },
      tenant,
    );
    // Kept from before the rule (a save refuses it now).
    await db.query("update public.website_sections set nav_label = 'Stray' where id = $1", [words]);
    const s = await snapshot(tenant);
    expect(s.pages![1].sections[0]).toMatchObject({ id: words, nav_label: null });
    expect(s.pages![0].sections.map((x) => x.nav_label)).toEqual([
      null,
      "Classes",
      "Work",
      "About",
      "Newsletter",
    ]);
  });

  it("is exactly v1's answer for a workspace with no pages", async () => {
    const { owner, tenant } = await freshSite("Plain");
    await saveText(owner, { display_name: "Plain", footer_note: "Not sent yet" }, tenant);
    const s = await snapshot(tenant);
    expect(Object.keys(s).sort()).toEqual(["class_extras", "pieces", "site"]);
    expect(Object.keys(s.site).sort()).toEqual(
      [
        "about_photo",
        "bio",
        "cancellation_policy",
        "contact_email",
        "display_name",
        "instagram_url",
        "intro",
        "seo_description",
        "seo_title",
        "tagline",
      ].sort(),
    );
  });
});

describe("restore", () => {
  const versionContent = async (tenant: string, version: number) =>
    (
      await db.query<{ c: Snap & { _draft?: { pages: (SnapPage & Record<string, unknown>)[] } } }>(
        "select content as c from public.website_versions where tenant_id = $1 and version = $2",
        [tenant, version],
      )
    ).rows[0].c;
  const pageRow = async (id: string) =>
    (
      await db.query<{ slug: string; title: string; in_nav: boolean; position: number }>(
        "select slug, title, in_nav, position from public.website_pages where id = $1",
        [id],
      )
    ).rows[0];
  const showingOnly = (snap: Snap, ids: string[]) => ({
    ...snap,
    pages: snap.pages!.filter((p) => ids.includes(p.id as string)),
  });

  it("brings a version's pages and sections back by id, keeping what it didn't have, hidden", async () => {
    const { owner, tenant } = await freshSite("Back");
    const pic = await photo(tenant);
    await saveText(
      owner,
      { display_name: "Back", labels: { sold_out: "Gone" }, footer_note: "v1" },
      tenant,
    );
    const home = await ensure(owner, tenant);
    const press = await savePage(owner, null, { slug: "press", title: "Press" }, tenant);
    const text = await saveSection(
      owner,
      null,
      press,
      null,
      { type: "text", theme: "bone", anchor: "words", fields: { heading: "News", body: "Old" } },
      tenant,
    );
    const gallery = await saveSection(
      owner,
      null,
      press,
      text,
      { type: "gallery", fields: { photos: [{ photo_id: pic, alt: "A" }] } },
      tenant,
    );
    const v = (await publish(owner, tenant)).version;
    const published = await snapshot(tenant);

    // Change everything.
    await saveSection(owner, text, null, null, { fields: { body: "New" } }, tenant);
    await deleteSection(owner, gallery, tenant);
    await savePage(owner, press, { slug: "news", title: "News" }, tenant);
    const extra = await savePage(owner, null, { slug: "press", title: "Taken" }, tenant);
    const quote = await saveSection(
      owner,
      null,
      extra,
      null,
      { type: "quote", fields: { text: "Hi" } },
      tenant,
    );
    const laterOnHome = await saveSection(
      owner,
      null,
      home,
      null,
      { type: "text", fields: { body: "Added later" } },
      tenant,
    );
    await deletePage(owner, (await pagesOf(tenant)).find((p) => p.slug === "news")!.id, tenant);
    await saveText(owner, { labels: {}, footer_note: "" }, tenant);

    const r0 = await revision(tenant);
    await restore(owner, v, tenant);
    expect(await revision(tenant)).toBeGreaterThan(r0);
    // What the version had is back exactly; what it didn't have isn't shown.
    expect(showingOnly(await snapshot(tenant), [home, press])).toEqual(published);
    expect((await pagesOf(tenant)).map((p) => [p.id, p.slug])).toEqual([
      [home, ""],
      [press, "press"],
      // Added since: kept, on the first free address like its own.
      [extra, "press-2"],
    ]);
    expect(await pageRow(extra)).toMatchObject({ title: "Taken", in_nav: false, position: 3 });
    expect((await sectionsOf(press)).map((s) => [s.id, s.type, s.anchor, s.theme])).toEqual([
      [text, "text", "words", "bone"],
      [gallery, "gallery", null, null],
    ]);
    expect((await sectionsOf(press))[0].fields).toEqual({ heading: "News", body: "Old" });
    expect((await sectionsOf(press))[1].fields).toEqual({ photos: [{ photo_id: pic, alt: "A" }] });
    expect(await sectionsOf(extra)).toMatchObject([
      { id: quote, hidden: true, fields: { text: "Hi" } },
    ]);
    // A section added to a page the version had: kept, hidden, at the end.
    const homeNow = await sectionsOf(home);
    expect(homeNow.at(-1)).toMatchObject({ id: laterOnHome, hidden: true });
    expect(homeNow.filter((s) => !s.hidden).map((s) => s.type)).toEqual([
      "hero",
      "classes",
      "work",
      "about",
      "newsletter",
    ]);
    const { rows } = await db.query(
      "select footer_note, labels from public.website_text where tenant_id = $1",
      [tenant],
    );
    expect(rows[0]).toEqual({ footer_note: "v1", labels: { sold_out: "Gone" } });
    // Nothing was deleted, so publishing again carries everything.
    await publish(owner, tenant);
  });

  it("keeps the whole draft beside a version, and never serves it", async () => {
    const { owner, tenant } = await freshSite("Kept");
    await saveText(owner, { display_name: "Kept" }, tenant);
    const home = await ensure(owner, tenant);
    const hidden = await saveSection(
      owner,
      null,
      home,
      null,
      { type: "text", hidden: true, fields: { heading: "Not yet" } },
      tenant,
    );
    const v = (await publish(owner, tenant)).version;
    const content = await versionContent(tenant, v);
    const draftHome = content._draft!.pages[0];
    expect(draftHome).toMatchObject({ id: home, slug: "", position: 1, in_nav: true });
    expect(draftHome).not.toHaveProperty("tenant_id");
    const kept = (draftHome.sections as Record<string, unknown>[]).find((s) => s.id === hidden);
    expect(kept).toMatchObject({
      type: "text",
      hidden: true,
      page_id: home,
      fields: { heading: "Not yet" },
    });
    expect(Object.keys(kept!).sort()).toEqual(
      [
        "anchor",
        "created_at",
        "fields",
        "hidden",
        "id",
        "nav_label",
        "page_id",
        "position",
        "theme",
        "type",
        "updated_at",
      ].sort(),
    );
    // The answer has no key of ours; the snapshot never had one.
    const served = (
      await service<{ c: { content: Record<string, unknown> } }>(
        "select public.website_published_content($1) as c",
        [tenant],
      )
    )[0].c.content;
    expect(Object.keys(served).sort()).toEqual([
      "class_extras",
      "labels",
      "pages",
      "piece_categories",
      "pieces",
      "schema",
      "site",
    ]);
    expect(JSON.stringify(served)).not.toContain("Not yet");
    expect(served).toEqual(await snapshot(tenant));
    // Any key starting with "_" is left out, not only `_draft`.
    await db.query(
      `update public.website_versions set content = content || '{"_later": 1}'::jsonb
       where tenant_id = $1 and version = $2`,
      [tenant, v],
    );
    expect(
      (
        await service<{ c: { content: Record<string, unknown> } }>(
          "select public.website_published_content($1) as c",
          [tenant],
        )
      )[0].c.content,
    ).not.toHaveProperty("_later");
  });

  it("brings a hidden, unfinished section back from publish exactly as it was", async () => {
    const { owner, tenant } = await freshSite("Hidden");
    const pic = await photo(tenant);
    await saveText(owner, { display_name: "Hidden" }, tenant);
    const home = await ensure(owner, tenant);
    const studio = await savePage(owner, null, { slug: "studio", title: "Studio" }, tenant);
    const shown = await saveSection(
      owner,
      null,
      studio,
      null,
      { type: "text", fields: { body: "Shown" } },
      tenant,
    );
    const half = await saveSection(
      owner,
      null,
      studio,
      shown,
      {
        type: "text_photo",
        hidden: true,
        anchor: "half",
        theme: "marigold",
        fields: { heading: "Half done", photo_id: pic, photo_side: "left" },
      },
      tenant,
    );
    const quiet = await saveSection(
      owner,
      null,
      studio,
      half,
      { type: "quote", hidden: true, fields: { text: "Shh" } },
      tenant,
    );
    const before = await sectionsOf(studio);
    const v = (await publish(owner, tenant)).version;

    await deleteSection(owner, half, tenant);
    await deleteSection(owner, quiet, tenant);
    await deletePage(owner, studio, tenant);
    expect((await pagesOf(tenant)).map((p) => p.id)).toEqual([home]);

    await restore(owner, v, tenant);
    expect((await pagesOf(tenant)).map((p) => p.id)).toEqual([home, studio]);
    expect(await sectionsOf(studio)).toEqual(before);
    expect(await sectionsOf(studio)).toMatchObject([
      { id: shown, hidden: false },
      {
        id: half,
        hidden: true,
        anchor: "half",
        theme: "marigold",
        fields: { heading: "Half done", photo_id: pic, photo_side: "left" },
      },
      { id: quiet, hidden: true, fields: { text: "Shh" } },
    ]);
  });

  it("keeps a page added after the version, out of the menu, and a section it replaced, hidden", async () => {
    const { owner, tenant } = await freshSite("Later");
    await saveText(owner, { display_name: "Later" }, tenant);
    const home = await ensure(owner, tenant);
    const [hero, , work] = await sectionsOf(home);
    const v = (await publish(owner, tenant)).version;

    const faq = await savePage(owner, null, { slug: "faq", title: "FAQ" }, tenant);
    await saveSection(
      owner,
      null,
      faq,
      null,
      { type: "faq", fields: { items: [{ question: "Q?", answer: "A." }] } },
      tenant,
    );
    // A new opening section and work section in place of the version's.
    await deleteSection(owner, hero.id, tenant);
    await deleteSection(owner, work.id, tenant);
    const hero2 = await saveSection(
      owner,
      null,
      home,
      null,
      { type: "hero", fields: { body: "New" } },
      tenant,
    );
    const work2 = await saveSection(owner, null, home, hero2, { type: "work" }, tenant);

    await restore(owner, v, tenant);
    expect(await pageRow(faq)).toMatchObject({ slug: "faq", in_nav: false, position: 2 });
    expect((await sectionsOf(faq)).map((s) => s.hidden)).toEqual([true]);
    const homeNow = await sectionsOf(home);
    expect(homeNow[0].id).toBe(hero.id);
    expect(homeNow.slice(-2)).toMatchObject([
      { id: hero2, type: "hero", hidden: true },
      // #work is the version's work section's again: the kept one gets its own.
      { id: work2, type: "work", hidden: true, anchor: "work-2" },
    ]);
    const s = await snapshot(tenant);
    expect(s.pages!.map((p) => [p.slug, p.in_nav, p.sections.length])).toEqual([
      ["", false, 5],
      ["faq", false, 0],
    ]);

    // Sections can still be put in order (a hidden opening section anywhere),
    // and the kept one is shown again only once the other is hidden, at the top.
    const order = homeNow.map((s) => s.id);
    await as(owner, "select public.website_order_sections($1, $2, $3::uuid[])", [
      tenant,
      home,
      [order[0], order.at(-1), ...order.slice(1, -1)],
    ]);
    await expect(
      saveSection(owner, hero2, null, null, { hidden: false }, tenant),
    ).rejects.toMatchObject({
      code: "22023",
      message: "Your home page already shows an opening section: hide it before you show this one",
    });
    await saveSection(owner, hero.id, null, null, { hidden: true }, tenant);
    await saveSection(owner, hero2, null, null, { hidden: false }, tenant);
    expect((await sectionsOf(home))[0]).toMatchObject({ id: hero2, hidden: false, position: 1 });
    expect((await snapshot(tenant)).pages![0].sections[0]).toMatchObject({
      id: hero2,
      body: "New",
    });
  });

  it("shows a second classes section on a page (§4.8), never a second newsletter section", async () => {
    // One classes section a page since §4.7 (it was one a site); any number since §4.8.
    const { owner, tenant } = await freshSite("Once");
    await saveText(owner, { display_name: "Once" }, tenant);
    const home = await ensure(owner, tenant);
    const homeSections = await sectionsOf(home);
    const classes = homeSections.find((s) => s.type === "classes")!;
    const news = homeSections.find((s) => s.type === "newsletter")!;
    const v = (await publish(owner, tenant)).version;
    await deleteSection(owner, classes.id, tenant);
    await deleteSection(owner, news.id, tenant);
    const classes2 = await saveSection(owner, null, home, null, { type: "classes" }, tenant);
    const other = await savePage(owner, null, { slug: "learn", title: "Learn" }, tenant);
    const news2 = await saveSection(owner, null, other, null, { type: "newsletter" }, tenant);
    await restore(owner, v, tenant);
    expect((await sectionsOf(home)).find((s) => s.id === classes2)).toMatchObject({
      hidden: true,
    });
    expect((await sectionsOf(other))[0]).toMatchObject({ id: news2, hidden: true });
    await saveSection(owner, classes2, null, null, { hidden: false }, tenant);
    await expect(
      saveSection(owner, news2, null, null, { hidden: false }, tenant),
    ).rejects.toMatchObject({
      code: "22023",
      message: "Your site already shows a newsletter section: hide it before you show this one",
    });
  });

  it("restores what a version from before the draft was kept carries, deleting nothing", async () => {
    const { owner, tenant } = await freshSite("Before");
    await saveText(owner, { display_name: "Before" }, tenant);
    const home = await ensure(owner, tenant);
    const press = await savePage(owner, null, { slug: "press", title: "Press" }, tenant);
    const shown = await saveSection(
      owner,
      null,
      press,
      null,
      { type: "text", fields: { body: "Old words" } },
      tenant,
    );
    const hiddenThen = await saveSection(
      owner,
      null,
      press,
      shown,
      { type: "text", hidden: true, fields: { body: "Never shown" } },
      tenant,
    );
    const v = (await publish(owner, tenant)).version;
    // As a version published before `_draft` was kept.
    await db.query(
      "update public.website_versions set content = content - '_draft' where tenant_id = $1 and version = $2",
      [tenant, v],
    );
    const published = await snapshot(tenant);

    await saveSection(owner, shown, null, null, { fields: { body: "New words" } }, tenant);
    await saveSection(owner, hiddenThen, null, null, { hidden: false }, tenant);
    const added = await savePage(owner, null, { slug: "shop", title: "Shop" }, tenant);

    await restore(owner, v, tenant);
    expect(showingOnly(await snapshot(tenant), [home, press])).toEqual(published);
    expect((await pagesOf(tenant)).map((p) => p.id)).toEqual([home, press, added]);
    expect(await pageRow(added)).toMatchObject({ in_nav: false });
    expect(await sectionsOf(press)).toMatchObject([
      { id: shown, hidden: false, fields: { body: "Old words" } },
      // Not in the version (it was hidden then): kept, hidden.
      { id: hiddenThen, hidden: true, fields: { body: "Never shown" } },
    ]);
  });

  it("keeps every page and section for a schema-1 version, its words into home", async () => {
    const { owner, tenant } = await freshSite("Older");
    const pic = await photo(tenant);
    await saveText(
      owner,
      { display_name: "Older", intro: "First intro", bio: "First bio", about_photo_id: pic },
      tenant,
    );
    const v1 = (await publish(owner, tenant)).version;
    const v1Content = await versionContent(tenant, v1);
    expect(v1Content).not.toHaveProperty("pages");
    expect(v1Content).not.toHaveProperty("_draft");

    const home = await ensure(owner, tenant);
    const homeBefore = await sectionsOf(home);
    const [hero, , , about] = homeBefore;
    await saveSection(
      owner,
      hero.id,
      null,
      null,
      { fields: { heading: "Hello", body: "Later intro" } },
      tenant,
    );
    await saveSection(owner, about.id, null, null, { fields: { body: "Later bio" } }, tenant);
    const press = await savePage(owner, null, { slug: "press", title: "Press" }, tenant);
    const words = await saveSection(
      owner,
      null,
      press,
      null,
      { type: "text", fields: { body: "Press words" } },
      tenant,
    );
    await saveText(owner, { intro: "Later words" }, tenant);

    await restore(owner, v1, tenant);
    expect((await pagesOf(tenant)).map((p) => [p.id, p.slug, p.title])).toEqual([
      [home, "", "Older"],
      [press, "press", "Press"],
    ]);
    expect(await pageRow(press)).toMatchObject({ in_nav: true });
    const sections = await sectionsOf(home);
    expect(sections.map((s) => [s.id, s.type, s.hidden])).toEqual(
      homeBefore.map((s) => [s.id, s.type, false]),
    );
    // Only the words change: the heading set since stays.
    expect(sections[0].fields).toEqual({ heading: "Hello", body: "First intro" });
    expect(sections[3].fields).toEqual({ body: "First bio", photo_id: pic });
    expect(await sectionsOf(press)).toMatchObject([
      { id: words, hidden: false, fields: { body: "Press words" } },
    ]);
    const s = await snapshot(tenant);
    expect(s.site).toMatchObject({
      intro: "First intro",
      bio: "First bio",
      about_photo: v1Content.site.about_photo,
    });
  });

  it("leaves a workspace with no pages without pages", async () => {
    const { owner, tenant } = await freshSite("Still");
    await saveText(owner, { display_name: "Still" }, tenant);
    const v = (await publish(owner, tenant)).version;
    expect(await versionContent(tenant, v)).not.toHaveProperty("_draft");
    await restore(owner, v, tenant);
    expect(await pagesOf(tenant)).toEqual([]);
  });

  it("refuses to publish more than 20 pages", async () => {
    const { owner, tenant } = await freshSite("Crowded");
    await saveText(owner, { display_name: "Crowded" }, tenant);
    await ensure(owner, tenant);
    for (let i = 1; i < 20; i += 1) {
      await savePage(owner, null, { slug: `p${i}`, title: `P${i}` }, tenant);
    }
    const v = (await publish(owner, tenant)).version;
    // A restore can keep a page past the 20 (one added after a version had 20).
    const lastPage = (await pagesOf(tenant)).at(-1)!.id;
    await deletePage(owner, lastPage, tenant);
    const extra = await savePage(owner, null, { slug: "extra", title: "Extra" }, tenant);
    await restore(owner, v, tenant);
    expect(await pagesOf(tenant)).toHaveLength(21);
    await expect(publish(owner, tenant)).rejects.toMatchObject({
      code: "22023",
      message: "Your site can have at most 20 pages: delete one or more before you publish",
    });
    await deletePage(owner, extra, tenant);
    await publish(owner, tenant);
  });
});

describe("who can do what", () => {
  let homeA: string;
  let sectionA: string;

  const TEAM_CALLS: [string, (tenant: string) => unknown[]][] = [
    ["select public.website_ensure_pages($1)", (t) => [t]],
    ['select public.website_save_page($1, null, \'{"slug":"x","title":"X"}\')', (t) => [t]],
    ["select public.website_order_pages($1, '{}'::uuid[])", (t) => [t]],
    ["select * from public.website_status($1)", (t) => [t]],
  ];

  beforeAll(async () => {
    homeA = await ensure(alice);
    sectionA = (await sectionsOf(homeA))[1].id;
  });

  const idCalls = (): [string, unknown[]][] => [
    ['select public.website_save_page($1, $2, \'{"title":"X"}\')', [homeA]],
    ["select public.website_delete_page($1, $2)", [homeA]],
    ['select public.website_save_section($1, null, $2, null, \'{"type":"text"}\')', [homeA]],
    ["select public.website_save_section($1, $2, null, null, '{\"hidden\":true}')", [sectionA]],
    ["select public.website_duplicate_section($1, $2)", [sectionA]],
    ["select public.website_delete_section($1, $2)", [sectionA]],
    ["select public.website_order_sections($1, $2, '{}'::uuid[])", [homeA]],
  ];

  it("keeps both tables to their own workspace", async () => {
    for (const table of TABLES) {
      const rows = await as<{ tenant_id: string }>(bob, `select tenant_id from public.${table}`);
      expect(rows.length, `${table} has B's rows`).toBeGreaterThan(0);
      expect(
        rows.every((r) => r.tenant_id === tenantB),
        `${table} leaked`,
      ).toBe(true);
    }
  });

  it("refuses every function on another workspace, and another's ids from one's own", async () => {
    for (const [sql, params] of TEAM_CALLS) {
      await expect(as(bob, sql, params(tenantA)), sql).rejects.toMatchObject({ code: "42501" });
    }
    for (const [sql, rest] of idCalls()) {
      await expect(as(bob, sql, [tenantA, ...rest]), sql).rejects.toMatchObject({ code: "42501" });
      await expect(as(bob, sql, [tenantB, ...rest]), sql).rejects.toMatchObject({ code: "P0002" });
    }
    // Nothing of A's changed.
    expect((await pagesOf()).some((p) => p.id === homeA)).toBe(true);
    expect((await sectionsOf(homeA)).some((s) => s.id === sectionA && !s.hidden)).toBe(true);
    // Ordering one's own pages with another's id is "changed", never a reach.
    const homeB = await ensure(bob, tenantB);
    await expect(
      as(bob, "select public.website_order_pages($1, $2::uuid[])", [tenantB, [homeB, homeA]]),
    ).rejects.toThrow(/list of pages has changed/);
  });

  it("refuses signed-out callers everything", async () => {
    for (const [sql, params] of TEAM_CALLS) {
      await expect(anon(sql, params(tenantA)), sql).rejects.toMatchObject({ code: "42501" });
    }
    for (const [sql, rest] of idCalls()) {
      await expect(anon(sql, [tenantA, ...rest]), sql).rejects.toMatchObject({ code: "42501" });
    }
    for (const table of TABLES) {
      await expect(anon(`select 1 from public.${table}`), table).rejects.toMatchObject({
        code: "42501",
      });
    }
    for (const fn of [
      "private.website_section_fields($1, 'text', '{}')",
      "private.website_snapshot($1)",
    ]) {
      await expect(as(alice, `select ${fn}`, [tenantA]), fn).rejects.toMatchObject({
        code: "42501",
      });
    }
  });

  it("holds pages and sections for a member once tools per person is on", async () => {
    await as(alice, "select public.set_tools_per_person($1, true, $2::text[])", [
      tenantA,
      ["helpdesk"],
    ]);
    for (const table of TABLES) {
      expect(
        await as(carol, `select 1 from public.${table} where tenant_id = $1`, [tenantA]),
        table,
      ).toEqual([]);
    }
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
      (await as(carol, "select 1 from public.website_sections where tenant_id = $1", [tenantA]))
        .length,
    ).toBeGreaterThan(0);
    const id = await saveSection(carol, null, homeA, null, {
      type: "text",
      fields: { body: "From Carol" },
    });
    await deleteSection(carol, id);
    await as(alice, "select public.set_tools_per_person($1, false, '{}')", [tenantA]);
  });
});

describe("a workspace deleted", () => {
  it("takes its pages and sections with it", async () => {
    const { owner, tenant } = await freshSite("Gone");
    const home = await ensure(owner, tenant);
    await savePage(owner, null, { slug: "press", title: "Press" }, tenant);
    await saveSection(owner, null, home, null, { type: "text", fields: { body: "x" } }, tenant);
    await db.query("delete from public.tenants where id = $1", [tenant]);
    for (const table of TABLES) {
      const { rows } = await db.query(`select 1 from public.${table} where tenant_id = $1`, [
        tenant,
      ]);
      expect(rows, table).toEqual([]);
    }
  });
});
