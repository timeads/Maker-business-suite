import { describe, expect, it } from "vitest";
import cases from "../../../tests/fixtures/website-section-cases.json";
import { SITE_LINK, httpsLinkOk } from "./limits";
import {
  LABEL_DEFAULTS,
  LABEL_KEYS,
  SECTION_INFO,
  SECTION_KINDS,
  THEMES,
  anchorFrom,
  defaultHomePage,
  effectiveAnchor,
  emptyFields,
  SHOW_FILTER_WORDS,
  categoryLinkParts,
  categoryLinkTarget,
  classPhotoTwice,
  linkOk,
  linkTarget,
  showFilterProblem,
  navLabelAllowed,
  overCap,
  sectionFinished,
  sectionMissing,
  slugFrom,
  slugOk,
  validateSection,
  validateSectionChange,
} from "./sections";

const P1 = "11111111-1111-4111-8111-111111111111";
const P2 = "22222222-2222-4222-8222-222222222222";

const ok = (type: string, fields: unknown) => {
  const result = validateSection(type, fields);
  if (!result.ok) throw new Error(`expected ok, got: ${result.error}`);
  return result.fields as Record<string, unknown>;
};
const refused = (type: string, fields: unknown) => {
  const result = validateSection(type, fields);
  if (result.ok) throw new Error("expected a refusal");
  return result.error;
};

describe("the kinds", () => {
  it("are the contract's eleven, each with its defaults", () => {
    expect(SECTION_KINDS).toEqual([
      "hero",
      "classes",
      "work",
      "about",
      "newsletter",
      "text",
      "text_photo",
      "gallery",
      "quote",
      "faq",
      "button",
    ]);
    const table = Object.fromEntries(
      SECTION_KINDS.map((k) => [k, [SECTION_INFO[k].theme, SECTION_INFO[k].anchor]]),
    );
    expect(table).toEqual({
      hero: ["indigo", null],
      classes: ["marigold", "classes"],
      work: ["bone", "work"],
      about: ["indigo", "about"],
      newsletter: ["indigo", "news"],
      text: ["bone", null],
      text_photo: ["bone", null],
      gallery: ["bone", null],
      quote: ["marigold", null],
      faq: ["bone", "faq"],
      button: ["marigold", null],
    });
    expect(SECTION_INFO.classes.defaultWords.heading).toBe("Upcoming classes");
    expect(SECTION_INFO.newsletter.defaultWords.button_label).toBe("Sign up");
    expect(SECTION_INFO.hero).toMatchObject({ maxPerPage: 1, firstOnly: true });
    // §4.7: one classes section a page, as many pages as she likes.
    expect(SECTION_INFO.classes).toMatchObject({
      maxPerPage: null,
      maxPerSite: null,
      duplicable: true,
    });
    expect(SECTION_INFO.newsletter.maxPerSite).toBe(1);
    expect(THEMES.map((t) => t.name)).toEqual(["Indigo", "Marigold", "Bone"]);
    for (const kind of SECTION_KINDS) {
      expect(SECTION_INFO[kind].name).not.toBe("");
      expect(SECTION_INFO[kind].explain).not.toBe("");
    }
  });

  it("start empty and unfinished where something is required", () => {
    expect(emptyFields("work")).toEqual({
      heading: "",
      piece_ids: null,
      show_count: true,
      category_id: null,
      limit: null,
      show_filter: false,
      button: null,
    });
    expect(emptyFields("classes")).toEqual({
      heading: "",
      empty_text: "",
      layout: null,
      limit: null,
      button: null,
      class_type_ids: null,
    });
    expect(emptyFields("text_photo")).toMatchObject({ photo_side: "right", button: null });
    const unfinished = SECTION_KINDS.filter((k) => !sectionFinished(k, {}));
    expect(unfinished).toEqual(["text", "text_photo", "gallery", "quote", "faq", "button"]);
  });
});

describe("validateSection", () => {
  it("reads blank ids and sides as none, as the database does", () => {
    expect(ok("hero", { piece_id: "", photo_id: "" })).toMatchObject({
      piece_id: null,
      photo_id: null,
    });
    expect(ok("text_photo", { photo_side: "" }).photo_side).toBe("right");
    expect(refused("text", { body: 5 })).toMatch(/words/);
  });

  it("tidies what it keeps", () => {
    expect(
      ok("hero", { heading: null, button: { label: "", link: "" }, photo_id: P1.toUpperCase() }),
    ).toEqual({
      heading: "",
      body: "",
      button: null,
      piece_id: null,
      photo_id: P1,
      alt: "",
      caption: "",
    });
  });

  it("refuses unknown kinds, keys and shapes in plain words", () => {
    expect(refused("blog", {})).toMatch(/kind of section/);
    expect(refused("text", { body: "x", colour: "red" })).toMatch(/doesn't hold “colour”/);
    expect(refused("text", [])).toMatch(/didn't read/);
    expect(refused("gallery", { photos: [{ photo_id: P1, alt: "", caption: "", x: 1 }] })).toMatch(
      /“x”/,
    );
    expect(refused("about", { photo_id: "not-an-id" })).toMatch(/photo/);
    expect(refused("work", { piece_ids: [P1, P1] })).toMatch(/twice/);
  });

  it("holds every cap", () => {
    expect(ok("text", { heading: "h".repeat(120), body: "b".repeat(5000) })).toBeTruthy();
    expect(refused("text", { heading: "h".repeat(121) })).toMatch(/heading can be up to 120/);
    expect(refused("text", { body: "b".repeat(5001) })).toMatch(/5,000/);
    expect(refused("classes", { empty_text: "b".repeat(5001) })).toMatch(/5,000/);
    expect(refused("quote", { text: "q".repeat(1001) })).toMatch(/1,000/);
    expect(refused("quote", { text: "q", attribution: "a".repeat(301) })).toMatch(/300/);
    expect(refused("about", { alt: "a".repeat(301) })).toMatch(/300/);
    expect(refused("faq", { items: [{ question: "q".repeat(301), answer: "a" }] })).toMatch(/300/);
    expect(refused("faq", { items: [{ question: "q", answer: "a".repeat(5001) }] })).toMatch(
      /5,000/,
    );
    expect(refused("newsletter", { button_label: "s".repeat(121) })).toMatch(/120/);
    expect(
      refused("button", { button: { label: "Go", link: `https://a.example/${"x".repeat(500)}` } }),
    ).toMatch(/link/);
    const photos = Array.from({ length: 25 }, () => ({ photo_id: P1, alt: "", caption: "" }));
    expect(refused("gallery", { photos })).toMatch(/up to 24 photos/);
    expect(ok("gallery", { photos: photos.slice(1) })).toBeTruthy();
    const items = Array.from({ length: 31 }, () => ({ question: "q", answer: "a" }));
    expect(refused("faq", { items })).toMatch(/up to 30 questions/);
  });

  it("refuses a button link outside the contract's forms", () => {
    expect(refused("button", { button: { label: "Go", link: "http://a.example" } })).toMatch(
      /https:\/\//,
    );
    expect(refused("hero", { button: { label: "Go", link: "/work/vases#x" } })).toMatch(/link/);
    expect(ok("hero", { button: { label: "Go", link: "/classes#x" } }).button).toEqual({
      label: "Go",
      link: "/classes#x",
    });
    expect(ok("hero", { button: { label: "Go", link: "" } }).button).toEqual({
      label: "Go",
      link: "",
    });
  });
});

describe("sectionFinished", () => {
  it("needs each kind's required parts", () => {
    expect(sectionFinished("text", { body: "  " })).toBe(false);
    expect(sectionFinished("text", { body: "Hello" })).toBe(true);
    expect(sectionFinished("text_photo", { body: "Hi" })).toBe(false);
    expect(sectionFinished("text_photo", { body: "Hi", photo_id: P1 })).toBe(true);
    expect(sectionFinished("gallery", { photos: [] })).toBe(false);
    expect(sectionFinished("gallery", { photos: [{ photo_id: null }] })).toBe(false);
    expect(sectionFinished("gallery", { photos: [{ photo_id: P2 }] })).toBe(true);
    expect(sectionFinished("quote", { attribution: "Sam" })).toBe(false);
    expect(sectionFinished("faq", { items: [{ question: "Why?", answer: "" }] })).toBe(false);
    expect(sectionFinished("faq", { items: [{ question: "Why?", answer: "Because." }] })).toBe(
      true,
    );
    expect(sectionFinished("button", { button: { label: "Go", link: "" } })).toBe(false);
    expect(sectionFinished("button", { button: { label: "Go", link: "/press" } })).toBe(true);
    expect(sectionFinished("hero", { button: { label: "", link: "/press" } })).toBe(false);
    expect(sectionFinished("hero", { button: null })).toBe(true);
    expect(sectionFinished("text", { body: "x", nope: 1 })).toBe(false);
    expect(sectionMissing("text_photo", {})).toEqual(["it has its words", "it has a photo"]);
  });
});

describe("links, addresses and anchors", () => {
  it("takes exactly the contract's link forms", () => {
    for (const good of [
      "https://example.com",
      "https://shop.example.com/rugs?x=1#top",
      "mailto:hello@example.com",
      "mailto:hello@example.com?subject=Hi",
      "/",
      "/press",
      "#faq",
      "/press#team",
      "/#classes",
      "/classes",
      "/classes#coming-up",
      "/press/team",
      "/work/vases",
      "/w/a",
    ]) {
      expect(linkOk(good), good).toBe(true);
    }
    for (const bad of [
      "",
      "http://example.com",
      "https://",
      "https://user:pw@example.com",
      "mailto:",
      "mailto:someone",
      "javascript:alert(1)",
      "press",
      "/Press",
      "/admin",
      "/press/team#x",
      "/press/team/x",
      "/press/",
      "//team",
      "/Press/team",
      "/press/Team",
      "/admin/vases",
      "/work/admin",
      "/work/-vases",
      "/#x/y",
      "#1abc",
      "#",
      "/#",
      "/press#a#b",
      "//example.com",
    ]) {
      expect(linkOk(bad), bad).toBe(false);
    }
  });

  it("takes an https link only where the site's own check (new URL) does too", () => {
    const links = (cases as { fields: unknown }[])
      .map((c) => (c.fields as { button?: { link?: unknown } } | null)?.button?.link)
      .filter((link): link is string => typeof link === "string" && link.startsWith("https://"));
    expect(links.length).toBeGreaterThan(40);
    for (const link of links) {
      let parses = false;
      try {
        const u = new URL(link);
        parses = u.protocol === "https:" && u.hostname !== "";
      } catch {
        parses = false;
      }
      // The rule alone never takes what the parser refuses.
      if (SITE_LINK.test(link)) expect(parses, link).toBe(true);
      expect(httpsLinkOk(link), link).toBe(SITE_LINK.test(link));
    }
    // IPv6 is refused on purpose, though the parser reads it.
    expect(httpsLinkOk("https://[::1]/")).toBe(false);
    expect(linkOk("HTTPS://example.com")).toBe(false);
    expect(linkOk("MAILTO:a@b.co")).toBe(false);
  });

  it("allows a menu name only on home's sections", () => {
    expect(navLabelAllowed("", "Classes")).toBe(true);
    expect(navLabelAllowed("press", "Press")).toBe(false);
    expect(navLabelAllowed("press", null)).toBe(true);
    expect(navLabelAllowed("press", " ")).toBe(true);
  });

  it("checks page addresses", () => {
    expect(slugOk("press")).toBe(true);
    expect(slugOk("a")).toBe(true);
    expect(slugOk("x".repeat(60))).toBe(true);
    expect(slugOk("x".repeat(61))).toBe(false);
    for (const bad of ["", "-a", "a-", "A", "a_b", "api", "preview", "site-version"]) {
      expect(slugOk(bad), bad).toBe(false);
    }
  });

  it("makes addresses from titles, free ones when taken", () => {
    expect(slugFrom("Press & Studio")).toBe("press-studio");
    expect(slugFrom("Café Crème")).toBe("cafe-creme");
    expect(slugFrom("  !!! ")).toBe("page");
    // §4.7: one page may have the address classes.
    expect(slugOk("classes")).toBe(true);
    expect(slugFrom("Classes")).toBe("classes");
    expect(slugFrom("Classes", new Set(["classes"]))).toBe("classes-2");
    expect(slugFrom("FAQ", new Set(["faq", "faq-2"]))).toBe("faq-3");
    const long = slugFrom("a ".repeat(80));
    expect(long.length).toBeLessThanOrEqual(60);
    expect(slugOk(long)).toBe(true);
    const longTaken = slugFrom("b".repeat(80), new Set(["b".repeat(60)]));
    expect(longTaken).toBe(`${"b".repeat(58)}-2`);
  });

  it("makes anchors from labels", () => {
    expect(anchorFrom("Our Studio!")).toBe("our-studio");
    expect(anchorFrom("2026 shows")).toBe("shows");
    expect(anchorFrom("")).toBe("section");
    expect(anchorFrom("Über")).toBe("uber");
    expect(anchorFrom("x".repeat(50)).length).toBe(40);
    expect(anchorFrom("Team", new Set(["team"]))).toBe("team-2");
  });

  it("knows a section's anchor", () => {
    expect(effectiveAnchor({ type: "work", anchor: null })).toBe("work");
    expect(effectiveAnchor({ type: "work", anchor: "rugs" })).toBe("rugs");
    expect(effectiveAnchor({ type: "text", anchor: null })).toBeNull();
  });

  it("says where a link goes", () => {
    const pages = [
      {
        slug: "",
        sections: [
          { type: "hero", anchor: null },
          { type: "classes", anchor: null },
        ],
      },
      { slug: "press", sections: [{ type: "text", anchor: "team" }] },
    ];
    expect(linkTarget("https://example.com", pages)).toBe("external");
    expect(linkTarget("mailto:a@b.c", pages)).toBe("external");
    expect(linkTarget("/", pages)).toBe("ok");
    expect(linkTarget("/#classes", pages)).toBe("ok");
    expect(linkTarget("/#work", pages)).toBe("missing_anchor");
    expect(linkTarget("/press#team", pages)).toBe("ok");
    expect(linkTarget("/press#x", pages)).toBe("missing_anchor");
    expect(linkTarget("/studio", pages)).toBe("missing_page");
    expect(linkTarget("/classes", pages)).toBe("ok");
    expect(linkTarget("/classes", [pages[1]!])).toBe("missing_anchor");
    expect(linkTarget("#team", pages, "press")).toBe("ok");
    expect(linkTarget("#team", pages)).toBe("missing_anchor");
    expect(linkTarget("nonsense", pages)).toBe("missing_page");
    // §4.7: /classes goes to the page classes when there is one.
    expect(linkTarget("/classes", [pages[1]!, { slug: "classes", sections: [] }])).toBe("ok");
    expect(linkTarget("/classes#x", [{ slug: "classes", sections: [] }])).toBe("missing_anchor");
  });
});

describe("§4.7 fields", () => {
  it("hold a classes section's layout, how many and button", () => {
    expect(ok("classes", { layout: "cards", limit: 3 })).toMatchObject({
      layout: "cards",
      limit: 3,
      button: null,
    });
    expect(ok("classes", { layout: "", limit: null }).layout).toBeNull();
    expect(ok("classes", { layout: "rows", limit: 50 }).limit).toBe(50);
    expect(refused("classes", { layout: "grid" })).toMatch(/layout/);
    expect(refused("classes", { limit: 0 })).toMatch(/from 1 to 50/);
    expect(refused("classes", { limit: 51 })).toMatch(/from 1 to 50/);
    expect(refused("classes", { limit: 2.5 })).toMatch(/from 1 to 50/);
    expect(refused("classes", { limit: "3" })).toMatch(/from 1 to 50/);
    expect(
      ok("classes", { button: { label: "See all classes", link: "/classes" } }).button,
    ).toEqual({ label: "See all classes", link: "/classes" });
    expect(refused("classes", { button: { label: "Go", link: "javascript:x" } })).toMatch(/link/);
    expect(sectionFinished("classes", { button: { label: "Go", link: "" } })).toBe(false);
  });

  it("hold a work section's category, how many, filter and button", () => {
    expect(
      ok("work", { category_id: P1.toUpperCase(), limit: 200, show_filter: true }),
    ).toMatchObject({ category_id: P1, limit: 200, show_filter: true });
    expect(ok("work", { category_id: "", show_filter: null })).toMatchObject({
      category_id: null,
      show_filter: false,
    });
    expect(refused("work", { category_id: "vases" })).toMatch(/category/);
    expect(refused("work", { limit: 201 })).toMatch(/from 1 to 200/);
    expect(refused("work", { limit: 0 })).toMatch(/from 1 to 200/);
    expect(refused("work", { show_filter: "yes" })).toMatch(/categories/);
    expect(ok("work", { button: { label: "See all work", link: "/work" } }).button).toEqual({
      label: "See all work",
      link: "/work",
    });
    expect(sectionFinished("work", { button: { label: "", link: "/work" } })).toBe(false);
    expect(sectionFinished("work", { button: { label: "Vases", link: "/work/vases" } })).toBe(true);
  });

  it("let the categories show only on a page of its own, once a site", () => {
    const work = { slug: "work", title: "  Our work " };
    const site = [
      { id: "a", type: "work", fields: { show_filter: true }, page: work },
      { id: "b", type: "work", fields: { show_filter: false }, page: work },
      { id: "c", type: "text", fields: { show_filter: true }, page: work },
    ];
    expect(showFilterProblem("", [])).toBe(SHOW_FILTER_WORDS.home);
    expect(showFilterProblem("classes", [])).toBe(SHOW_FILTER_WORDS.classes);
    expect(showFilterProblem("work", site, "a")).toBeNull();
    expect(showFilterProblem("work", site, "b")).toBe(
      "Only one work section on your site can show the categories, and the one on Our work already does: turn it off there first",
    );
    expect(showFilterProblem("work", site)).toMatch(/the one on Our work already/);
    expect(showFilterProblem("work", site.slice(1))).toBeNull();
    expect(
      showFilterProblem("shelf", [
        { id: "x", type: "work", fields: { show_filter: true }, page: { slug: "pots", title: "" } },
      ]),
    ).toMatch(/the one on \/pots already/);
  });

  it("read a category link", () => {
    expect(categoryLinkParts("/work/vases")).toEqual({ page: "work", category: "vases" });
    for (const not of ["/work", "/work/vases#x", "/work/vases/x", "/", "/#a", "work/vases"]) {
      expect(categoryLinkParts(not), not).toBeNull();
    }
  });

  it("warn where a category link goes nowhere", () => {
    const V = "ca7e0000-0000-4000-8000-000000000001";
    const B = "ca7e0000-0000-4000-8000-000000000002";
    const E = "ca7e0000-0000-4000-8000-000000000003";
    const pages = [
      { slug: "", sections: [{ type: "work", anchor: null, fields: { show_filter: false } }] },
      { slug: "work", sections: [{ type: "work", anchor: null, fields: { show_filter: true } }] },
      {
        slug: "shelf",
        sections: [{ type: "work", anchor: null, hidden: true, fields: { show_filter: true } }],
      },
    ];
    const categories = [
      { id: V, slug: "vases" },
      { id: B, slug: "bowls" },
      { id: E, slug: "empty" },
    ];
    const pieces = [
      { category_ids: [V.toUpperCase()], visible: true },
      { category_ids: [B], visible: false },
      { category_ids: [] },
    ];
    const target = (link: string) => categoryLinkTarget(link, pages, categories, pieces);
    expect(target("/work/vases")).toBe("ok");
    expect(target("/work/bowls")).toBe("empty_category");
    expect(target("/work/empty")).toBe("empty_category");
    expect(target("/work/mugs")).toBe("missing_category");
    expect(target("/shelf/vases")).toBe("no_filter");
    expect(target("/studio/vases")).toBe("missing_page");
    expect(target("/work")).toBe("missing_page");
    // /classes/<x> is one class's own page, never a category, page or not.
    expect(target("/classes/wheel")).toBe("class_page");
    expect(
      categoryLinkTarget(
        "/classes/vases",
        [...pages, { slug: "classes", sections: [] }],
        categories,
        pieces,
      ),
    ).toBe("class_page");
    expect(linkTarget("/classes/wheel", pages)).toBe("class_page");
    expect(linkTarget("/work/vases", pages, "", { categories, pieces })).toBe("ok");
    expect(linkTarget("/work/mugs", pages, "", { categories, pieces })).toBe("missing_category");
    // Without her categories only the page and its filter are looked at.
    expect(linkTarget("/work/mugs", pages)).toBe("ok");
    expect(linkTarget("/shelf/mugs", pages)).toBe("no_filter");
  });
});

describe("classPhotoTwice", () => {
  it("knows a photo named twice, whatever its letters' case", () => {
    expect(classPhotoTwice([])).toBe(false);
    expect(classPhotoTwice([{ photo_id: "a1" }, { photo_id: "b2" }])).toBe(false);
    expect(classPhotoTwice([{ photo_id: "a1" }, { photo_id: "b2" }, { photo_id: "A1" }])).toBe(
      true,
    );
  });
});

describe("labels", () => {
  it("are the contract's, with its own words", () => {
    expect(LABEL_KEYS).toHaveLength(11);
    expect(LABEL_DEFAULTS.class_included_heading).toBe("What’s included");
    expect(LABEL_DEFAULTS.not_found_text).toBe(
      "That page doesn’t exist, or the class has already happened.",
    );
    expect(LABEL_DEFAULTS.waitlist_note).toContain("you’ll");
  });
});

describe("defaultHomePage", () => {
  it("keeps long words as they were and names a nameless home", () => {
    const bio = "b".repeat(9000);
    const page = defaultHomePage({ display_name: "  ", intro: "", bio, about_photo_id: null });
    expect(page.title).toBe("Home");
    expect(page.sections[3]!.fields).toMatchObject({ body: bio, photo_id: null });
  });

  it("is today's site as one page", () => {
    const page = defaultHomePage({
      display_name: "Studio North",
      intro: "Hand-made things.",
      bio: "I make things.",
      about_photo_id: P1,
    });
    expect(page).toMatchObject({ slug: "", title: "Studio North", in_nav: true });
    expect(page.sections.map((s) => [s.type, s.nav_label])).toEqual([
      ["hero", null],
      ["classes", "Classes"],
      ["work", "Work"],
      ["about", "About"],
      ["newsletter", "Newsletter"],
    ]);
    expect(page.sections[0]!.fields).toEqual({
      heading: "",
      body: "Hand-made things.",
      button: { label: "See upcoming classes", link: "/#classes" },
      piece_id: null,
      photo_id: null,
      alt: "",
      caption: "",
    });
    expect(page.sections[3]!.fields).toMatchObject({ body: "I make things.", photo_id: P1 });
    for (const s of page.sections) {
      expect(s).toMatchObject({ theme: null, anchor: null, hidden: false });
      expect(sectionFinished(s.type, s.fields)).toBe(true);
    }
  });
});

describe("a change to a saved section", () => {
  const longBio = "w".repeat(6000);

  it("checks only the fields that changed (a long v1 bio stays whole)", () => {
    const stored = { body: longBio };
    const kept = validateSectionChange("about", { heading: "Me", body: longBio }, stored);
    expect(kept).toMatchObject({ ok: true, fields: { heading: "Me", body: longBio } });
    const changed = validateSectionChange("about", { body: `${longBio}!` }, stored);
    expect(changed.ok).toBe(false);
    expect(validateSectionChange("about", { body: longBio }, null).ok).toBe(false);
  });

  it("calls words only over their cap over-long, not unfinished", () => {
    expect(overCap("about", { body: longBio })).toBe(5000);
    expect(sectionMissing("about", { body: longBio })).toEqual([]);
    expect(sectionMissing("text", { heading: "h".repeat(200), body: "" })).toEqual([
      "it has its words",
    ]);
    expect(overCap("about", { body: "fine" })).toBeNull();
    expect(overCap("about", { body: longBio, mood: "x" })).toBeNull();
  });
});
