import { describe, expect, it } from "vitest";
import schema2Fixture from "../../../tests/fixtures/site-content-schema2.json";
import { fromDraftRow, fromPublishedRow, notFound, toPhoto, toPublicContent } from "./content";
import {
  draftV2Contract,
  publishedV1Contract,
  publishedV2Contract,
  siteContentContract,
} from "./contract";

const url = (path: string) => `https://db.example/storage/v1/object/public/website/${path}`;
const photo = (name: string) => ({ path: `t1/${name}.jpg`, width: 2400, height: 3200 });

const snapshot = {
  site: {
    display_name: "Ada Weaves",
    tagline: "Rugs by hand",
    intro: "   ",
    bio: "First.\n\nSecond.",
    about_photo: photo("about"),
    instagram_url: "",
    contact_email: "ada@example.com",
    cancellation_policy: "",
    seo_title: "Ada",
    seo_description: "",
  },
  pieces: [
    {
      id: "p1",
      title: "Moss",
      photo: photo("moss"),
      alt: "",
      year: 2026,
      size: "14.5",
      size_label: "across",
      materials: "wool",
      hero: true,
    },
    {
      id: "p2",
      title: "Sea",
      photo: photo("sea"),
      alt: "A blue rug",
      year: null,
      size: null,
      size_label: "sideways",
      materials: null,
      hero: true,
    },
    { id: "p3", title: "", photo: photo("x"), hero: false },
    { id: "p4", title: "No photo", photo: null, hero: false },
  ],
  class_extras: [
    {
      service: "beginners",
      photo: null,
      summary: "Learn to tuft",
      whats_included: "",
      what_to_bring: "An apron",
    },
    { service: "", summary: "orphan" },
  ],
};

describe("toPublicContent", () => {
  it("turns the snapshot into the contract's shape", () => {
    const answer = toPublicContent(
      snapshot,
      { draft: false, version: 7, published_at: "2026-12-01T10:00:00Z" },
      url,
    );
    expect(answer).toEqual({
      found: true,
      version: 7,
      published_at: "2026-12-01T10:00:00Z",
      draft: false,
      site: {
        display_name: "Ada Weaves",
        tagline: "Rugs by hand",
        intro: null,
        bio: "First.\n\nSecond.",
        about_photo: { url: url("t1/about.jpg"), width: 2400, height: 3200 },
        instagram_url: null,
        contact_email: "ada@example.com",
        cancellation_policy: null,
        seo_title: "Ada",
        seo_description: null,
      },
      pieces: [
        {
          id: "p1",
          title: "Moss",
          photo: { url: url("t1/moss.jpg"), width: 2400, height: 3200 },
          alt: null,
          year: 2026,
          size: 14.5,
          size_label: "across",
          materials: "wool",
          hero: true,
        },
        {
          id: "p2",
          title: "Sea",
          photo: { url: url("t1/sea.jpg"), width: 2400, height: 3200 },
          alt: "A blue rug",
          year: null,
          size: null,
          size_label: "tall",
          materials: null,
          hero: false,
        },
      ],
      class_extras: [
        {
          service: "beginners",
          photo: null,
          summary: "Learn to tuft",
          whats_included: null,
          what_to_bring: "An apron",
        },
      ],
    });
  });

  it("meets the schema-1 contract, published and draft", () => {
    const published = toPublicContent(
      snapshot,
      { draft: false, version: 7, published_at: "2026-12-01T10:00:00Z" },
      url,
    );
    expect(siteContentContract.safeParse(published).success).toBe(true);
    const draft = toPublicContent(snapshot, { draft: true, version: 0, draft_revision: 2 }, url);
    expect(siteContentContract.safeParse(draft).success).toBe(true);
    const broken = toPublicContent(null, { draft: false, version: 1, published_at: "x" }, url);
    expect(siteContentContract.safeParse(broken).success).toBe(true);
  });

  it("keeps the name a string even when blank, and survives a broken snapshot", () => {
    const answer = toPublicContent(null, { draft: false, version: 1, published_at: "x" }, url);
    expect(answer.site.display_name).toBe("");
    expect(answer.site.tagline).toBeNull();
    expect(answer.pieces).toEqual([]);
    expect(answer.class_extras).toEqual([]);
  });

  it("marks a draft and carries its revision", () => {
    const answer = toPublicContent(
      { site: { display_name: "Ada" } },
      { draft: true, version: 0, draft_revision: 12 },
      url,
    );
    expect(answer).toMatchObject({
      found: true,
      draft: true,
      version: 0,
      draft_revision: 12,
      published_at: null,
    });
  });
});

describe("toPhoto", () => {
  it("needs a path and whole positive sizes", () => {
    expect(toPhoto({ path: "a.jpg", width: 0, height: 10 }, url)).toBeNull();
    expect(toPhoto({ path: "", width: 10, height: 10 }, url)).toBeNull();
    expect(toPhoto({ path: "a.jpg", width: 1.5, height: 10 }, url)).toBeNull();
    expect(toPhoto("a.jpg", url)).toBeNull();
    expect(toPhoto({ path: "a.jpg", width: 10, height: 20 }, url)).toEqual({
      url: url("a.jpg"),
      width: 10,
      height: 20,
    });
  });
});

describe("rows from the database", () => {
  it("reads the published row", () => {
    expect(
      fromPublishedRow(
        { version: 3, published_at: "2026-12-01T10:00:00Z", content: snapshot },
        url,
      ),
    ).toMatchObject({ found: true, version: 3, draft: false });
    expect(fromPublishedRow(null, url)).toBeNull();
    expect(fromPublishedRow({ version: 0, published_at: "x", content: {} }, url)).toBeNull();
  });

  it("reads the draft row, and nothing from a null one", () => {
    expect(fromDraftRow({ version: 2, draft_revision: 9, content: snapshot }, url)).toMatchObject({
      draft: true,
      version: 2,
      draft_revision: 9,
      published_at: null,
    });
    expect(
      fromDraftRow(
        { version: 2, draft_revision: 9, published_at: "2026-12-01T10:00:00Z", content: snapshot },
        url,
      ),
    ).toMatchObject({ draft: true, version: 2, published_at: "2026-12-01T10:00:00Z" });
    expect(
      fromDraftRow({ version: 0, draft_revision: 1, published_at: null, content: snapshot }, url),
    ).toMatchObject({ draft: true, version: 0, published_at: null });
    expect(fromDraftRow(null, url)).toBeNull();
    expect(fromDraftRow({ version: 2 }, url)).toBeNull();
  });

  it("reads nothing of a version's own keys (`_draft`, anything starting with _)", () => {
    const answer = fromPublishedRow(
      {
        version: 3,
        published_at: "2026-12-01T10:00:00Z",
        content: {
          ...snapshot,
          _draft: { pages: [{ id: "p", slug: "", title: "Hidden draft", sections: [] }] },
          _pages: [{ id: "p", slug: "", title: "Also ours", sections: [] }],
        },
      },
      url,
    );
    expect(answer).toEqual(
      fromPublishedRow(
        { version: 3, published_at: "2026-12-01T10:00:00Z", content: snapshot },
        url,
      ),
    );
    expect(answer).not.toHaveProperty("pages");
    expect(JSON.stringify(answer)).not.toMatch(/_draft|Hidden draft|Also ours/);
  });

  it("says not found plainly", () => {
    expect(notFound).toEqual({ found: false });
  });
});

/* ------------------------------------------------------------ schema 2 -- */

const PREFIX = "https://example.supabase.co/storage/v1/object/public/website/";
const fixtureUrl = (path: string) => `${PREFIX}${path}`;

/** The fixture back in storage terms: photos as paths, every null word as '' (as stored). */
function toStorage(value: unknown, key = ""): unknown {
  if (Array.isArray(value)) return value.map((item) => toStorage(item));
  if (value && typeof value === "object") {
    const o = value as Record<string, unknown>;
    if (typeof o.url === "string" && typeof o.width === "number") {
      return { path: o.url.slice(PREFIX.length), width: o.width, height: o.height };
    }
    return Object.fromEntries(Object.entries(o).map(([k, v]) => [k, toStorage(v, k)]));
  }
  const nullable = ![
    "piece_id",
    "piece_ids",
    "about_photo",
    "photo",
    "button",
    "theme",
    "anchor",
  ].includes(key);
  return value === null && nullable && key !== "" ? "" : value;
}

describe("schema 2", () => {
  it("sends §4.7 only in schema 2: categories, piece categories, class photos", () => {
    const snapshot = toStorage(schema2Fixture) as Record<string, unknown>;
    const { schema: _s, labels: _l, pages: _p, ...v1 } = snapshot;
    const answer = toPublicContent(
      v1,
      { draft: false, version: 9, published_at: "2027-04-10T15:30:00.000Z" },
      fixtureUrl,
    );
    expect(publishedV1Contract.safeParse(answer).success).toBe(true);
    expect(answer).not.toHaveProperty("piece_categories");
    expect(Object.keys(answer.pieces[0]!)).not.toContain("category_ids");
    expect(Object.keys(answer.class_extras[0]!)).not.toContain("photos");
    expect(JSON.stringify(answer)).not.toMatch(/category_ids|piece_categories|"photos"/);
  });

  it("never sends what §4.7 forbids, whatever the snapshot holds", () => {
    const C1 = "ca7e0000-0000-4000-8000-000000000001";
    const C2 = "ca7e0000-0000-4000-8000-000000000002";
    const GONE = "ca7e0000-0000-4000-8000-0000000000ff";
    const work = (id: string, extra: Record<string, unknown> = {}) => ({
      id,
      type: "work",
      anchor: id,
      ...extra,
    });
    const answer = toPublicContent(
      {
        site: { display_name: "S" },
        piece_categories: [
          { id: C1, slug: "vases", name: "  Vases  ", description: "" },
          { id: C1, slug: "again", name: "Same id" },
          { id: C2, slug: "vases", name: "Same address" },
          { id: C2, slug: "Bowls", name: "Bad address" },
          { id: C2, slug: "bowls", name: "b".repeat(41) },
          { id: "nope", slug: "mugs", name: "Mugs" },
          { id: C2, slug: "bowls", name: "Bowls", description: "Round ones" },
          ...Array.from({ length: 25 }, (_, i) => ({
            id: `ca7e0000-0000-4000-8000-1000000000${String(i).padStart(2, "0")}`,
            slug: `c${i}`,
            name: `C${i}`,
          })),
        ],
        pieces: [
          {
            id: "p1",
            title: "Moss",
            photo: photo("moss"),
            category_ids: [C2, GONE, "nope", C1.toUpperCase(), C1],
          },
          { id: "p2", title: "Sea", photo: photo("sea"), category_ids: "vases" },
        ],
        class_extras: [
          {
            service: "beginners",
            photo: null,
            photos: [
              { photo: photo("a"), alt: "" },
              { photo: null, alt: "lost" },
              ...Array.from({ length: 14 }, () => ({ photo: photo("b"), alt: "B" })),
            ],
          },
          { service: "advanced", photos: "nope" },
        ],
        pages: [
          {
            id: "h",
            slug: "",
            title: "Home",
            sections: [
              { id: "c1", type: "classes", layout: "grid", limit: 51, button: { label: "Go" } },
              { id: "c2", type: "classes" },
              work("w-home", { show_filter: true, limit: "6", category_id: GONE }),
            ],
          },
          {
            id: "k",
            slug: "classes",
            title: "Classes",
            sections: [
              { id: "c3", type: "classes", layout: "cards", limit: "3" },
              work("w-classes", { show_filter: true }),
            ],
          },
          {
            id: "w",
            slug: "work",
            title: "Work",
            sections: [
              work("w1", { show_filter: true, category_id: C2.toUpperCase(), limit: 0 }),
              work("w2", { show_filter: true, limit: 200 }),
            ],
          },
          { id: "o", slug: "other", title: "Other", sections: [work("w3", { show_filter: true })] },
        ],
      },
      { draft: true, version: 0, draft_revision: 3 },
      url,
    );
    expect(siteContentContract.safeParse(answer).success).toBe(true);
    const cats = answer.piece_categories!;
    expect(cats.slice(0, 2)).toEqual([
      { id: C1, slug: "vases", name: "Vases", description: null },
      { id: C2, slug: "bowls", name: "Bowls", description: "Round ones" },
    ]);
    expect(cats).toHaveLength(20);
    // Only ids of categories sent, each once, in her order of the categories.
    expect(answer.pieces.map((p) => p.category_ids)).toEqual([[C1, C2], []]);
    expect(answer.class_extras[0]!.photos).toHaveLength(12);
    expect(answer.class_extras[0]!.photos![0]).toEqual({
      photo: { url: url("t1/a.jpg"), width: 2400, height: 3200 },
      alt: null,
    });
    expect(answer.class_extras[1]!.photos).toEqual([]);
    const [home, classes, workPage, other] = answer.pages!;
    // §4.8: several classes sections on a page are sent (the site numbers their anchors).
    expect(home!.sections.map((s) => s.id)).toEqual(["c1", "c2", "w-home"]);
    expect(home!.sections[0]).toMatchObject({ layout: null, limit: null, button: null });
    expect(home!.sections[2]).toMatchObject({ show_filter: false, limit: 6, category_id: null });
    expect(classes!.sections[0]).toMatchObject({ layout: "cards", limit: 3 });
    expect(classes!.sections[1]).toMatchObject({ show_filter: false });
    expect(workPage!.sections[0]).toMatchObject({
      show_filter: true,
      category_id: C2,
      limit: null,
    });
    expect(workPage!.sections[1]).toMatchObject({ show_filter: false, limit: 200 });
    expect(other!.sections[0]).toMatchObject({ show_filter: false });
  });

  it("makes the fixture from its snapshot, key for key, and it meets the contract", () => {
    const snapshot = toStorage(schema2Fixture) as Record<string, unknown>;
    const answer = toPublicContent(
      snapshot,
      { draft: false, version: 9, published_at: "2027-04-10T15:30:00.000Z" },
      fixtureUrl,
    );
    expect(answer).toEqual(schema2Fixture);
    expect(siteContentContract.safeParse(answer).success).toBe(true);
    expect(publishedV2Contract.safeParse(schema2Fixture).success).toBe(true);
    const draft = toPublicContent(
      snapshot,
      { draft: true, version: 9, draft_revision: 40, published_at: "2027-04-10T15:30:00.000Z" },
      fixtureUrl,
    );
    expect(draftV2Contract.parse(draft)).toMatchObject({ schema: 2, draft_revision: 40 });
  });

  it("sends every label key, null where unset, and the footer note", () => {
    const answer = toPublicContent(
      {
        site: { display_name: "Studio", footer_note: "  " },
        labels: { sold_out: "Gone", book_button: "", unknown_key: "x" },
        pages: [{ id: "h", slug: "", title: "", sections: [] }],
      },
      { draft: true, version: 0, draft_revision: 1 },
      url,
    );
    expect(answer.schema).toBe(2);
    expect(answer.site.footer_note).toBeNull();
    expect(answer.labels).toEqual({
      class_eyebrow: null,
      class_about_heading: null,
      class_included_heading: null,
      class_bring_heading: null,
      class_policy_heading: null,
      book_button: null,
      waitlist_button: null,
      waitlist_note: null,
      sold_out: "Gone",
      eventbrite_note: null,
      not_found_text: null,
    });
    // Home with no title of its own takes the site's name.
    expect(answer.pages?.[0]?.title).toBe("Studio");
    expect(siteContentContract.safeParse(answer).success).toBe(true);
  });

  it("keeps v1 exactly when there are no pages, or no home among them", () => {
    for (const pages of [undefined, [{ id: "p", slug: "press", title: "Press", sections: [] }]]) {
      const answer = toPublicContent(
        {
          ...snapshot,
          pages,
          labels: { sold_out: "x" },
          site: { ...snapshot.site, footer_note: "n" },
        },
        { draft: false, version: 7, published_at: "2026-12-01T10:00:00Z" },
        url,
      );
      expect(Object.keys(answer)).toEqual([
        "found",
        "version",
        "published_at",
        "draft",
        "site",
        "pieces",
        "class_extras",
      ]);
      expect(answer.site).not.toHaveProperty("footer_note");
      expect(publishedV1Contract.safeParse(answer).success).toBe(true);
    }
  });

  it("sends empty words as null inside sections, items and photos", () => {
    const answer = toPublicContent(
      {
        site: { display_name: "S" },
        pages: [
          {
            id: "h",
            slug: "",
            title: "Home",
            nav_label: "",
            seo_title: "",
            sections: [
              {
                id: "s1",
                type: "hero",
                theme: "",
                anchor: "",
                nav_label: "",
                heading: "",
                body: " ",
                button: { label: "", link: "" },
                piece_id: "",
                photo: null,
                alt: "",
                caption: "",
              },
              {
                id: "s2",
                type: "gallery",
                heading: "",
                photos: [
                  { photo: photo("a"), alt: "", caption: "" },
                  { photo: null, alt: "lost", caption: "" },
                ],
              },
              {
                id: "s3",
                type: "faq",
                heading: "",
                items: [
                  { question: "Why?", answer: "Because." },
                  { question: "Half", answer: "" },
                ],
              },
            ],
          },
        ],
      },
      { draft: true, version: 0, draft_revision: 3 },
      url,
    );
    const [hero, gallery, faq] = answer.pages![0]!.sections;
    expect(hero).toEqual({
      id: "s1",
      type: "hero",
      theme: null,
      anchor: null,
      nav_label: null,
      heading: null,
      body: null,
      button: null,
      piece_id: null,
      photo: null,
      alt: null,
      caption: null,
    });
    expect(gallery).toMatchObject({
      heading: null,
      photos: [{ photo: { url: url("t1/a.jpg") }, alt: null, caption: null }],
    });
    expect(faq).toMatchObject({ items: [{ question: "Why?", answer: "Because." }] });
    expect(answer.pages![0]).toMatchObject({
      nav_label: null,
      seo_title: null,
      seo_description: null,
    });
    expect(siteContentContract.safeParse(answer).success).toBe(true);
  });

  it("never sends anything the contract forbids, whatever the snapshot holds", () => {
    const text = (id: string, extra: Record<string, unknown> = {}) => ({
      id,
      type: "text",
      body: "Words",
      ...extra,
    });
    const answer = toPublicContent(
      {
        site: { display_name: "S" },
        pages: [
          { id: "x", slug: "admin", title: "Reserved", sections: [] },
          { id: "p1", slug: "press", title: "", sections: [text("a")] },
          {
            id: "h",
            slug: "",
            title: "Home",
            sections: [
              text("t1", { anchor: "same" }),
              text("t2", { anchor: "same" }),
              { id: "late-hero", type: "hero" },
              { id: "c1", type: "classes" },
              { id: "c2", type: "classes" },
              { id: "u", type: "blog" },
              { id: "e", type: "text", body: "" },
              { id: "tp", type: "text_photo", body: "x" },
              { id: "q", type: "quote", text: "" },
              { id: "b", type: "button", button: { label: "Go", link: "javascript:x" } },
              { id: "g", type: "gallery", photos: [] },
              { id: "f", type: "faq", items: [{ question: "q" }] },
              {
                id: "w",
                type: "work",
                piece_ids: ["nope", "a1b2c3d4-0001-4000-8000-000000000001"],
              },
            ],
          },
          { id: "h2", slug: "", title: "Second home", sections: [] },
          { id: "p2", slug: "press", title: "Again", sections: [] },
          {
            id: "p3",
            slug: "lots",
            title: "Lots",
            sections: Array.from({ length: 40 }, (_, i) => text(`l${i}`)),
          },
        ],
      },
      { draft: true, version: 0, draft_revision: 3 },
      url,
    );
    const pages = answer.pages!;
    expect(pages.map((p) => [p.slug, p.title])).toEqual([
      ["", "Home"],
      ["press", "Press"],
      ["lots", "Lots"],
    ]);
    expect(pages[0]!.sections.map((s) => [s.id, s.anchor])).toEqual([
      ["t1", "same"],
      ["t2", null],
      ["c1", null],
      // §4.8: a second classes section is sent too (the site numbers the anchors).
      ["c2", null],
      ["w", null],
    ]);
    expect(pages[0]!.sections[4]).toMatchObject({
      piece_ids: ["a1b2c3d4-0001-4000-8000-000000000001"],
      show_count: true,
    });
    expect(pages[2]!.sections).toHaveLength(30);
    expect(siteContentContract.safeParse(answer).success).toBe(true);
  });

  it("never lists home, and sends a menu name only on home's sections", () => {
    const answer = toPublicContent(
      {
        site: { display_name: "S" },
        pages: [
          {
            id: "h",
            slug: "",
            title: "Home",
            in_nav: true,
            sections: [{ id: "c", type: "classes", nav_label: "Classes" }],
          },
          {
            id: "p",
            slug: "press",
            title: "Press",
            in_nav: true,
            sections: [{ id: "t", type: "text", body: "Words", nav_label: "Stray" }],
          },
        ],
      },
      { draft: true, version: 0, draft_revision: 1 },
      url,
    );
    expect(answer.pages!.map((p) => [p.slug, p.in_nav])).toEqual([
      ["", false],
      ["press", true],
    ]);
    expect(answer.pages![0]!.sections[0]!.nav_label).toBe("Classes");
    expect(answer.pages![1]!.sections[0]!.nav_label).toBeNull();
    expect(siteContentContract.safeParse(answer).success).toBe(true);
  });
});

describe("the contract schema", () => {
  it("refuses what the site would fail on", () => {
    // A loose copy to break on purpose.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- any part may be changed
    type Loose = Record<string, any>;
    const passes = (change: (a: Loose) => void) => {
      const copy = structuredClone(schema2Fixture) as Loose;
      change(copy);
      return siteContentContract.safeParse(copy).success;
    };
    expect(passes(() => {})).toBe(true);
    expect(passes((a) => (a.schema = 3))).toBe(false);
    expect(passes((a) => (a.extra = 1))).toBe(false);
    expect(passes((a) => (a.pages[0].sections[0].type = "blog"))).toBe(false);
    expect(passes((a) => (a.pages[0].sections[1].heading = ""))).toBe(false);
    expect(passes((a) => (a.pages[0].sections[1].colour = "red"))).toBe(false);
    expect(passes((a) => a.pages.reverse())).toBe(false);
    expect(passes((a) => (a.pages[1].slug = "api"))).toBe(false);
    expect(passes((a) => (a.pages[1].slug = "classes"))).toBe(false); // a repeat now
    expect(passes((a) => (a.pages[1].slug = "faq"))).toBe(false);
    expect(passes((a) => (a.pages[0].sections[0].button.link = "http://x.example"))).toBe(false);
    expect(passes((a) => a.pages[0].sections.push(a.pages[0].sections[0]))).toBe(false);
    expect(passes((a) => a.pages[1].sections.push(a.pages[0].sections[1]))).toBe(false);
    expect(passes((a) => (a.pages[1].sections[1].anchor = "welcome"))).toBe(false);
    expect(passes((a) => (a.pages[1].sections[2].photos = []))).toBe(false);
    expect(passes((a) => delete a.labels.sold_out)).toBe(false);
    expect(passes((a) => (a.labels.extra = null))).toBe(false);
    expect(passes((a) => delete a.site.footer_note)).toBe(false);
    expect(passes((a) => (a.pieces[1].hero = true))).toBe(false);
    expect(passes((a) => (a.pages[0].in_nav = true))).toBe(false);
    expect(passes((a) => (a.pages[1].sections[0].nav_label = "Studio"))).toBe(false);
    expect(passes((a) => (a.pages[0].sections[0].button.link = "HTTPS://example.com"))).toBe(false);
    expect(siteContentContract.safeParse({ found: false }).success).toBe(true);
    expect(siteContentContract.safeParse({ found: false, why: "x" }).success).toBe(false);
  });

  it("holds §4.7: categories, class photos and the new section fields", () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- any part may be changed
    type Loose = Record<string, any>;
    const passes = (change: (a: Loose) => void) => {
      const copy = structuredClone(schema2Fixture) as Loose;
      change(copy);
      return siteContentContract.safeParse(copy).success;
    };
    const page = (a: Loose, slug: string) => a.pages.find((p: Loose) => p.slug === slug);
    const work = (a: Loose) => page(a, "work").sections[0];
    const homeClasses = (a: Loose) => a.pages[0].sections[1];
    expect(passes((a) => (a.piece_categories = []))).toBe(false); // pieces still name them
    expect(passes((a) => delete a.piece_categories)).toBe(false);
    expect(passes((a) => delete a.pieces[0].category_ids)).toBe(false);
    expect(
      passes((a) => (a.pieces[0].category_ids = ["ca7e0000-0000-4000-8000-0000000000ff"])),
    ).toBe(false);
    expect(passes((a) => a.pieces[0].category_ids.push(a.pieces[0].category_ids[0]))).toBe(false);
    expect(passes((a) => (a.piece_categories[1].slug = "vases"))).toBe(false);
    expect(passes((a) => (a.piece_categories[1].slug = "Bowls"))).toBe(false);
    expect(passes((a) => (a.piece_categories[1].name = "b".repeat(41)))).toBe(false);
    expect(passes((a) => (a.piece_categories[1].name = "b".repeat(40)))).toBe(true);
    expect(passes((a) => (a.piece_categories[1].name = ""))).toBe(false);
    expect(passes((a) => (a.piece_categories[1].colour = "red"))).toBe(false);
    expect(passes((a) => delete a.class_extras[0].photos)).toBe(false);
    expect(passes((a) => (a.class_extras[0].photos[0].caption = "x"))).toBe(false);
    expect(
      passes((a) => (a.class_extras[0].photos = Array(13).fill(a.class_extras[0].photos[0]))),
    ).toBe(false);
    expect(passes((a) => (homeClasses(a).layout = "grid"))).toBe(false);
    expect(passes((a) => (homeClasses(a).limit = 51))).toBe(false);
    expect(passes((a) => (homeClasses(a).limit = 0))).toBe(false);
    expect(passes((a) => (homeClasses(a).button.link = "/work/vases#x"))).toBe(false);
    expect(passes((a) => (work(a).limit = 201))).toBe(false);
    expect(passes((a) => (work(a).limit = 200))).toBe(true);
    expect(passes((a) => (work(a).category_id = "ca7e0000-0000-4000-8000-0000000000ff"))).toBe(
      false,
    );
    expect(passes((a) => delete work(a).show_filter)).toBe(false);
    // The filter: never on home or the classes page, once a site.
    expect(passes((a) => (a.pages[0].sections[2].show_filter = true))).toBe(false);
    expect(passes((a) => (a.pages[1].sections[3].show_filter = true))).toBe(false);
    expect(
      passes((a) => page(a, "classes").sections.push({ ...work(a), id: "x", anchor: "w" })),
    ).toBe(false);
    // §4.8: any number of classes sections a page, each anchor once.
    expect(
      passes((a) =>
        page(a, "classes").sections.push({
          ...homeClasses(a),
          id: "y",
          anchor: "printmaking",
          nav_label: null,
        }),
      ),
    ).toBe(true);
    expect(
      passes((a) => {
        page(a, "classes").sections.push({
          ...homeClasses(a),
          id: "y",
          anchor: "printmaking",
          nav_label: null,
        });
        page(a, "classes").sections.push({
          ...homeClasses(a),
          id: "z",
          anchor: "printmaking",
          nav_label: null,
        });
      }),
    ).toBe(false);
    expect(passes((a) => (homeClasses(a).limit = 50))).toBe(true);
  });
});

/* ------------------------------------------------- §4.8 class types -- */

describe("classes sections by class type (§4.8)", () => {
  const TUFT = "c1a55000-0000-4000-8000-000000000001";
  const PRINT = "c1a55000-0000-4000-8000-000000000002";
  const GONE = "c1a55000-0000-4000-8000-0000000000ff";
  const content = (sections: Record<string, unknown>[]) => ({
    site: { display_name: "S" },
    pieces: [],
    class_extras: [],
    piece_categories: [],
    pages: [{ id: "h", slug: "", title: "Home", sections }],
  });
  const row = (sections: Record<string, unknown>[], slugs: unknown) => ({
    version: 4,
    published_at: "2027-04-15T10:00:00.000Z",
    content: content(sections),
    class_type_slugs: slugs,
  });
  const classesOf = (answer: { pages?: { sections: unknown[] }[] } | null) =>
    answer!.pages![0]!.sections as Record<string, unknown>[];

  it("sends the chosen types' slugs as they are now, published and draft", () => {
    const sections = [
      { id: "a", type: "classes", heading: "Tufting", class_type_ids: [TUFT] },
      {
        id: "b",
        type: "classes",
        anchor: "printmaking",
        heading: "Printmaking",
        class_type_ids: [PRINT.toUpperCase(), TUFT, PRINT],
      },
    ];
    // Published while the type was "tufting"; renamed since: the slug now is sent.
    const slugs = { [TUFT]: "punch-needle", [PRINT]: "printmaking" };
    const published = fromPublishedRow(row(sections, slugs), url);
    expect(publishedV2Contract.safeParse(published).success).toBe(true);
    expect(classesOf(published).map((s) => s.class_types)).toEqual([
      ["punch-needle"],
      ["printmaking", "punch-needle"],
    ]);
    const draft = fromDraftRow(
      { version: 4, draft_revision: 9, content: content(sections), class_type_slugs: slugs },
      url,
    );
    expect(draftV2Contract.safeParse(draft).success).toBe(true);
    expect(classesOf(draft).map((s) => s.class_types)).toEqual([
      ["punch-needle"],
      ["printmaking", "punch-needle"],
    ]);
  });

  it("leaves out a deleted type, sends [] when none is left, and nothing for every class", () => {
    const answer = fromPublishedRow(
      row(
        [
          { id: "a", type: "classes", class_type_ids: [GONE, TUFT] },
          { id: "b", type: "classes", anchor: "gone", class_type_ids: [GONE] },
          { id: "c", type: "classes", anchor: "none", class_type_ids: [] },
          { id: "d", type: "classes", anchor: "all", class_type_ids: null },
          { id: "e", type: "classes", anchor: "odd", class_type_ids: "tufting" },
        ],
        { [TUFT]: "tufting", nope: "x", [PRINT]: 7 },
      ),
      url,
    );
    expect(siteContentContract.safeParse(answer).success).toBe(true);
    const sent = classesOf(answer);
    expect(sent.map((s) => s.class_types)).toEqual([["tufting"], [], [], undefined, undefined]);
    // "Every class" is the key left out, as before §4.8.
    expect(sent[3]).not.toHaveProperty("class_types");
    expect(sent[4]).not.toHaveProperty("class_types");
  });

  it("sends nothing it can't map when the row carries no slugs", () => {
    const answer = fromPublishedRow(
      row([{ id: "a", type: "classes", class_type_ids: [TUFT] }], undefined),
      url,
    );
    expect(classesOf(answer)[0]!.class_types).toEqual([]);
  });

  it("holds the contract's rules for class_types", () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- any part may be changed
    type Loose = Record<string, any>;
    const passes = (change: (a: Loose) => void) => {
      const copy = structuredClone(schema2Fixture) as Loose;
      change(copy);
      return siteContentContract.safeParse(copy).success;
    };
    const homeClasses = (a: Loose) => a.pages[0].sections[1];
    expect(passes((a) => (homeClasses(a).class_types = ["tufting", "printmaking"]))).toBe(true);
    expect(passes((a) => (homeClasses(a).class_types = []))).toBe(true);
    expect(passes((a) => (homeClasses(a).class_types = null))).toBe(true);
    expect(passes((a) => (homeClasses(a).class_types = [""]))).toBe(false);
    expect(passes((a) => (homeClasses(a).class_types = "tufting"))).toBe(false);
    expect(passes((a) => (homeClasses(a).class_types = [3]))).toBe(false);
    expect(passes((a) => (homeClasses(a).class_types = ["a", "a"]))).toBe(false);
    const many = Array.from({ length: 21 }, (_, i) => `t${i}`);
    expect(passes((a) => (homeClasses(a).class_types = many.slice(0, 20)))).toBe(true);
    expect(passes((a) => (homeClasses(a).class_types = many))).toBe(false);
  });
});

/* ---------------------------------------------------------------- menu -- */

describe("the header menu (§4.6)", () => {
  const meta = { draft: false as const, version: 9, published_at: "2027-04-10T15:30:00.000Z" };
  const home = { id: "h", slug: "", title: "Home", sections: [] };
  const mid = (n: number) => `3e000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

  it("sends the snapshot's menu, submenu items with no children key", () => {
    const answer = toPublicContent(toStorage(schema2Fixture), meta, fixtureUrl);
    expect(answer.menu).toEqual(schema2Fixture.menu);
    for (const item of answer.menu ?? []) {
      for (const child of item.children) expect(child).not.toHaveProperty("children");
    }
  });

  it("has no menu key when there is none or nothing of it shows", () => {
    for (const menu of [undefined, null, [], [{ id: mid(1), label: "", link: "/" }]]) {
      const answer = toPublicContent({ site: {}, pages: [home], menu }, meta, url);
      expect(answer.schema).toBe(2);
      expect(answer).not.toHaveProperty("menu");
      expect(publishedV2Contract.safeParse(answer).success).toBe(true);
    }
  });

  it("never puts a menu in a schema-1 answer (e)", () => {
    const answer = toPublicContent(
      { ...snapshot, menu: [{ id: mid(1), label: "Classes", link: "/#classes", children: [] }] },
      meta,
      url,
    );
    expect(answer).not.toHaveProperty("menu");
    expect(answer).not.toHaveProperty("schema");
    expect(publishedV1Contract.safeParse(answer).success).toBe(true);
  });

  it("never sends the draft's own menu rows (`_draft.menu_items`, `_draft.own_menu`)", () => {
    const answer = toPublicContent(
      {
        site: {},
        pages: [home],
        _draft: {
          own_menu: true,
          menu_items: [
            { id: mid(9), parent_id: null, position: 0, label: "Secret", link: "/", hidden: false },
          ],
        },
      },
      meta,
      url,
    );
    expect(answer).not.toHaveProperty("menu");
    expect(JSON.stringify(answer)).not.toMatch(/_draft|menu_items|own_menu|Secret/);
  });

  it("checks every item again, leaving out what §4.6 forbids", () => {
    const menu = [
      { id: mid(1), label: "  ", link: "/" }, // blank label
      { id: mid(2), label: "x".repeat(31), link: "/" }, // too long
      { id: mid(3), label: "Bad", link: "javascript:alert(1)", children: [] },
      { id: mid(4), label: "Nowhere", link: null, children: [] }, // no link, no submenu
      {
        id: mid(5),
        label: "About",
        link: "", // empty: no link (a)
        children: [
          { id: mid(6), label: "No link", link: null },
          {
            id: mid(7),
            label: "Deep",
            link: "/press",
            children: [{ id: mid(8), label: "x", link: "/" }],
          },
          { id: mid(10), label: "Press", link: "/press", extra: "dropped" },
          { id: mid(5), label: "Same id", link: "/" },
        ],
      },
      { id: "not-a-uuid", label: "Odd", link: "/" },
      ...Array.from({ length: 10 }, (_, i) => ({ id: mid(100 + i), label: `P${i}`, link: "/" })),
    ];
    const answer = toPublicContent({ site: {}, pages: [home], menu }, meta, url);
    expect(answer.menu?.[0]).toEqual({
      id: mid(5),
      label: "About",
      link: null,
      children: [
        { id: mid(7), label: "Deep", link: "/press" },
        { id: mid(10), label: "Press", link: "/press" },
      ],
    });
    expect(answer.menu).toHaveLength(8);
    expect(publishedV2Contract.safeParse(answer).success).toBe(true);
  });

  it("drops an item whose link isn't words, never turning it into a heading; sends labels trimmed", () => {
    const menu = [
      {
        id: mid(1),
        label: "Odd link",
        link: 5,
        children: [{ id: mid(2), label: "Under", link: "/press" }],
      },
      { id: mid(3), label: "Object", link: { href: "/" }, children: [] },
      { id: mid(4), label: "  Classes  ", link: "/#classes", children: [] },
    ];
    const answer = toPublicContent({ site: {}, pages: [home], menu }, meta, url);
    expect(answer.menu).toEqual([
      { id: mid(4), label: "Classes", link: "/#classes", children: [] },
    ]);
  });

  it("holds the contract's menu rules (b, d)", () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- any part may be changed
    type Loose = Record<string, any>;
    const passes = (change: (a: Loose) => void) => {
      const copy = structuredClone(schema2Fixture) as Loose;
      change(copy);
      return siteContentContract.safeParse(copy).success;
    };
    expect(passes(() => {})).toBe(true);
    expect(passes((a) => delete a.menu)).toBe(true);
    // (d) a submenu item's children: absent, null or [] only.
    expect(passes((a) => (a.menu[1].children[0].children = null))).toBe(true);
    expect(passes((a) => (a.menu[1].children[0].children = []))).toBe(true);
    expect(passes((a) => (a.menu[1].children[0].children = [a.menu[0]]))).toBe(false);
    expect(passes((a) => (a.menu[1].children[0].children = "x"))).toBe(false);
    // (b) labels: code points after trimming, never blank.
    expect(passes((a) => (a.menu[0].label = ` ${"x".repeat(30)} `))).toBe(true);
    expect(passes((a) => (a.menu[0].label = "🧶".repeat(30)))).toBe(true);
    expect(passes((a) => (a.menu[0].label = "x".repeat(31)))).toBe(false);
    expect(passes((a) => (a.menu[0].label = "  "))).toBe(false);
    expect(passes((a) => (a.menu[0].label = ""))).toBe(false);
    expect(passes((a) => (a.menu = []))).toBe(false);
    expect(passes((a) => (a.menu[0].link = null))).toBe(false);
    expect(passes((a) => (a.menu[1].children[0].link = null))).toBe(false);
    expect(passes((a) => (a.menu[0].link = "http://x.example"))).toBe(false);
    expect(passes((a) => (a.menu[0].id = "classes"))).toBe(false);
    expect(passes((a) => (a.menu[3].id = a.menu[0].id))).toBe(false);
    expect(passes((a) => (a.menu[0].colour = "red"))).toBe(false);
    expect(passes((a) => delete a.menu[0].children)).toBe(false);
    expect(passes((a) => (a.menu[0].children = new Array(11).fill(a.menu[1].children[0])))).toBe(
      false,
    );
    expect(passes((a) => (a.menu = new Array(9).fill(a.menu[0])))).toBe(false);
  });
});
