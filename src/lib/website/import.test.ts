import { describe, expect, it } from "vitest";
import {
  buildImportContent,
  cleanText,
  importContentSchema,
  importCounts,
  parseSiteExport,
  photoAddress,
  type ImportPlan,
} from "./import";
import { PIECE_LIMITS, SITE_TEXT_LIMITS } from "./limits";

const LIVE = "https://www.maker.example.com";
const photo = (name: string) => ({ url: `${LIVE}/photos/${name}.jpg`, width: 2400, height: 3200 });

const EXPORT = {
  found: true,
  version: 7,
  site: {
    display_name: "  Maker Studio  ",
    tagline: "Rugs by hand",
    intro: "Hello",
    bio: "First.\r\n\r\nSecond.",
    about_photo: photo("about"),
    instagram_url: "https://instagram.com/maker",
    contact_email: "hi@maker.example.com",
    cancellation_policy: null,
    seo_title: "Maker",
    seo_description: "Rugs",
    something_new: "ignored",
  },
  pieces: [
    {
      id: "x",
      title: "Blue",
      photo: photo("blue"),
      alt: "A blue rug",
      year: 2025,
      size: 14,
      size_label: "across",
      materials: "Wool",
      hero: true,
    },
    {
      title: "Red",
      photo: photo("red"),
      year: "2024",
      size: "9.5",
      size_label: "huge",
      hero: true,
    },
    { title: "Again", photo: photo("blue"), year: 99, size: -2 },
    { title: "", photo: null },
    "not a piece",
    { title: "Elsewhere", photo: { url: "https://cdn.other.example.org/a.jpg" } },
  ],
  class_extras: [
    { service: "beginner-tufting", photo: photo("class"), summary: "Learn", what_to_bring: "" },
    { service: "beginner-tufting", summary: "twice" },
    { service: "", summary: "no service" },
    { service: "empty-one", summary: "  ", photo: null },
  ],
};

function plan(): ImportPlan {
  const parsed = parseSiteExport(EXPORT, LIVE);
  if ("error" in parsed) throw new Error(parsed.error);
  return parsed;
}

describe("cleanText", () => {
  it("trims, joins line endings and caps", () => {
    expect(cleanText("  a\r\nb  ", 10)).toBe("a\nb");
    expect(cleanText("abcdef", 3)).toBe("abc");
    expect(cleanText(42, 10)).toBe("");
    expect(cleanText(null, 10)).toBe("");
  });
});

describe("photoAddress", () => {
  it("takes https addresses on the live site's host only", () => {
    expect(photoAddress(photo("a"), LIVE)).toBe(`${LIVE}/photos/a.jpg`);
    expect(photoAddress("/photos/b.png", LIVE)).toBe(`${LIVE}/photos/b.png`);
    expect(photoAddress("http://www.maker.example.com/a.jpg", LIVE)).toBeNull();
    expect(photoAddress("https://maker.example.com/a.jpg", LIVE)).toBeNull();
    expect(photoAddress("https://www.maker.example.com:8443/a.jpg", LIVE)).toBeNull();
    expect(photoAddress("https://u:p@www.maker.example.com/a.jpg", LIVE)).toBeNull();
    expect(photoAddress("javascript:alert(1)", LIVE)).toBeNull();
    expect(photoAddress({ nope: 1 }, LIVE)).toBeNull();
  });
});

describe("parseSiteExport", () => {
  it("refuses a file that isn't an object", () => {
    expect(parseSiteExport([], LIVE)).toHaveProperty("error");
    expect(parseSiteExport("x", LIVE)).toHaveProperty("error");
  });

  it("reads the site's words, trimmed, unknown keys ignored", () => {
    const { site } = plan();
    expect(site.display_name).toBe("Maker Studio");
    expect(site.bio).toBe("First.\n\nSecond.");
    expect(site.cancellation_policy).toBe("");
    expect(site.about_photo_url).toBe(`${LIVE}/photos/about.jpg`);
    expect(site).not.toHaveProperty("something_new");
  });

  it("reads pieces in order, with one on top and the rest made safe", () => {
    const { pieces } = plan();
    expect(pieces.map((p) => p.title)).toEqual(["Blue", "Red", "Again", "Elsewhere"]);
    expect(pieces.filter((p) => p.hero)).toHaveLength(1);
    expect(pieces[0]).toMatchObject({ hero: true, size_label: "across", year: 2025, size: 14 });
    expect(pieces[1]).toMatchObject({ hero: false, size_label: "tall", year: 2024, size: 9.5 });
    expect(pieces[2]).toMatchObject({ year: null, size: null, visible: true });
    expect(pieces[3].photo_url).toBeNull();
  });

  it("lists what it left out", () => {
    const { skipped } = plan();
    const whats = skipped.map((s) => s.what);
    expect(whats).toContain("Piece 4");
    expect(whats).toContain("Piece 5");
    expect(whats).toContain("“Elsewhere”");
    expect(whats).toContain("Class “beginner-tufting”");
    expect(whats).toContain("Class 3");
  });

  it("copies each photo once", () => {
    expect(plan().photoUrls).toEqual([
      `${LIVE}/photos/about.jpg`,
      `${LIVE}/photos/blue.jpg`,
      `${LIVE}/photos/red.jpg`,
      `${LIVE}/photos/class.jpg`,
    ]);
  });

  it("keeps class extras with something in them, once per class", () => {
    const { class_extras } = plan();
    expect(class_extras).toEqual([
      {
        service: "beginner-tufting",
        photo_url: `${LIVE}/photos/class.jpg`,
        summary: "Learn",
        whats_included: "",
        what_to_bring: "",
      },
    ]);
  });

  it("caps long words to the database's limits", () => {
    const long = parseSiteExport(
      {
        site: { display_name: "x".repeat(1000) },
        pieces: [{ title: "t".repeat(1000), photo: photo("a") }],
      },
      LIVE,
    );
    if ("error" in long) throw new Error(long.error);
    expect(long.site.display_name).toHaveLength(SITE_TEXT_LIMITS.display_name.max);
    expect(long.pieces[0].title).toHaveLength(PIECE_LIMITS.title.max);
  });

  it("drops an Instagram link that isn't https and an email that isn't one", () => {
    const odd = parseSiteExport(
      { site: { instagram_url: "javascript:alert(1)", contact_email: "not an email" } },
      LIVE,
    );
    if ("error" in odd) throw new Error(odd.error);
    expect(odd.site.instagram_url).toBe("");
    expect(odd.site.contact_email).toBe("");
    expect(odd.skipped.map((s) => s.what)).toEqual(["Instagram link", "Contact email"]);
  });

  it("keeps only an Instagram link the database would keep", () => {
    const read = (link: string) => {
      const got = parseSiteExport({ site: { instagram_url: link } }, LIVE);
      if ("error" in got) throw new Error(got.error);
      return got.site.instagram_url;
    };
    expect(read("https://instagram.com/maker?hl=en")).toBe("https://instagram.com/maker?hl=en");
    for (const link of [
      "https://me@instagram.com/maker",
      "https://me:pw@instagram.com/maker",
      "https://[::1]/maker",
      "https://instagram.com/my maker",
      "https://instagram_com/maker",
      "http://instagram.com/maker",
    ]) {
      expect(read(link), link).toBe("");
    }
  });

  it("keeps a size only when it is above 0 and under the cap, after rounding", () => {
    const sizes = (size: unknown) => {
      const got = parseSiteExport({ pieces: [{ title: "A", photo: photo("a"), size }] }, LIVE);
      if ("error" in got) throw new Error(got.error);
      return got.pieces[0].size;
    };
    expect(sizes(99999.99)).toBe(99999.99);
    expect(sizes(100000)).toBeNull();
    expect(sizes(99999.999)).toBeNull();
    expect(sizes(0.001)).toBeNull();
  });

  it("reads an empty export as nothing to copy", () => {
    const empty = parseSiteExport({}, LIVE);
    if ("error" in empty) throw new Error(empty.error);
    expect(importCounts(empty)).toEqual({ pieces: 0, classExtras: 0, photos: 0, text: 0 });
  });
});

describe("buildImportContent", () => {
  it("swaps photo addresses for ids, leaving out the ones that didn't copy", () => {
    const ids = {
      [`${LIVE}/photos/about.jpg`]: "0b5f7f2e-4d3c-4b6a-9e1f-2a3b4c5d6e7f",
      [`${LIVE}/photos/blue.jpg`]: "1b5f7f2e-4d3c-4b6a-9e1f-2a3b4c5d6e7f",
    };
    const content = buildImportContent(plan(), ids);
    expect(content.site.about_photo_id).toBe(ids[`${LIVE}/photos/about.jpg`]);
    expect(content.site).not.toHaveProperty("about_photo_url");
    expect(content.pieces.map((p) => p.photo_id)).toEqual([
      ids[`${LIVE}/photos/blue.jpg`],
      null,
      ids[`${LIVE}/photos/blue.jpg`],
      null,
    ]);
    expect(content.class_extras[0]).toEqual({
      service: "beginner-tufting",
      photo_id: null,
      summary: "Learn",
      whats_included: "",
      what_to_bring: "",
    });
    expect(importContentSchema.safeParse(content).success).toBe(true);
  });

  it("is checked again on the server", () => {
    const content = buildImportContent(plan(), {});
    expect(
      importContentSchema.safeParse({
        ...content,
        pieces: content.pieces.map((p) => ({ ...p, hero: true })),
      }).success,
    ).toBe(false);
    expect(
      importContentSchema.safeParse({
        ...content,
        site: { ...content.site, about_photo_id: "not-a-uuid" },
      }).success,
    ).toBe(false);
    expect(importContentSchema.safeParse({ site: {} }).success).toBe(false);
  });
});
