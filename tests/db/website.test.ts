import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { asAnon, asService, asUser, createTestDb, createUser } from "./harness";

/**
 * The Website tool (docs/website-tool.md), held in the database:
 *  - six tables, each the workspace's own, read and written only by people
 *    with the tool, and written only through checked functions;
 *  - the draft token's hash and the build hooks are never readable by clients;
 *  - publishing is one numbered snapshot, made all at once from the same SQL
 *    that serves the draft;
 *  - restore and a one-time import write the draft.
 */

type User = { id: string; email: string };

let db: PGlite;
let alice: User; // owner of A
let dan: User; // admin of A
let carol: User; // member of A
let bob: User; // owner of B
let tenantA: string;
let tenantB: string;
let serviceA: string; // active workshop "tufting-101"
let serviceOff: string; // inactive "old-class"
let serviceB: string;

const TABLES = [
  "website_sites",
  "website_photos",
  "website_text",
  "website_pieces",
  "website_class_extras",
  "website_versions",
];

const as = <T = Record<string, unknown>>(user: User, sql: string, params: unknown[] = []) =>
  asUser(db, user, async (tx) => (await tx.query<T>(sql, params)).rows);
const service = <T = Record<string, unknown>>(sql: string, params: unknown[] = []) =>
  asService(db, async (tx) => (await tx.query<T>(sql, params)).rows);
const anon = (sql: string, params: unknown[] = []) =>
  asAnon(db, async (tx) => (await tx.query(sql, params)).rows);

let photoSeq = 0;
function photoPath(tenant: string, ext: "jpg" | "png" = "jpg") {
  photoSeq += 1;
  return `${tenant}/00000000-0000-4000-8000-${String(photoSeq).padStart(12, "0")}.${ext}`;
}
async function photo(tenant: string, ext: "jpg" | "png" = "jpg"): Promise<string> {
  const rows = await service<{ id: string }>(
    "select public.website_register_photo($1, $2, $3, 1600, 2400, 300000, 'upload', null) as id",
    [tenant, photoPath(tenant, ext), ext === "jpg" ? "image/jpeg" : "image/png"],
  );
  return rows[0].id;
}

const saveText = (user: User, text: object, tenant = tenantA) =>
  as(user, "select public.website_save_text($1, $2::jsonb)", [tenant, JSON.stringify(text)]);
const savePiece = async (user: User, id: string | null, piece: object, tenant = tenantA) =>
  (
    await as<{ id: string }>(user, "select public.website_save_piece($1, $2, $3::jsonb) as id", [
      tenant,
      id,
      JSON.stringify(piece),
    ])
  )[0].id;
const publish = async (user: User, tenant = tenantA) =>
  (
    await as<{ r: { version: number; published_at: string } }>(
      user,
      "select public.website_publish($1) as r",
      [tenant],
    )
  )[0].r;
const status = async (user: User, tenant = tenantA) =>
  (await as<Record<string, unknown>>(user, "select * from public.website_status($1)", [tenant]))[0];
const revision = async () =>
  (
    await db.query<{ r: number }>(
      "select draft_revision as r from public.website_sites where tenant_id = $1",
      [tenantA],
    )
  ).rows[0]?.r ?? 0;
const pieces = async (tenant = tenantA) =>
  (
    await db.query<{ id: string; position: number; title: string; hero: boolean }>(
      "select id, position, title, hero from public.website_pieces where tenant_id = $1 order by position",
      [tenant],
    )
  ).rows;
const clearPieces = (tenant = tenantA) =>
  db.query("delete from public.website_pieces where tenant_id = $1", [tenant]);

async function tenantFor(owner: User, name: string): Promise<string> {
  return (
    await as<{ id: string }>(owner, "select id from public.create_tenant($1, 'UTC', 'USD')", [name])
  )[0].id;
}
async function serviceIn(tenant: string, slug: string, active = true): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    `insert into public.services (tenant_id, kind, name, slug, duration_minutes, capacity, active)
     values ($1, 'workshop', $2, $2, 120, 6, $3) returning id`,
    [tenant, slug, active],
  );
  return rows[0].id;
}

beforeAll(async () => {
  db = await createTestDb();
  alice = { id: await createUser(db, "alice@a.test"), email: "alice@a.test" };
  dan = { id: await createUser(db, "dan@a.test"), email: "dan@a.test" };
  carol = { id: await createUser(db, "carol@a.test"), email: "carol@a.test" };
  bob = { id: await createUser(db, "bob@b.test"), email: "bob@b.test" };
  tenantA = await tenantFor(alice, "Alice Rugs");
  tenantB = await tenantFor(bob, "Bob Pottery");
  for (const [user, role] of [
    [dan, "admin"],
    [carol, "member"],
  ] as const) {
    await db.query(
      "insert into public.memberships (tenant_id, user_id, role) values ($1, $2, $3::public.membership_role)",
      [tenantA, user.id, role],
    );
  }
  serviceA = await serviceIn(tenantA, "tufting-101");
  serviceOff = await serviceIn(tenantA, "old-class", false);
  serviceB = await serviceIn(tenantB, "wheel-throwing");
});

describe("a known tool", () => {
  it("is in every list of tools the database keeps", async () => {
    const { rows } = await db.query<{ table: string; def: string }>(
      `select conrelid::regclass::text as table, pg_get_constraintdef(oid) as def
       from pg_constraint
       where contype = 'c' and conrelid::regclass::text in ('member_tools', 'invites', 'tool_grants')
         and pg_get_constraintdef(oid) like '%shipping%'
       order by 1`,
    );
    expect(rows.map((r) => r.table)).toEqual(["invites", "member_tools", "tool_grants"]);
    for (const row of rows) expect(row.def, row.table).toContain("website");
    const { rows: fns } = await db.query<{ clean: string[]; choosable: string[]; tool: string }>(
      `select private.clean_member_tools(array['website', 'helpdesk']) as clean,
              private.choosable_modules() as choosable,
              private.config_tool('website') as tool`,
    );
    expect(fns[0]).toEqual({
      clean: ["helpdesk", "website"],
      choosable: ["helpdesk", "bookings", "social", "stock", "shipping", "website"],
      tool: "website",
    });
  });
});

describe("the tables", () => {
  it("each has RLS, the tool's restrictive read policy and its write guard", async () => {
    const { rows } = await db.query<{ t: string; rls: boolean; held: boolean; guard: boolean }>(
      `select c.relname as t, c.relrowsecurity as rls,
              exists (select 1 from pg_policies p where p.tablename = c.relname
                        and p.permissive = 'RESTRICTIVE' and p.cmd = 'SELECT'
                        and p.qual like '%website%') as held,
              exists (select 1 from pg_trigger tg where tg.tgrelid = c.oid
                        and tg.tgname = 'tool_write_guard') as guard
       from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relname = any($1) order by 1`,
      [TABLES],
    );
    expect(rows).toHaveLength(TABLES.length);
    for (const row of rows)
      expect([row.t, row.rls, row.held, row.guard]).toEqual([row.t, true, true, true]);
  });

  it("lets no client insert, update or delete, even with the tool", async () => {
    const id = await photo(tenantA);
    const attempts = [
      `insert into public.website_text (tenant_id, display_name) values ('${tenantA}', 'x')`,
      `insert into public.website_pieces (tenant_id, position) values ('${tenantA}', 1)`,
      `update public.website_sites set published_version = 99 where tenant_id = '${tenantA}'`,
      `delete from public.website_photos where id = '${id}'`,
      `insert into public.website_versions (tenant_id, version, content, from_revision) values ('${tenantA}', 1, '{}', 0)`,
    ];
    for (const sql of attempts) {
      await expect(as(alice, sql), sql).rejects.toMatchObject({ code: "42501" });
    }
  });

  it("is a public bucket for jpeg and png up to 5 MB", async () => {
    const { rows } = await db.query(
      "select public, file_size_limit, allowed_mime_types from storage.buckets where id = 'website'",
    );
    expect(rows).toEqual([
      { public: true, file_size_limit: 5242880, allowed_mime_types: ["image/jpeg", "image/png"] },
    ]);
  });
});

describe("photos", () => {
  it("are registered by the server only, once per path", async () => {
    const path = photoPath(tenantA);
    const call =
      "select public.website_register_photo($1, $2, 'image/jpeg', 100, 200, 1000, 'upload', null) as id";
    const first = await service<{ id: string }>(call, [tenantA, path]);
    const again = await service<{ id: string }>(call, [tenantA, path]);
    expect(again[0].id).toBe(first[0].id);
    await expect(as(alice, call, [tenantA, photoPath(tenantA)])).rejects.toMatchObject({
      code: "42501",
    });
    await expect(anon(call, [tenantA, photoPath(tenantA)])).rejects.toMatchObject({
      code: "42501",
    });
  });

  it("refuses a path outside the workspace's folder, a wrong kind or a size too big", async () => {
    const call =
      "select public.website_register_photo($1, $2, $3, $4, 100, 1000, 'upload', null) as id";
    for (const [path, type, width] of [
      [photoPath(tenantB), "image/jpeg", 100],
      [`${tenantA}/../x.jpg`, "image/jpeg", 100],
      [`${tenantA}/not-a-uuid.jpg`, "image/jpeg", 100],
      [photoPath(tenantA, "png"), "image/jpeg", 100],
      [photoPath(tenantA), "image/jpeg", 2401],
    ] as const) {
      await expect(service(call, [tenantA, path, type, width]), path).rejects.toMatchObject({
        code: "22023",
      });
    }
  });

  it("can't be used by another workspace", async () => {
    const mine = await photo(tenantA);
    await expect(savePiece(bob, null, { photo_id: mine }, tenantB)).rejects.toMatchObject({
      code: "P0002",
    });
    await expect(saveText(bob, { about_photo_id: mine }, tenantB)).rejects.toMatchObject({
      code: "P0002",
    });
  });
});

describe("the site's text", () => {
  it("changes only the keys given", async () => {
    await saveText(alice, { display_name: "Alice Rugs", tagline: "Hand tufted" });
    await saveText(carol, { bio: "First.\n\nSecond." });
    const { rows } = await db.query(
      "select display_name, tagline, bio, intro from public.website_text where tenant_id = $1",
      [tenantA],
    );
    expect(rows[0]).toEqual({
      display_name: "Alice Rugs",
      tagline: "Hand tufted",
      bio: "First.\n\nSecond.",
      intro: "",
    });
  });

  it("refuses unknown keys, non-https links, odd emails and words too long", async () => {
    for (const text of [
      { favourite_colour: "blue" },
      { instagram_url: "http://instagram.com/alice" },
      { instagram_url: "javascript:alert(1)" },
      { instagram_url: "https://user:pw@instagram.com/alice" },
      { contact_email: "not an email" },
      { display_name: "x".repeat(121) },
      { bio: 5 },
    ]) {
      await expect(saveText(alice, text), JSON.stringify(text)).rejects.toMatchObject({
        code: "22023",
      });
    }
    await saveText(alice, {
      instagram_url: "https://instagram.com/alice",
      contact_email: "hi@alice.test",
    });
    await saveText(alice, { instagram_url: "" });
    const { rows } = await db.query(
      "select instagram_url, contact_email from public.website_text where tenant_id = $1",
      [tenantA],
    );
    expect(rows[0]).toEqual({ instagram_url: "", contact_email: "hi@alice.test" });
  });
});

describe("pieces", () => {
  it("are added at the end, with one at the top of the page at most", async () => {
    await clearPieces();
    const one = await savePiece(alice, null, { title: "One", hero: true });
    const two = await savePiece(carol, null, { title: "Two" });
    const three = await savePiece(alice, null, { title: "Three", hero: true });
    expect((await pieces()).map((p) => [p.title, p.position, p.hero])).toEqual([
      ["One", 1, false],
      ["Two", 2, false],
      ["Three", 3, true],
    ]);
    await savePiece(alice, one, { hero: true });
    expect((await pieces()).filter((p) => p.hero).map((p) => p.id)).toEqual([one]);
    expect([two, three]).toHaveLength(2);
  });

  it("checks what is typed", async () => {
    const id = (await pieces())[0].id;
    for (const piece of [
      { year: 99 },
      { year: "twenty" },
      { size: 0 },
      { size: 100000 },
      { size: "big" },
      { size_label: "deep" },
      { hero: "yes" },
      { title: "x".repeat(201) },
      { colour: "red" },
    ]) {
      await expect(savePiece(alice, id, piece), JSON.stringify(piece)).rejects.toMatchObject({
        code: "22023",
      });
    }
    await savePiece(alice, id, { year: 2026, size: 14.5, size_label: "wide", materials: "Wool" });
    await savePiece(alice, id, { year: null, size: "" });
    const { rows } = await db.query(
      "select year, size, size_label, materials from public.website_pieces where id = $1",
      [id],
    );
    expect(rows[0]).toEqual({ year: null, size: null, size_label: "wide", materials: "Wool" });
    await expect(
      savePiece(alice, "00000000-0000-4000-8000-000000000999", { title: "x" }),
    ).rejects.toMatchObject({ code: "P0002" });
  });

  it("duplicate just after, never at the top of the page", async () => {
    const [one, two] = await pieces();
    const copy = (
      await as<{ id: string }>(alice, "select public.website_duplicate_piece($1, $2) as id", [
        tenantA,
        one.id,
      ])
    )[0].id;
    expect((await pieces()).map((p) => [p.id, p.position, p.hero])).toEqual([
      [one.id, 1, true],
      [copy, 2, false],
      [two.id, 3, false],
      [expect.any(String), 4, false],
    ]);
  });

  it("take a new order only when it is exactly the workspace's pieces", async () => {
    const ids = (await pieces()).map((p) => p.id);
    const order = (list: string[]) =>
      as(carol, "select public.website_order_pieces($1, $2::uuid[])", [tenantA, list]);
    await expect(order(ids.slice(1))).rejects.toMatchObject({ code: "22023" });
    await expect(order([...ids, ids[0]])).rejects.toMatchObject({ code: "22023" });
    const other = await savePiece(bob, null, { title: "B's" }, tenantB);
    await expect(order([...ids.slice(1), other])).rejects.toMatchObject({ code: "22023" });
    const reversed = [...ids].reverse();
    await order(reversed);
    expect((await pieces()).map((p) => p.id)).toEqual(reversed);
    expect((await pieces()).map((p) => p.position)).toEqual([1, 2, 3, 4]);
  });

  it("are deleted and the rest renumbered", async () => {
    const before = await pieces();
    await as(alice, "select public.website_delete_piece($1, $2)", [tenantA, before[1].id]);
    expect((await pieces()).map((p) => [p.id, p.position])).toEqual([
      [before[0].id, 1],
      [before[2].id, 2],
      [before[3].id, 3],
    ]);
    await expect(
      as(alice, "select public.website_delete_piece($1, $2)", [tenantA, before[1].id]),
    ).rejects.toMatchObject({ code: "P0002" });
  });
});

describe("class extras", () => {
  it("belong to the workspace's own classes", async () => {
    await as(carol, "select public.website_save_class_extra($1, $2, $3::jsonb)", [
      tenantA,
      serviceA,
      JSON.stringify({ summary: "Learn to tuft" }),
    ]);
    await as(carol, "select public.website_save_class_extra($1, $2, $3::jsonb)", [
      tenantA,
      serviceA,
      JSON.stringify({ what_to_bring: "Nothing" }),
    ]);
    const { rows } = await db.query(
      "select summary, what_to_bring from public.website_class_extras where service_id = $1",
      [serviceA],
    );
    expect(rows).toEqual([{ summary: "Learn to tuft", what_to_bring: "Nothing" }]);
    await expect(
      as(alice, 'select public.website_save_class_extra($1, $2, \'{"summary":"x"}\')', [
        tenantA,
        serviceB,
      ]),
    ).rejects.toMatchObject({ code: "P0002" });
  });
});

describe("the draft revision", () => {
  it("moves on with every kind of change to the draft", async () => {
    const steps: [string, () => Promise<unknown>][] = [
      ["text", () => saveText(alice, { intro: "Hello" })],
      ["add", () => savePiece(alice, null, { title: "New" })],
      ["change", async () => savePiece(alice, (await pieces())[0].id, { alt: "A rug" })],
      [
        "duplicate",
        async () =>
          as(alice, "select public.website_duplicate_piece($1, $2)", [
            tenantA,
            (await pieces())[0].id,
          ]),
      ],
      [
        "order",
        async () =>
          as(alice, "select public.website_order_pieces($1, $2::uuid[])", [
            tenantA,
            (await pieces()).map((p) => p.id).reverse(),
          ]),
      ],
      [
        "delete",
        async () =>
          as(alice, "select public.website_delete_piece($1, $2)", [
            tenantA,
            (await pieces())[0].id,
          ]),
      ],
      [
        "class extra",
        () =>
          as(alice, 'select public.website_save_class_extra($1, $2, \'{"summary":"Hi"}\')', [
            tenantA,
            serviceA,
          ]),
      ],
    ];
    for (const [name, step] of steps) {
      const before = await revision();
      await step();
      expect(await revision(), name).toBeGreaterThan(before);
    }
  });
});

describe("publishing", () => {
  it("refuses a blank name or a piece on the site without a title or photo, and changes nothing", async () => {
    await clearPieces();
    await saveText(alice, { display_name: "  " });
    await expect(publish(alice)).rejects.toMatchObject({ code: "22023" });
    await saveText(alice, { display_name: "Alice Rugs" });
    const pic = await photo(tenantA);
    await savePiece(alice, null, { title: "Fine", photo_id: pic });
    const untitled = await savePiece(alice, null, { title: " ", photo_id: pic });
    await expect(publish(alice)).rejects.toThrow(/Piece 2 on the site needs a title/);
    await savePiece(alice, untitled, { title: "Now titled", photo_id: null });
    await expect(publish(alice)).rejects.toThrow(/needs a photo/);
    // Hidden pieces don't count.
    await savePiece(alice, untitled, { visible: false });
    const { rows } = await db.query<{ n: number }>(
      "select count(*)::int as n from public.website_versions where tenant_id = $1",
      [tenantA],
    );
    expect(rows[0].n).toBe(0);
    expect(await status(alice)).toMatchObject({ published_version: 0, has_unpublished: true });
  });

  it("numbers versions per workspace, from the draft as it stands", async () => {
    const first = await publish(carol);
    expect(first.version).toBe(1);
    expect(await status(alice)).toMatchObject({
      published_version: 1,
      has_unpublished: false,
      piece_count: 2,
    });
    await saveText(alice, { tagline: "Rugs and more" });
    expect(await status(alice)).toMatchObject({ has_unpublished: true });
    expect((await publish(alice)).version).toBe(2);
    await saveText(bob, { display_name: "Bob Pottery" }, tenantB);
    const bobPiece = (await pieces(tenantB))[0].id;
    await savePiece(bob, bobPiece, { photo_id: await photo(tenantB) }, tenantB);
    await as(bob, 'select public.website_save_class_extra($1, $2, \'{"summary":"Clay"}\')', [
      tenantB,
      serviceB,
    ]);
    expect((await publish(bob, tenantB)).version).toBe(1);

    const { rows } = await db.query<{
      version: number;
      from_revision: number;
      published_by: string;
    }>(
      "select version, from_revision, published_by from public.website_versions where tenant_id = $1 order by version",
      [tenantA],
    );
    expect(rows.map((r) => r.version)).toEqual([1, 2]);
    expect(rows[0].published_by).toBe(carol.id);
    const site = await db.query<{ published_revision: number; draft_revision: number }>(
      "select published_revision, draft_revision from public.website_sites where tenant_id = $1",
      [tenantA],
    );
    expect(site.rows[0].published_revision).toBe(site.rows[0].draft_revision);
  });

  it("keeps the snapshot in storage terms: visible pieces in order, active classes with something filled in", async () => {
    const latest = (
      await service<{ c: { version: number; content: Record<string, unknown> } }>(
        "select public.website_published_content($1) as c",
        [tenantA],
      )
    )[0].c;
    expect(latest.version).toBe(2);
    const content = latest.content as {
      site: Record<string, unknown>;
      pieces: Record<string, unknown>[];
      class_extras: Record<string, unknown>[];
    };
    expect(Object.keys(content).sort()).toEqual(["class_extras", "pieces", "site"]);
    expect(content.site).toEqual({
      display_name: "Alice Rugs",
      tagline: "Rugs and more",
      intro: "Hello",
      bio: "First.\n\nSecond.",
      about_photo: null,
      instagram_url: "",
      contact_email: "hi@alice.test",
      cancellation_policy: "",
      seo_title: "",
      seo_description: "",
    });
    expect(content.pieces).toHaveLength(1);
    expect(content.pieces[0]).toEqual({
      id: expect.any(String),
      title: "Fine",
      photo: {
        path: expect.stringMatching(new RegExp(`^${tenantA}/.+\\.jpg$`)),
        width: 1600,
        height: 2400,
      },
      alt: "",
      year: null,
      size: null,
      size_label: "tall",
      materials: "",
      hero: false,
    });
    expect(content.class_extras).toEqual([
      {
        service: "tufting-101",
        photo: null,
        summary: "Hi",
        whats_included: "",
        what_to_bring: "Nothing",
      },
    ]);
  });

  it("leaves out inactive classes and empty extras", async () => {
    await as(alice, 'select public.website_save_class_extra($1, $2, \'{"summary":"Old"}\')', [
      tenantA,
      serviceOff,
    ]);
    const other = await serviceIn(tenantA, "empty-class");
    await as(alice, 'select public.website_save_class_extra($1, $2, \'{"summary":"  "}\')', [
      tenantA,
      other,
    ]);
    const snap = (
      await db.query<{ s: { class_extras: { service: string }[] } }>(
        "select private.website_snapshot($1) as s",
        [tenantA],
      )
    ).rows[0].s;
    expect(snap.class_extras.map((e) => e.service)).toEqual(["tufting-101"]);
  });

  it("answers null for a workspace that never published", async () => {
    const other = await createUser(db, "carl@c.test");
    const tenantC = await tenantFor({ id: other, email: "carl@c.test" }, "Carl");
    expect(
      (
        await service<{ c: unknown }>("select public.website_published_content($1) as c", [tenantC])
      )[0].c,
    ).toBeNull();
  });
});

describe("preview and hooks", () => {
  it("notes the revision Preview was pressed for", async () => {
    const r = (
      await as<{ r: number }>(carol, "select public.website_request_preview($1) as r", [tenantA])
    )[0].r;
    expect(r).toBe(await revision());
    expect(await status(carol)).toMatchObject({ preview_revision: r });
  });

  it("notes how a build hook went", async () => {
    await as(carol, "select public.website_note_hook($1, 'publish', false, 'Timed out')", [
      tenantA,
    ]);
    expect(await status(carol)).toMatchObject({
      last_hook_kind: "publish",
      last_hook_ok: false,
      last_hook_error: "Timed out",
    });
    await expect(
      as(carol, "select public.website_note_hook($1, 'deploy', true, null)", [tenantA]),
    ).rejects.toMatchObject({ code: "22023" });
  });

  it("keeps the hooks in Vault, set by owners and admins, read back only by the server", async () => {
    const setHook = (user: User, kind: string, url: string | null) =>
      as(user, "select public.website_set_hook($1, $2, $3)", [tenantA, kind, url]);
    await expect(setHook(carol, "publish", "https://hooks.example/abc")).rejects.toMatchObject({
      code: "42501",
    });
    await expect(setHook(alice, "publish", "http://hooks.example/abc")).rejects.toMatchObject({
      code: "22023",
    });
    await expect(setHook(alice, "deploy", "https://hooks.example/abc")).rejects.toMatchObject({
      code: "22023",
    });
    await setHook(alice, "publish", "https://hooks.example/abc");
    await setHook(dan, "preview", "https://hooks.example/preview");
    await setHook(dan, "publish", "https://hooks.example/new");
    const url = (kind: string, tenant = tenantA) =>
      service<{ u: string | null }>("select public.website_hook_url($1, $2) as u", [tenant, kind]);
    expect((await url("publish"))[0].u).toBe("https://hooks.example/new");
    expect((await url("preview"))[0].u).toBe("https://hooks.example/preview");
    expect((await url("publish", tenantB))[0].u).toBeNull();
    expect(await status(carol)).toMatchObject({ publish_hook_set: true, preview_hook_set: true });

    await expect(
      as(alice, "select public.website_hook_url($1, 'publish')", [tenantA]),
    ).rejects.toMatchObject({ code: "42501" });
    await expect(
      anon("select public.website_hook_url($1, 'publish')", [tenantA]),
    ).rejects.toMatchObject({ code: "42501" });
    await expect(as(alice, "select * from vault.decrypted_secrets")).rejects.toThrow();
    await expect(as(alice, "select * from vault.secrets")).rejects.toThrow();

    await setHook(alice, "preview", "");
    expect((await url("preview"))[0].u).toBeNull();
    expect(await status(carol)).toMatchObject({ preview_hook_set: false });
  });

  it("saves the addresses, https only, owners and admins only", async () => {
    const save = (user: User, live: string | null, preview: string | null) =>
      as(user, "select public.website_save_addresses($1, $2, $3)", [tenantA, live, preview]);
    await expect(save(carol, "https://alice.test", null)).rejects.toMatchObject({ code: "42501" });
    for (const bad of [
      "http://alice.test",
      "https://",
      "https://a b.test",
      "https://me@alice.test",
    ]) {
      await expect(save(alice, bad, null), bad).rejects.toMatchObject({ code: "22023" });
    }
    await expect(save(alice, `https://alice.test/${"x".repeat(300)}`, null)).rejects.toMatchObject({
      code: "22023",
    });
    await save(dan, "https://alice.test", "https://preview.alice.test/");
    expect(await status(carol)).toMatchObject({
      live_url: "https://alice.test",
      preview_url: "https://preview.alice.test/",
    });
    await save(alice, "https://alice.test", null);
    expect(await status(carol)).toMatchObject({ preview_url: null });
  });
});

describe("the draft token", () => {
  const HASH = "a".repeat(64);

  it("is kept as a hash that no client can read", async () => {
    const set = (user: User, hash: string) =>
      as(user, "select public.website_set_draft_token_hash($1, $2)", [tenantA, hash]);
    await expect(set(carol, HASH)).rejects.toMatchObject({ code: "42501" });
    await expect(set(alice, "A".repeat(64))).rejects.toMatchObject({ code: "22023" });
    await expect(set(alice, "abc")).rejects.toMatchObject({ code: "22023" });
    await set(alice, HASH);
    for (const user of [alice, carol]) {
      await expect(
        as(user, "select draft_token_hash from public.website_sites"),
      ).rejects.toMatchObject({ code: "42501" });
      await expect(as(user, "select * from public.website_sites")).rejects.toMatchObject({
        code: "42501",
      });
    }
    expect(await status(carol)).toMatchObject({ has_draft_token: true });
    expect(
      await as(carol, "select draft_revision, published_version from public.website_sites"),
    ).toHaveLength(1);
  });

  it("opens the draft only with the right hash, through the server", async () => {
    const draft = (hash: string | null, tenant = tenantA) =>
      service<{
        d: {
          version: number;
          draft_revision: number;
          published_at: string | null;
          content: unknown;
        } | null;
      }>("select public.website_draft_content($1, $2) as d", [tenant, hash]);
    expect((await draft("b".repeat(64)))[0].d).toBeNull();
    expect((await draft(null))[0].d).toBeNull();
    expect((await draft(HASH, tenantB))[0].d).toBeNull();
    const d = (await draft(HASH))[0].d!;
    expect(d.version).toBe(2);
    expect(d.draft_revision).toBe(await revision());
    // When the latest version went out.
    const latest = (
      await db.query<{ at: string }>(
        "select published_at as at from public.website_versions where tenant_id = $1 order by version desc limit 1",
        [tenantA],
      )
    ).rows[0].at;
    expect(new Date(d.published_at!).getTime()).toBe(new Date(latest).getTime());
    expect(d.content).toEqual(
      (await db.query<{ s: unknown }>("select private.website_snapshot($1) as s", [tenantA]))
        .rows[0].s,
    );
    // Nothing published yet: no time, version 0.
    const erin = { id: await createUser(db, "erin@e.test"), email: "erin@e.test" };
    const fresh = await tenantFor(erin, "Erin Weaving");
    await as(erin, "select public.website_set_draft_token_hash($1, $2)", [fresh, HASH]);
    const none = (await draft(HASH, fresh))[0].d!;
    expect(none.version).toBe(0);
    expect(none.published_at).toBeNull();
    await expect(
      as(alice, "select public.website_draft_content($1, $2)", [tenantA, HASH]),
    ).rejects.toMatchObject({ code: "42501" });
    await expect(
      anon("select public.website_draft_content($1, $2)", [tenantA, HASH]),
    ).rejects.toMatchObject({ code: "42501" });
    await expect(
      anon("select public.website_published_content($1)", [tenantA]),
    ).rejects.toMatchObject({ code: "42501" });
    await expect(
      as(alice, "select public.website_published_content($1)", [tenantA]),
    ).rejects.toMatchObject({ code: "42501" });
  });
});

describe("restore", () => {
  it("copies a version into the draft: text, pieces in its order, extras; keeps the rest hidden", async () => {
    // Version 3: two visible pieces, the second at the top.
    await clearPieces();
    const pic = await photo(tenantA);
    const keep = await savePiece(alice, null, { title: "Keep", photo_id: pic, year: 2024 });
    const top = await savePiece(alice, null, { title: "Top", photo_id: pic, hero: true });
    await savePiece(alice, null, { title: "Hidden", visible: false });
    await saveText(alice, { tagline: "Version three" });
    const v3 = await publish(alice);

    // Then the draft moves on.
    await saveText(alice, { tagline: "Later" });
    await savePiece(alice, keep, { title: "Renamed", hero: true });
    await as(alice, "select public.website_delete_piece($1, $2)", [tenantA, top]);
    await savePiece(alice, null, { title: "Extra", photo_id: pic });
    await as(alice, 'select public.website_save_class_extra($1, $2, \'{"summary":"Changed"}\')', [
      tenantA,
      serviceA,
    ]);

    const before = await revision();
    await as(carol, "select public.website_restore($1, $2)", [tenantA, v3.version]);
    expect(await revision()).toBeGreaterThan(before);
    const after = (
      await db.query<{ id: string; title: string; hero: boolean; visible: boolean; year: number }>(
        "select id, title, hero, visible, year from public.website_pieces where tenant_id = $1 order by position",
        [tenantA],
      )
    ).rows;
    expect(after.map((p) => [p.title, p.hero, p.visible])).toEqual([
      ["Keep", false, true],
      ["Top", true, true],
      ["Hidden", false, false],
      // A piece the version doesn't have is kept, hidden, at the end.
      ["Extra", false, false],
    ]);
    expect(after[0].id).toBe(keep);
    expect(after[0].year).toBe(2024);
    expect(after[1].id).not.toBe(top);
    const snap = (
      await db.query<{ s: unknown }>("select private.website_snapshot($1) as s", [tenantA])
    ).rows[0].s as {
      site: { tagline: string };
      pieces: { photo: unknown }[];
      class_extras: unknown[];
    };
    const v3content = (
      await db.query<{ c: unknown }>(
        "select content as c from public.website_versions where tenant_id = $1 and version = $2",
        [tenantA, v3.version],
      )
    ).rows[0].c as { pieces: { id: string }[] };
    expect(snap.site.tagline).toBe("Version three");
    expect((snap.pieces as { title?: string }[]).map((p) => p.title)).toEqual(["Keep", "Top"]);
    expect(snap.pieces.every((p) => p.photo !== null)).toBe(true);
    expect(snap.class_extras).toEqual(
      (
        await db.query<{ c: { class_extras: unknown } }>(
          "select content as c from public.website_versions where tenant_id = $1 and version = $2",
          [tenantA, v3.version],
        )
      ).rows[0].c.class_extras,
    );
    expect(v3content.pieces).toHaveLength(2);
  });

  it("refuses a version that isn't there or isn't the workspace's", async () => {
    await expect(
      as(alice, "select public.website_restore($1, 999)", [tenantA]),
    ).rejects.toMatchObject({ code: "P0002" });
    await expect(as(bob, "select public.website_restore($1, 1)", [tenantA])).rejects.toMatchObject({
      code: "42501",
    });
  });
});

describe("import", () => {
  it("brings the site across once, into a draft with no pieces", async () => {
    const other = await createUser(db, "ivy@i.test");
    const ivy = { id: other, email: "ivy@i.test" };
    const tenantI = await tenantFor(ivy, "Ivy Weaves");
    await serviceIn(tenantI, "weaving");
    const p1 = await photo(tenantI);
    const p2 = await photo(tenantI);
    const content = {
      site: {
        display_name: "Ivy Weaves",
        tagline: "Looms",
        about_photo_id: p1,
        instagram_url: null,
      },
      pieces: [
        { title: "First", photo_id: p1, hero: true, year: 2025, size: 30, size_label: "wide" },
        { title: "Second", photo_id: p2, hero: true, visible: true },
        { title: "Third", photo_id: p2, alt: "A loom" },
      ],
      class_extras: [
        { service: "weaving", summary: "Weave a wall hanging", photo_id: p2 },
        { service: "no-such-class", summary: "Skipped" },
      ],
    };
    const run = (body: object) =>
      as<{ r: { pieces: number; class_extras: number } }>(
        ivy,
        "select public.website_import($1, $2::jsonb) as r",
        [tenantI, JSON.stringify(body)],
      );

    // Another workspace's photo is refused, and nothing is kept.
    const foreign = await photo(tenantA);
    await expect(
      run({ ...content, pieces: [{ title: "x", photo_id: foreign }] }),
    ).rejects.toMatchObject({ code: "P0002" });

    expect((await run(content))[0].r).toEqual({ pieces: 3, class_extras: 1 });
    expect((await pieces(tenantI)).map((p) => [p.title, p.position, p.hero])).toEqual([
      ["First", 1, true],
      ["Second", 2, false],
      ["Third", 3, false],
    ]);
    const s = await status(ivy, tenantI);
    expect(s.imported_at).not.toBeNull();
    await expect(run(content)).rejects.toMatchObject({ code: "22023" });
  });

  it("is refused when the draft already has pieces", async () => {
    await expect(
      as(alice, "select public.website_import($1, '{\"pieces\": []}'::jsonb)", [tenantA]),
    ).rejects.toThrow(/already has pieces/);
  });
});

describe("who can do what", () => {
  const TEAM_CALLS: [string, (tenant: string) => unknown[]][] = [
    ['select public.website_save_text($1, \'{"tagline":"x"}\')', (t) => [t]],
    ['select public.website_save_piece($1, null, \'{"title":"x"}\')', (t) => [t]],
    ["select public.website_order_pieces($1, '{}'::uuid[])", (t) => [t]],
    ["select public.website_publish($1)", (t) => [t]],
    ["select public.website_request_preview($1)", (t) => [t]],
    ["select public.website_note_hook($1, 'publish', true, null)", (t) => [t]],
    ["select public.website_restore($1, 1)", (t) => [t]],
    ["select public.website_import($1, '{}')", (t) => [t]],
    ["select * from public.website_status($1)", (t) => [t]],
    ["select public.website_save_addresses($1, null, null)", (t) => [t]],
    ["select public.website_set_hook($1, 'publish', null)", (t) => [t]],
    ["select public.website_set_draft_token_hash($1, $2)", (t) => [t, "c".repeat(64)]],
  ];

  it("keeps every table to its own workspace", async () => {
    for (const table of TABLES) {
      const rows = await as<{ tenant_id: string }>(bob, `select tenant_id from public.${table}`);
      expect(rows.length, `${table} has B's rows`).toBeGreaterThan(0);
      expect(
        rows.every((r) => r.tenant_id === tenantB),
        `${table} leaked`,
      ).toBe(true);
    }
  });

  it("refuses every function on another workspace", async () => {
    for (const [sql, params] of TEAM_CALLS) {
      await expect(as(bob, sql, params(tenantA)), sql).rejects.toMatchObject({ code: "42501" });
    }
    const pieceA = (await pieces())[0].id;
    for (const sql of [
      "select public.website_duplicate_piece($1, $2)",
      "select public.website_delete_piece($1, $2)",
      'select public.website_save_piece($1, $2, \'{"title":"x"}\')',
    ]) {
      await expect(as(bob, sql, [tenantA, pieceA]), sql).rejects.toMatchObject({ code: "42501" });
      // Naming one's own workspace doesn't reach another's piece either.
      await expect(as(bob, sql, [tenantB, pieceA]), sql).rejects.toMatchObject({ code: "P0002" });
    }
    await expect(
      as(bob, "select public.website_save_class_extra($1, $2, '{}')", [tenantB, serviceA]),
    ).rejects.toMatchObject({ code: "P0002" });
  });

  it("refuses signed-out callers everything", async () => {
    for (const [sql, params] of TEAM_CALLS) {
      await expect(anon(sql, params(tenantA)), sql).rejects.toMatchObject({ code: "42501" });
    }
    for (const table of TABLES) {
      await expect(anon(`select 1 from public.${table}`), table).rejects.toMatchObject({
        code: "42501",
      });
    }
  });

  it("holds the tool for a member once tools per person is on", async () => {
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
    // Owners and admins keep it.
    expect(
      await as(dan, "select 1 from public.website_pieces where tenant_id = $1", [tenantA]),
    ).not.toEqual([]);

    await as(alice, "select public.set_member_tools($1, $2, $3::text[])", [
      tenantA,
      carol.id,
      ["website"],
    ]);
    expect(
      (await as(carol, "select 1 from public.website_pieces where tenant_id = $1", [tenantA]))
        .length,
    ).toBeGreaterThan(0);
    await saveText(carol, { seo_title: "Rugs" });
    // Still not a manager's settings.
    await expect(
      as(carol, "select public.website_save_addresses($1, null, null)", [tenantA]),
    ).rejects.toMatchObject({ code: "42501" });
    await as(alice, "select public.set_tools_per_person($1, false, '{}')", [tenantA]);
  });
});

describe("a workspace deleted", () => {
  it("takes its website with it", async () => {
    const other = await createUser(db, "zoe@z.test");
    const zoe = { id: other, email: "zoe@z.test" };
    const tenantZ = await tenantFor(zoe, "Zoe");
    const svc = await serviceIn(tenantZ, "class");
    const pic = await photo(tenantZ);
    await saveText(zoe, { display_name: "Zoe", about_photo_id: pic }, tenantZ);
    await savePiece(zoe, null, { title: "Z", photo_id: pic }, tenantZ);
    await as(zoe, "select public.website_save_class_extra($1, $2, $3::jsonb)", [
      tenantZ,
      svc,
      JSON.stringify({ photo_id: pic }),
    ]);
    await publish(zoe, tenantZ);
    await db.query("delete from public.tenants where id = $1", [tenantZ]);
    for (const table of TABLES) {
      const { rows } = await db.query(`select 1 from public.${table} where tenant_id = $1`, [
        tenantZ,
      ]);
      expect(rows, table).toEqual([]);
    }
  });
});
