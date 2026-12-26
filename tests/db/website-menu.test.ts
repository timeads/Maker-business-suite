import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import {
  MENU_WORDS,
  automaticMenu,
  countsProblem,
  shownCountsProblem,
} from "../../src/lib/website/menu";
import { asAnon, asUser, createTestDb, createUser } from "./harness";

/**
 * The header menu (docs/website-menu.md, the site's §4.6), held in the
 * database:
 *  - `website_menu_items`, the workspace's own, read only by people with the
 *    tool, written only through checked functions, every change moving the
 *    draft revision on; `website_text.own_menu` the switch;
 *  - what a save refuses, in plain words, and the limits (hidden items count);
 *  - "Arrange it myself" copying the automatic header once;
 *  - the snapshot's `menu` and everything it leaves out;
 *  - `_draft` and restore, which never delete an item.
 */

type User = { id: string; email: string };
type MenuChild = { id: string; label: string; link: string };
type MenuTop = { id: string; label: string; link: string | null; children: MenuChild[] };
type Snap = Record<string, unknown> & { menu?: MenuTop[] };
type Item = {
  id: string;
  parent_id: string | null;
  position: number;
  label: string;
  link: string | null;
  hidden: boolean;
};

let db: PGlite;
let alice: User; // owner of A
let carol: User; // member of A
let bob: User; // owner of B
let tenantA: string;
let tenantB: string;

const as = <T = Record<string, unknown>>(user: User, sql: string, params: unknown[] = []) =>
  asUser(db, user, async (tx) => (await tx.query<T>(sql, params)).rows);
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
  return { owner, tenant };
}

const saveText = (user: User, text: object, tenant: string) =>
  as(user, "select public.website_save_text($1, $2::jsonb)", [tenant, JSON.stringify(text)]);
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
const startMenu = (user: User, tenant: string) =>
  as(user, "select public.website_start_menu($1)", [tenant]);
const setOwn = (user: User, on: boolean | null, tenant: string) =>
  as(user, "select public.website_set_own_menu($1, $2)", [tenant, on]);
const saveItem = async (user: User, id: string | null, item: object, tenant: string) =>
  (
    await as<{ id: string }>(
      user,
      "select public.website_save_menu_item($1, $2, $3::jsonb) as id",
      [tenant, id, JSON.stringify(item)],
    )
  )[0].id;
const deleteItem = (user: User, id: string, tenant: string) =>
  as(user, "select public.website_delete_menu_item($1, $2)", [tenant, id]);
const orderMenu = (user: User, parent: string | null, ids: string[], tenant: string) =>
  as(user, "select public.website_order_menu($1, $2, $3::uuid[])", [tenant, parent, ids]);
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
    await db.query<{ d: Record<string, unknown> }>("select private.website_draft_copy($1) as d", [
      tenant,
    ])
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
const ownMenu = async (tenant: string) =>
  (
    await db.query<{ o: boolean }>(
      "select own_menu as o from public.website_text where tenant_id = $1",
      [tenant],
    )
  ).rows[0]?.o ?? false;
const itemsOf = async (tenant: string) =>
  (
    await db.query<Item>(
      `select m.id, m.parent_id, m.position, m.label, m.link, m.hidden
       from public.website_menu_items m
       left join public.website_menu_items p on p.id = m.parent_id
       where m.tenant_id = $1
       order by coalesce(p.position, m.position), m.parent_id is not null, m.position`,
      [tenant],
    )
  ).rows;
const refusal = (message: string | RegExp) => ({
  code: "22023",
  message: typeof message === "string" ? message : expect.stringMatching(message),
});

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

describe("the table", () => {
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
       where n.nspname = 'public' and c.relname = 'website_menu_items'`,
    );
    expect(rows).toEqual([{ rls: true, held: true, member: true, guard: true, bump: true }]);
  });

  it("keeps a submenu item under an item of its own workspace", async () => {
    const topB = await saveItem(bob, null, { label: "B", link: "/" }, tenantB);
    await expect(
      db.query(
        "insert into public.website_menu_items (tenant_id, parent_id, position, link) values ($1, $2, 1, '/')",
        [tenantA, topB],
      ),
    ).rejects.toMatchObject({ code: "23503" });
    await deleteItem(bob, topB, tenantB);
  });

  it("lets no client insert, update or delete, even with the tool", async () => {
    const id = await saveItem(alice, null, { label: "Mine", link: "/" }, tenantA);
    const attempts = [
      `insert into public.website_menu_items (tenant_id, position, label) values ('${tenantA}', 9, 'x')`,
      `update public.website_menu_items set label = 'Hacked' where id = '${id}'`,
      `delete from public.website_menu_items where id = '${id}'`,
      `update public.website_text set own_menu = true where tenant_id = '${tenantA}'`,
    ];
    for (const sql of attempts) {
      await expect(as(alice, sql), sql).rejects.toMatchObject({ code: "42501" });
    }
    await deleteItem(alice, id, tenantA);
  });
});

describe("saving an item", () => {
  it("adds at the end of its level, changes only the keys given, and keeps a blank name", async () => {
    const { owner, tenant } = await freshSite("Adds");
    const a = await saveItem(owner, null, { label: "Classes", link: "/#classes" }, tenant);
    const b = await saveItem(owner, null, { label: "About" }, tenant);
    const c = await saveItem(
      owner,
      null,
      { parent_id: b, label: "Her story", link: "/#about" },
      tenant,
    );
    const d = await saveItem(owner, null, { parent_id: b, label: "", link: "/press" }, tenant);
    expect(await itemsOf(tenant)).toEqual([
      { id: a, parent_id: null, position: 1, label: "Classes", link: "/#classes", hidden: false },
      { id: b, parent_id: null, position: 2, label: "About", link: null, hidden: false },
      { id: c, parent_id: b, position: 1, label: "Her story", link: "/#about", hidden: false },
      { id: d, parent_id: b, position: 2, label: "", link: "/press", hidden: false },
    ]);
    await saveItem(owner, a, { hidden: true }, tenant);
    await saveItem(owner, c, { label: "  Story  " }, tenant);
    // An empty link is no link.
    await saveItem(owner, a, { link: "" }, tenant);
    const items = await itemsOf(tenant);
    expect(items[0]).toMatchObject({ label: "Classes", link: null, hidden: true });
    expect(items[2]).toMatchObject({ label: "  Story  ", link: "/#about" });
  });

  it("moves between levels through parent_id", async () => {
    const { owner, tenant } = await freshSite("Moves");
    const a = await saveItem(owner, null, { label: "A", link: "/" }, tenant);
    const b = await saveItem(owner, null, { label: "B", link: "/b" }, tenant);
    const c = await saveItem(owner, null, { label: "C", link: "/c" }, tenant);
    const x = await saveItem(owner, null, { parent_id: c, label: "X", link: "/x" }, tenant);
    // b under a: last under a; the top renumbers.
    await saveItem(owner, b, { parent_id: a }, tenant);
    // x to the top: at the end.
    await saveItem(owner, x, { parent_id: null }, tenant);
    expect((await itemsOf(tenant)).map((i) => [i.label, i.parent_id, i.position])).toEqual([
      ["A", null, 1],
      ["B", a, 1],
      ["C", null, 2],
      ["X", null, 3],
    ]);
    // Handing back the same parent moves nothing.
    await saveItem(owner, a, { parent_id: null, label: "A2" }, tenant);
    expect((await itemsOf(tenant))[0]).toMatchObject({ label: "A2", position: 1 });
  });

  it("refuses everything the plan lists, in plain words", async () => {
    const { owner, tenant } = await freshSite("Refuse");
    const top = await saveItem(owner, null, { label: "Top", link: "/" }, tenant);
    const sub = await saveItem(owner, null, { parent_id: top, label: "Sub", link: "/s" }, tenant);
    const other = await saveItem(owner, null, { label: "Other", link: "/o" }, tenant);
    const cases: [string | null, object, ReturnType<typeof refusal>][] = [
      [
        null,
        { parent_id: sub, label: "Deep", link: "/d" },
        refusal(/can't have a submenu of its own/),
      ],
      [top, { parent_id: other }, refusal(/has a submenu, so it can't go inside another/)],
      [top, { parent_id: top }, refusal("An item can't go under itself")],
      [null, { label: "a".repeat(31), link: "/" }, refusal(MENU_WORDS.label)],
      [other, { label: "a".repeat(31) }, refusal(MENU_WORDS.label)],
      [null, { parent_id: top, label: "No link" }, refusal(MENU_WORDS.childLink)],
      [null, { parent_id: top, label: "Empty", link: "" }, refusal(MENU_WORDS.childLink)],
      [sub, { link: null }, refusal(MENU_WORDS.childLink)],
      [null, { label: "Bad", link: "http://example.com" }, refusal(MENU_WORDS.link)],
      [null, { label: "Bad", link: "/Press" }, refusal(MENU_WORDS.link)],
      [other, { link: "javascript:alert(1)" }, refusal(MENU_WORDS.link)],
      [null, { label: "X", colour: "red" }, refusal(/We don't keep "colour"/)],
      [null, { label: 5 }, refusal(/should be words/)],
      [null, { label: "X", hidden: "yes" }, refusal(/should be yes or no/)],
      [null, { parent_id: "not-an-id", label: "X", link: "/" }, { code: "22023" } as never],
    ];
    const before = await itemsOf(tenant);
    for (const [id, item, expected] of cases) {
      await expect(saveItem(owner, id, item, tenant), JSON.stringify(item)).rejects.toMatchObject(
        expected,
      );
    }
    expect(await itemsOf(tenant)).toEqual(before);
    // A null link along the top is fine (it opens its submenu).
    await saveItem(owner, other, { link: null }, tenant);
    // 30 characters after trim, emoji counted as one each.
    await saveItem(owner, other, { label: ` ${"\u{1F9F6}".repeat(30)} ` }, tenant);
    await expect(
      saveItem(owner, other, { label: "\u{1F9F6}".repeat(31) }, tenant),
    ).rejects.toMatchObject(refusal(MENU_WORDS.label));
    // Unknown ids.
    await expect(
      saveItem(owner, "00000000-0000-4000-8000-000000000999", { label: "X" }, tenant),
    ).rejects.toMatchObject({ code: "P0002" });
    await expect(
      saveItem(
        owner,
        null,
        { parent_id: "00000000-0000-4000-8000-000000000999", label: "X", link: "/" },
        tenant,
      ),
    ).rejects.toMatchObject({ code: "P0002" });
  });

  it("refuses past the limits, hidden items counted", async () => {
    const { owner, tenant } = await freshSite("Limits");
    const tops: string[] = [];
    for (let i = 1; i <= 8; i += 1) {
      tops.push(await saveItem(owner, null, { label: `T${i}`, link: "/", hidden: i > 4 }, tenant));
    }
    await expect(saveItem(owner, null, { label: "T9", link: "/" }, tenant)).rejects.toMatchObject(
      refusal(MENU_WORDS.top),
    );
    for (let i = 1; i <= 10; i += 1) {
      await saveItem(
        owner,
        null,
        { parent_id: tops[0], label: `S${i}`, link: "/", hidden: true },
        tenant,
      );
    }
    await expect(
      saveItem(owner, null, { parent_id: tops[0], label: "S11", link: "/" }, tenant),
    ).rejects.toMatchObject(refusal(MENU_WORDS.perParent));
    // A move into a full submenu is refused too.
    const loose = await saveItem(
      owner,
      null,
      { parent_id: tops[1], label: "L", link: "/" },
      tenant,
    );
    await expect(saveItem(owner, loose, { parent_id: tops[0] }, tenant)).rejects.toMatchObject(
      refusal(MENU_WORDS.perParent),
    );
    // A move out to a full top is refused.
    await expect(saveItem(owner, loose, { parent_id: null }, tenant)).rejects.toMatchObject(
      refusal(MENU_WORDS.top),
    );
    // 8 + 10 + 1 = 19; fill to 40 under the others.
    let count = 19;
    for (let t = 1; t < 8 && count < 40; t += 1) {
      const already = t === 1 ? 1 : 0;
      for (let i = already; i < 10 && count < 40; i += 1) {
        await saveItem(owner, null, { parent_id: tops[t], label: `U${t}-${i}`, link: "/" }, tenant);
        count += 1;
      }
    }
    expect((await itemsOf(tenant)).length).toBe(40);
    await expect(
      saveItem(owner, null, { parent_id: tops[7], label: "41", link: "/" }, tenant),
    ).rejects.toMatchObject(refusal(MENU_WORDS.total));
  });
});

describe("deleting and ordering", () => {
  it("deletes an item with its submenu and renumbers its level", async () => {
    const { owner, tenant } = await freshSite("Deletes");
    const a = await saveItem(owner, null, { label: "A", link: "/" }, tenant);
    const b = await saveItem(owner, null, { label: "B" }, tenant);
    await saveItem(owner, null, { parent_id: b, label: "B1", link: "/" }, tenant);
    const c = await saveItem(owner, null, { label: "C", link: "/" }, tenant);
    await deleteItem(owner, b, tenant);
    expect((await itemsOf(tenant)).map((i) => [i.id, i.position])).toEqual([
      [a, 1],
      [c, 2],
    ]);
    await expect(deleteItem(owner, b, tenant)).rejects.toMatchObject({ code: "P0002" });
  });

  it("orders exactly one level's items", async () => {
    const { owner, tenant } = await freshSite("Orders");
    const a = await saveItem(owner, null, { label: "A", link: "/" }, tenant);
    const b = await saveItem(owner, null, { label: "B", link: "/" }, tenant);
    const b1 = await saveItem(owner, null, { parent_id: b, label: "B1", link: "/" }, tenant);
    const b2 = await saveItem(owner, null, { parent_id: b, label: "B2", link: "/" }, tenant);
    await orderMenu(owner, null, [b, a], tenant);
    await orderMenu(owner, b, [b2, b1], tenant);
    expect((await itemsOf(tenant)).map((i) => i.label)).toEqual(["B", "B2", "B1", "A"]);
    for (const [parent, ids] of [
      [null, [a]],
      [null, [a, b, b1]],
      [null, [a, a]],
      [b, [b1]],
      [b, [b1, a]],
    ] as [string | null, string[]][]) {
      await expect(
        orderMenu(owner, parent, ids, tenant),
        JSON.stringify(ids),
      ).rejects.toMatchObject(refusal("The menu has changed: reload the page and try again"));
    }
    await expect(
      orderMenu(owner, "00000000-0000-4000-8000-000000000999", [], tenant),
    ).rejects.toMatchObject({ code: "P0002" });
  });
});

describe("the revision", () => {
  it("moves on with every change to the menu and the switch", async () => {
    const { owner, tenant } = await freshSite("Revs");
    const steps: [string, () => Promise<unknown>][] = [];
    let id = "";
    let sub = "";
    steps.push([
      "add",
      async () => (id = await saveItem(owner, null, { label: "A", link: "/" }, tenant)),
    ]);
    steps.push([
      "add under",
      async () =>
        (sub = await saveItem(owner, null, { parent_id: id, label: "S", link: "/" }, tenant)),
    ]);
    steps.push(["change", () => saveItem(owner, id, { label: "B" }, tenant)]);
    steps.push(["order", () => orderMenu(owner, id, [sub], tenant)]);
    steps.push(["switch on", () => setOwn(owner, true, tenant)]);
    steps.push(["switch off", () => setOwn(owner, false, tenant)]);
    steps.push(["start", () => startMenu(owner, tenant)]);
    steps.push(["delete", () => deleteItem(owner, id, tenant)]);
    for (const [name, step] of steps) {
      const before = await revision(tenant);
      await step();
      if (name === "order") continue; // positions already as asked: nothing changed
      expect(await revision(tenant), name).toBeGreaterThan(before);
    }
  });
});

describe("arrange it myself", () => {
  it("copies the automatic header once, then only switches the menu on", async () => {
    const { owner, tenant } = await freshSite("Starts");
    await saveText(owner, { display_name: "Starts" }, tenant);
    const home = await ensure(owner, tenant);
    // Classes, Work, About, Newsletter (§4.4). Give work its own anchor, hide
    // newsletter, leave a text section unfinished with a menu name, and give
    // the about section a name over 30 characters.
    const { rows: secs } = await db.query<{ id: string; type: string }>(
      "select id, type from public.website_sections where page_id = $1 order by position",
      [home],
    );
    const of = (t: string) => secs.find((s) => s.type === t)!.id;
    await saveSection(owner, of("work"), null, { anchor: "rugs" }, tenant);
    await saveSection(owner, of("newsletter"), null, { hidden: true }, tenant);
    await saveSection(
      owner,
      of("about"),
      null,
      { nav_label: "About the studio and the maker herself" },
      tenant,
    );
    await saveSection(owner, null, home, { type: "text", nav_label: "Unfinished" }, tenant);
    await savePage(
      owner,
      null,
      { slug: "press", title: "Press", nav_label: "In the press" },
      tenant,
    );
    await savePage(owner, null, { slug: "faq", title: "Questions" }, tenant);
    await savePage(owner, null, { slug: "secret", title: "Secret", in_nav: false }, tenant);

    expect(await ownMenu(tenant)).toBe(false);
    await startMenu(owner, tenant);
    expect(await ownMenu(tenant)).toBe(true);
    const items = await itemsOf(tenant);
    expect(items.map((i) => [i.label, i.link, i.parent_id, i.position, i.hidden])).toEqual([
      ["Classes", "/#classes", null, 1, false],
      ["Work", "/#rugs", null, 2, false],
      ["About the studio and the maker", "/#about", null, 3, false],
      ["In the press", "/press", null, 4, false],
      ["Questions", "/faq", null, 5, false],
    ]);
    // The answer now carries them.
    expect((await snapshot(tenant)).menu?.map((m) => m.label)).toEqual(items.map((i) => i.label));

    // Off keeps the items; start again only switches back on.
    await setOwn(owner, false, tenant);
    expect(await snapshot(tenant)).not.toHaveProperty("menu");
    expect(await itemsOf(tenant)).toEqual(items);
    await saveItem(owner, items[4].id, { label: "FAQ" }, tenant);
    await startMenu(owner, tenant);
    expect(await ownMenu(tenant)).toBe(true);
    const again = await itemsOf(tenant);
    expect(again.map((i) => i.id)).toEqual(items.map((i) => i.id));
    expect(again[4].label).toBe("FAQ");
    // Switching on with set_own_menu works too.
    await setOwn(owner, false, tenant);
    await setOwn(owner, true, tenant);
    expect(await ownMenu(tenant)).toBe(true);
    await expect(setOwn(owner, null, tenant)).rejects.toMatchObject({ code: "22023" });
  });

  it("copies what automaticMenu, its TypeScript twin, makes from the same pages", async () => {
    const { owner, tenant } = await freshSite("Twin");
    const home = await ensure(owner, tenant);
    const { rows: secs } = await db.query<{ id: string; type: string }>(
      "select id, type from public.website_sections where page_id = $1 order by position",
      [home],
    );
    const of = (t: string) => secs.find((s) => s.type === t)!.id;
    await saveSection(owner, of("classes"), null, { nav_label: "  Upcoming  classes  " }, tenant);
    await saveSection(owner, of("work"), null, { hidden: true }, tenant);
    await saveSection(
      owner,
      of("about"),
      null,
      { nav_label: ` ${"\u{1F9F6}".repeat(28)} x y` },
      tenant,
    );
    // A finished text section with a menu name but no anchor of its own or
    // its kind's: skipped.
    await saveSection(
      owner,
      null,
      home,
      { type: "text", nav_label: "Story", fields: { body: "x" } },
      tenant,
    );
    // A finished one with an anchor: copied.
    await saveSection(
      owner,
      null,
      home,
      { type: "text", nav_label: "Studio", anchor: "studio", fields: { body: "x" } },
      tenant,
    );
    await savePage(owner, null, { slug: "press-kit", title: "Press" }, tenant);
    await savePage(
      owner,
      null,
      { slug: "shows", title: "Shows", nav_label: "  Where to see us  " },
      tenant,
    );
    await savePage(owner, null, { slug: "hidden", title: "Hidden", in_nav: false }, tenant);
    // A page whose title went missing (only a restore could leave one).
    await db.query(
      "update public.website_pages set title = '' where tenant_id = $1 and slug = 'press-kit'",
      [tenant],
    );

    const { rows: pages } = await db.query<{
      slug: string;
      title: string;
      in_nav: boolean;
      nav_label: string | null;
      sections: {
        type: string;
        anchor: string | null;
        nav_label: string | null;
        hidden: boolean;
        finished: boolean;
      }[];
    }>(
      `select p.slug, p.title, p.in_nav, p.nav_label,
              coalesce((select jsonb_agg(jsonb_build_object(
                         'type', s.type, 'anchor', s.anchor, 'nav_label', s.nav_label,
                         'hidden', s.hidden,
                         'finished', private.website_section_finished(s.type, s.fields))
                       order by s.position, s.created_at, s.id)
                       from public.website_sections s where s.page_id = p.id), '[]') as sections
       from public.website_pages p where p.tenant_id = $1
       order by (p.slug <> ''), p.position, p.created_at, p.id`,
      [tenant],
    );
    const expected = automaticMenu(pages);
    await startMenu(owner, tenant);
    const items = await itemsOf(tenant);
    expect(items.map((i) => ({ label: i.label, link: i.link }))).toEqual(
      expected.map((e) => ({ label: e.label, link: e.link })),
    );
    // A section added with no place given goes just below the opening one.
    expect(items.map((i) => i.label)).toEqual([
      "Studio",
      "Upcoming  classes",
      `${"\u{1F9F6}".repeat(28)} x`,
      "Newsletter",
      "Press kit",
      "Where to see us",
    ]);
  });

  it("copies at most 8 items", async () => {
    const { owner, tenant } = await freshSite("Many");
    await ensure(owner, tenant);
    for (let i = 1; i <= 6; i += 1) {
      await savePage(owner, null, { slug: `p${i}`, title: `P${i}` }, tenant);
    }
    await startMenu(owner, tenant);
    expect((await itemsOf(tenant)).map((i) => i.label)).toEqual([
      "Classes",
      "Work",
      "About",
      "Newsletter",
      "P1",
      "P2",
      "P3",
      "P4",
    ]);
  });

  it("on a workspace with no pages, only switches on", async () => {
    const { owner, tenant } = await freshSite("Bare");
    await startMenu(owner, tenant);
    expect(await itemsOf(tenant)).toEqual([]);
    expect(await ownMenu(tenant)).toBe(true);
    expect(await snapshot(tenant)).not.toHaveProperty("menu");
  });
});

describe("the snapshot's menu", () => {
  it("has the §4.6 shape and leaves out what isn't shown or finished", async () => {
    const { owner, tenant } = await freshSite("Shape");
    const classes = await saveItem(owner, null, { label: " Classes ", link: "/#classes" }, tenant);
    const about = await saveItem(owner, null, { label: "About" }, tenant);
    const story = await saveItem(
      owner,
      null,
      { parent_id: about, label: "Her story", link: "#about" },
      tenant,
    );
    const press = await saveItem(
      owner,
      null,
      { parent_id: about, label: "Press", link: "/press" },
      tenant,
    );
    await saveItem(
      owner,
      null,
      { parent_id: about, label: "Hidden child", link: "/x", hidden: true },
      tenant,
    );
    await saveItem(owner, null, { parent_id: about, label: "\u00a0 ", link: "/y" }, tenant);
    const shop = await saveItem(
      owner,
      null,
      { label: "Shop", link: "https://shop.example.com" },
      tenant,
    );
    // Left out along the top: hidden, blank, no link and no child left.
    const hiddenTop = await saveItem(
      owner,
      null,
      { label: "Hidden", link: "/", hidden: true },
      tenant,
    );
    await saveItem(owner, null, { parent_id: hiddenTop, label: "Under hidden", link: "/" }, tenant);
    const blankTop = await saveItem(owner, null, { label: "  ", link: "/" }, tenant);
    await saveItem(owner, null, { parent_id: blankTop, label: "Under blank", link: "/" }, tenant);
    await saveItem(owner, null, { label: "Empty heading" }, tenant);
    const onlyHidden = await saveItem(owner, null, { label: "Only hidden kids" }, tenant);
    await saveItem(
      owner,
      null,
      { parent_id: onlyHidden, label: "Gone", link: "/", hidden: true },
      tenant,
    );

    // No pages (a schema-1 answer): never a menu, even switched on; the
    // menu's links point at pages.
    await setOwn(owner, true, tenant);
    const one = await snapshot(tenant);
    expect(Object.keys(one).sort()).toEqual(["class_extras", "pieces", "site"]);
    await setOwn(owner, false, tenant);

    // With pages, off: no menu key at all.
    await ensure(owner, tenant);
    expect(await snapshot(tenant)).not.toHaveProperty("menu");
    await setOwn(owner, true, tenant);
    const snap = await snapshot(tenant);
    expect(snap.menu).toEqual([
      { id: classes, label: "Classes", link: "/#classes", children: [] },
      {
        id: about,
        label: "About",
        link: null,
        children: [
          { id: story, label: "Her story", link: "#about" },
          { id: press, label: "Press", link: "/press" },
        ],
      },
      { id: shop, label: "Shop", link: "https://shop.example.com", children: [] },
    ]);

    // Nothing left to show: no menu key.
    for (const id of [classes, about, shop]) await saveItem(owner, id, { hidden: true }, tenant);
    expect(await snapshot(tenant)).not.toHaveProperty("menu");
  });

  it("is in the published answer and in what the draft answer is made from", async () => {
    const { owner, tenant } = await freshSite("Pub");
    await saveText(owner, { display_name: "Pub" }, tenant);
    await ensure(owner, tenant);
    await startMenu(owner, tenant);
    const v = await publish(owner, tenant);
    const answer = await published(tenant);
    expect((answer.menu as MenuTop[]).map((m) => m.label)).toEqual([
      "Classes",
      "Work",
      "About",
      "Newsletter",
    ]);
    expect(answer).not.toHaveProperty("_draft");
    expect((await versionContent(tenant, v))._draft).toMatchObject({
      own_menu: true,
      menu_items: expect.any(Array),
    });
  });
});

describe("_draft", () => {
  it("keeps every item, hidden and unfinished ones too, items along the top first", async () => {
    const { owner, tenant } = await freshSite("Drafts");
    // No pages, no items, switch off: nothing kept, as before.
    expect(await draftCopy(tenant)).toEqual({});
    const a = await saveItem(owner, null, { label: "", hidden: true }, tenant);
    const b = await saveItem(owner, null, { label: "B", link: "/" }, tenant);
    const b1 = await saveItem(owner, null, { parent_id: b, label: "B1", link: "/" }, tenant);
    await orderMenu(owner, null, [b, a], tenant);
    const copy = (await draftCopy(tenant))._draft as Record<string, unknown> & {
      menu_items: Record<string, unknown>[];
    };
    // No pages: no pages key (a restore reads it as a schema-1 version). The
    // work categories, pieces' categories and class photos (§4.7) come along.
    expect(Object.keys(copy).sort()).toEqual([
      "class_extra_photos",
      "menu_items",
      "own_menu",
      "piece_categories",
      "piece_category_ids",
    ]);
    expect(copy.own_menu).toBe(false);
    expect(copy.menu_items.map((i) => i.id)).toEqual([b, a, b1]);
    expect(copy.menu_items[1]).toMatchObject({
      label: "",
      hidden: true,
      link: null,
      parent_id: null,
    });
    expect(copy.menu_items[0]).not.toHaveProperty("tenant_id");
    // With pages, beside them.
    await ensure(owner, tenant);
    expect(Object.keys((await draftCopy(tenant))._draft as object).sort()).toEqual([
      "class_extra_photos",
      "menu_items",
      "own_menu",
      "pages",
      "piece_categories",
      "piece_category_ids",
    ]);
  });
});

describe("restore", () => {
  it("with _draft: brings the items and the switch back exactly, by id, and keeps new ones hidden", async () => {
    const { owner, tenant } = await freshSite("Back");
    await saveText(owner, { display_name: "Back" }, tenant);
    await ensure(owner, tenant);
    const a = await saveItem(owner, null, { label: "A", link: "/" }, tenant);
    const b = await saveItem(owner, null, { label: "B" }, tenant);
    const b1 = await saveItem(owner, null, { parent_id: b, label: "B1", link: "/b1" }, tenant);
    const b2 = await saveItem(
      owner,
      null,
      { parent_id: b, label: "", link: "/b2", hidden: true },
      tenant,
    );
    await setOwn(owner, true, tenant);
    const v = await publish(owner, tenant);
    const then = await itemsOf(tenant);
    const snapThen = await snapshot(tenant);

    // Since: b1 deleted with... b deleted (b1 and b2 go too), a changed and
    // moved under a new item, new items added, the menu switched off.
    const c = await saveItem(owner, null, { label: "C", link: "/c" }, tenant);
    await deleteItem(owner, b, tenant);
    await saveItem(owner, a, { label: "A changed", parent_id: c }, tenant);
    const c1 = await saveItem(owner, null, { parent_id: c, label: "C1", link: "/c1" }, tenant);
    const d = await saveItem(owner, null, { label: "D", link: "/d" }, tenant);
    await setOwn(owner, false, tenant);

    const r0 = await revision(tenant);
    await restore(owner, v, tenant);
    expect(await revision(tenant)).toBeGreaterThan(r0);
    expect(await ownMenu(tenant)).toBe(true);
    const now = await itemsOf(tenant);
    // The version's items exactly, first at each level; the rest kept hidden
    // after them.
    expect(now.filter((i) => [a, b, b1, b2].includes(i.id))).toEqual(then);
    expect(now.map((i) => [i.id, i.parent_id, i.position, i.hidden])).toEqual([
      [a, null, 1, false],
      [b, null, 2, false],
      [b1, b, 1, false],
      [b2, b, 2, true],
      [c, null, 3, true],
      [c1, c, 1, true],
      [d, null, 4, true],
    ]);
    expect((await snapshot(tenant)).menu).toEqual(snapThen.menu);
  });

  it("keeps a new item under an item now in a submenu, along the top", async () => {
    const { owner, tenant } = await freshSite("Levels");
    await saveText(owner, { display_name: "Levels" }, tenant);
    const p = await saveItem(owner, null, { label: "P", link: "/" }, tenant);
    const x = await saveItem(owner, null, { parent_id: p, label: "X", link: "/x" }, tenant);
    const v = await publish(owner, tenant);
    // X to the top, with a child of its own.
    await saveItem(owner, x, { parent_id: null }, tenant);
    const y = await saveItem(owner, null, { parent_id: x, label: "Y", link: "/y" }, tenant);
    await restore(owner, v, tenant);
    expect((await itemsOf(tenant)).map((i) => [i.id, i.parent_id, i.hidden])).toEqual([
      [p, null, false],
      [x, p, false],
      [y, null, true],
    ]);
  });

  it("from a version without menu data: switches the menu off and keeps every item, hidden", async () => {
    const { owner, tenant } = await freshSite("Older");
    await saveText(owner, { display_name: "Older" }, tenant);
    await ensure(owner, tenant);
    const v2 = await publish(owner, tenant);
    // As a version published before the menu: `_draft` without menu data.
    await db.query(
      "update public.website_versions set content = jsonb_set(content, '{_draft}', (content -> '_draft') - 'menu_items' - 'own_menu') where tenant_id = $1 and version = $2",
      [tenant, v2],
    );
    expect((await versionContent(tenant, v2))._draft).not.toHaveProperty("menu_items");
    await startMenu(owner, tenant);
    const extra = await saveItem(
      owner,
      null,
      { parent_id: null, label: "Extra", link: "/" },
      tenant,
    );
    const before = await itemsOf(tenant);
    await restore(owner, v2, tenant);
    expect(await ownMenu(tenant)).toBe(false);
    const after = await itemsOf(tenant);
    expect(after.map((i) => [i.id, i.label, i.link, i.parent_id, i.hidden])).toEqual(
      before.map((i) => [i.id, i.label, i.link, i.parent_id, true]),
    );
    expect(after.some((i) => i.id === extra)).toBe(true);
    expect(await snapshot(tenant)).not.toHaveProperty("menu");

    // And a schema-1 version with no `_draft` at all.
    const { owner: o2, tenant: t2 } = await freshSite("Oldest");
    await saveText(o2, { display_name: "Oldest" }, t2);
    const v1 = await publish(o2, t2);
    expect(await versionContent(t2, v1)).not.toHaveProperty("_draft");
    const only = await saveItem(o2, null, { label: "Only", link: "/" }, t2);
    await setOwn(o2, true, t2);
    await restore(o2, v1, t2);
    expect(await ownMenu(t2)).toBe(false);
    expect(await itemsOf(t2)).toMatchObject([{ id: only, hidden: true }]);
  });

  it("brings back a workspace with no pages but its own menu", async () => {
    const { owner, tenant } = await freshSite("NoPages");
    await saveText(owner, { display_name: "NoPages" }, tenant);
    const a = await saveItem(owner, null, { label: "A", link: "/" }, tenant);
    await setOwn(owner, true, tenant);
    const v = await publish(owner, tenant);
    await deleteItem(owner, a, tenant);
    await setOwn(owner, false, tenant);
    await restore(owner, v, tenant);
    expect(await ownMenu(tenant)).toBe(true);
    expect(await itemsOf(tenant)).toMatchObject([{ id: a, label: "A", hidden: false }]);
    expect(
      (await db.query("select 1 from public.website_pages where tenant_id = $1", [tenant])).rows,
    ).toEqual([]);
  });
});

describe("a menu a restore left over the limits", () => {
  it("can still be renamed, relinked and hidden; an add or a move is refused; showing one again only while the shown ones fit", async () => {
    const { owner, tenant } = await freshSite("Over");
    await saveText(owner, { display_name: "Over" }, tenant);
    await ensure(owner, tenant);
    const tops: string[] = [];
    for (let i = 1; i <= 8; i += 1) {
      tops.push(await saveItem(owner, null, { label: `A${i}`, link: "/" }, tenant));
    }
    await setOwn(owner, true, tenant);
    const v = await publish(owner, tenant);
    // Since: five of them deleted and five new ones added in their place.
    for (const id of tops.slice(3)) await deleteItem(owner, id, tenant);
    const added: string[] = [];
    for (let i = 1; i <= 5; i += 1) {
      added.push(await saveItem(owner, null, { label: `B${i}`, link: "/" }, tenant));
    }
    await restore(owner, v, tenant);
    const rows = await itemsOf(tenant);
    expect(rows.filter((r) => r.parent_id === null)).toHaveLength(13);
    expect(rows.filter((r) => !r.hidden).map((r) => r.id)).toEqual(tops);
    expect(rows.filter((r) => r.hidden).map((r) => r.id)).toEqual(added);
    expect(countsProblem(rows)).toBe(MENU_WORDS.top);

    // A name, a link, hiding: never refused on the counts.
    await saveItem(owner, tops[0], { label: "Renamed" }, tenant);
    await saveItem(owner, tops[1], { link: "/#classes" }, tenant);
    await saveItem(owner, added[0], { label: "Kept", link: "https://example.com" }, tenant);
    await saveItem(owner, tops[2], { hidden: true }, tenant);
    // An add, or a move to another level, is held to every item, hidden ones counted.
    await expect(saveItem(owner, null, { label: "New", link: "/" }, tenant)).rejects.toMatchObject(
      refusal(MENU_WORDS.top),
    );
    await expect(
      saveItem(owner, null, { parent_id: tops[0], label: "Sub", link: "/" }, tenant),
    ).rejects.toMatchObject(refusal(MENU_WORDS.top));
    await expect(saveItem(owner, added[1], { parent_id: tops[0] }, tenant)).rejects.toMatchObject(
      refusal(MENU_WORDS.top),
    );
    // Shown again: 7 shown now, so one more fits; a ninth doesn't.
    await saveItem(owner, added[1], { hidden: false }, tenant);
    await expect(saveItem(owner, added[2], { hidden: false }, tenant)).rejects.toMatchObject(
      refusal(MENU_WORDS.shownTop),
    );
    // Showing it with a new name at once is refused just the same, and changes nothing.
    await expect(
      saveItem(owner, added[2], { hidden: false, label: "Changed" }, tenant),
    ).rejects.toMatchObject(refusal(MENU_WORDS.shownTop));
    const now = await itemsOf(tenant);
    expect(now.find((r) => r.id === added[2])).toMatchObject({ label: "B3", hidden: true });
    expect(now.find((r) => r.id === tops[0])).toMatchObject({ label: "Renamed" });
    expect(now.find((r) => r.id === tops[1])).toMatchObject({ link: "/#classes" });
    expect(shownCountsProblem(now)).toBeNull();
    // The TypeScript twins agree: within the shown limits, over the stored ones.
    expect(
      shownCountsProblem(now.map((r) => (r.id === added[2] ? { ...r, hidden: false } : r))),
    ).toBe(MENU_WORDS.shownTop);

    // Deleting hidden ones brings it back under: then an add goes through.
    for (const id of [...added.slice(2), tops[1], tops[2], added[0]])
      await deleteItem(owner, id, tenant);
    expect((await itemsOf(tenant)).filter((r) => r.parent_id === null)).toHaveLength(7);
    await saveItem(owner, null, { label: "New", link: "/" }, tenant);
  });

  it("holds a submenu shown again to the shown items under it", async () => {
    const { owner, tenant } = await freshSite("OverSub");
    await saveText(owner, { display_name: "OverSub" }, tenant);
    await ensure(owner, tenant);
    const top = await saveItem(owner, null, { label: "Top" }, tenant);
    const kids: string[] = [];
    for (let i = 1; i <= 10; i += 1) {
      kids.push(await saveItem(owner, null, { parent_id: top, label: `K${i}`, link: "/" }, tenant));
    }
    const v = await publish(owner, tenant);
    await deleteItem(owner, kids[9], tenant);
    const late = await saveItem(owner, null, { parent_id: top, label: "Late", link: "/" }, tenant);
    await restore(owner, v, tenant);
    // 11 under it, the new one hidden.
    expect((await itemsOf(tenant)).filter((r) => r.parent_id === top)).toHaveLength(11);
    await saveItem(owner, late, { label: "Late, renamed" }, tenant);
    await expect(saveItem(owner, late, { hidden: false }, tenant)).rejects.toMatchObject(
      refusal(MENU_WORDS.shownPerParent),
    );
    await saveItem(owner, kids[0], { hidden: true }, tenant);
    await saveItem(owner, late, { hidden: false }, tenant);
  });
});

describe("who can do what", () => {
  let itemA: string;

  const TEAM_CALLS: [string, (tenant: string) => unknown[]][] = [
    ["select public.website_start_menu($1)", (t) => [t]],
    ["select public.website_set_own_menu($1, true)", (t) => [t]],
    ['select public.website_save_menu_item($1, null, \'{"label":"X","link":"/"}\')', (t) => [t]],
    ["select public.website_order_menu($1, null, '{}'::uuid[])", (t) => [t]],
  ];
  const idCalls = (): [string, unknown[]][] => [
    ["select public.website_save_menu_item($1, $2, '{\"hidden\":true}')", [itemA]],
    [
      "select public.website_save_menu_item($1, null, $2)",
      [JSON.stringify({ parent_id: itemA, label: "X", link: "/" })],
    ],
    ["select public.website_delete_menu_item($1, $2)", [itemA]],
    ["select public.website_order_menu($1, $2, '{}'::uuid[])", [itemA]],
  ];

  beforeAll(async () => {
    itemA = await saveItem(alice, null, { label: "A's", link: "/" }, tenantA);
    await saveItem(bob, null, { label: "B's", link: "/" }, tenantB);
  });

  it("keeps the table to its own workspace", async () => {
    const rows = await as<{ tenant_id: string }>(
      bob,
      "select tenant_id from public.website_menu_items",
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
    expect(await itemsOf(tenantA)).toMatchObject([{ id: itemA, hidden: false }]);
    // Ordering one's own level with another's id is "changed", never a reach.
    const { rows } = await db.query<{ id: string }>(
      "select id from public.website_menu_items where tenant_id = $1",
      [tenantB],
    );
    await expect(orderMenu(bob, null, [...rows.map((r) => r.id), itemA], tenantB)).rejects.toThrow(
      /menu has changed/,
    );
  });

  it("refuses signed-out callers everything, and the rules to clients", async () => {
    for (const [sql, params] of TEAM_CALLS) {
      await expect(anon(sql, params(tenantA)), sql).rejects.toMatchObject({ code: "42501" });
    }
    for (const [sql, rest] of idCalls()) {
      await expect(anon(sql, [tenantA, ...rest]), sql).rejects.toMatchObject({ code: "42501" });
    }
    await expect(anon("select 1 from public.website_menu_items")).rejects.toMatchObject({
      code: "42501",
    });
    for (const fn of [
      "private.website_menu_item_ok(true, 'x', '/')",
      "private.website_menu_counts_ok($1)",
      "private.website_menu_json($1)",
      "private.website_menu_renumber($1)",
      "private.website_draft_copy($1)",
      "private.website_snapshot($1)",
    ]) {
      const params = fn.includes("$1") ? [tenantA] : [];
      await expect(as(alice, `select ${fn}`, params), fn).rejects.toMatchObject({ code: "42501" });
    }
  });

  it("holds the menu for a member without the tool once tools per person is on", async () => {
    await as(alice, "select public.set_tools_per_person($1, true, $2::text[])", [
      tenantA,
      ["helpdesk"],
    ]);
    expect(
      await as(carol, "select 1 from public.website_menu_items where tenant_id = $1", [tenantA]),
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
      (await as(carol, "select 1 from public.website_menu_items where tenant_id = $1", [tenantA]))
        .length,
    ).toBeGreaterThan(0);
    const id = await saveItem(carol, null, { label: "From Carol", link: "/" }, tenantA);
    await deleteItem(carol, id, tenantA);
    await as(alice, "select public.set_tools_per_person($1, false, '{}')", [tenantA]);
  });
});

describe("a workspace deleted", () => {
  it("takes its menu with it", async () => {
    const { owner, tenant } = await freshSite("Gone");
    const top = await saveItem(owner, null, { label: "Top" }, tenant);
    await saveItem(owner, null, { parent_id: top, label: "Sub", link: "/" }, tenant);
    await db.query("delete from public.tenants where id = $1", [tenant]);
    expect(
      (await db.query("select 1 from public.website_menu_items where tenant_id = $1", [tenant]))
        .rows,
    ).toEqual([]);
  });
});
