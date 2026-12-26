import { describe, expect, it } from "vitest";
import {
  canDuplicate,
  canMove,
  firstWords,
  joinWords,
  kindsAllowedAt,
  moveTo,
  notFinishedNote,
  pagePath,
  slugProblem,
} from "./section-spots";
import { SECTION_KINDS, sectionMissing } from "@/lib/website/sections";

const KINDS = SECTION_KINDS;
const s = (...types: string[]) => types.map((type) => ({ type }));

describe("kindsAllowedAt", () => {
  it("offers a hero only at the top of a page that has none", () => {
    expect(kindsAllowedAt(KINDS, s("text"), s("text"), null)).toContain("hero");
    expect(kindsAllowedAt(KINDS, s("text"), s("text"), 0)).not.toContain("hero");
    expect(kindsAllowedAt(KINDS, s(), s(), null)).toContain("hero");
  });

  it("offers nothing above a hero", () => {
    expect(kindsAllowedAt(KINDS, s("hero", "text"), s("hero", "text"), null)).toEqual([]);
    expect(kindsAllowedAt(KINDS, s("hero", "text"), s("hero", "text"), 0)).toContain("text");
  });

  it("offers classes while the page has none, newsletter while the site has none", () => {
    const page = s("text");
    expect(kindsAllowedAt(KINDS, page, s("text"), 0)).toEqual(
      expect.arrayContaining(["classes", "newsletter"]),
    );
    const site = s("text", "classes", "newsletter");
    const allowed = kindsAllowedAt(KINDS, page, site, 0);
    // §4.7: one classes section a page, not a site.
    expect(allowed).toContain("classes");
    expect(allowed).not.toContain("newsletter");
    expect(allowed).toContain("work");
    expect(kindsAllowedAt(KINDS, s("text", "classes"), site, 0)).not.toContain("classes");
  });

  it("offers nothing on a full page", () => {
    const full = Array.from({ length: 30 }, () => ({ type: "text" }));
    expect(kindsAllowedAt(KINDS, full, full, 3)).toEqual([]);
  });
});

describe("moves and copies", () => {
  it("keeps a hero first", () => {
    const page = s("hero", "text", "quote");
    expect(canMove(page, 0, 1)).toBe(false);
    expect(canMove(page, 1, 0)).toBe(false);
    expect(canMove(page, 2, 1)).toBe(true);
    expect(canMove(s("text", "quote"), 1, 0)).toBe(true);
    expect(canMove(page, 2, 3)).toBe(false);
  });

  it("moves one item", () => {
    expect(moveTo(["a", "b", "c"], 2, 0)).toEqual(["c", "a", "b"]);
  });

  it("copies everything but hero, classes and newsletter, on a page with room", () => {
    expect(canDuplicate("text", 3)).toBe(true);
    expect(canDuplicate("hero", 3)).toBe(false);
    expect(canDuplicate("classes", 3)).toBe(false);
    expect(canDuplicate("newsletter", 3)).toBe(false);
    expect(canDuplicate("text", 30)).toBe(false);
  });
});

describe("notFinishedNote", () => {
  it("says what is missing and that it shows nowhere until then", () => {
    expect(notFinishedNote([])).toBeNull();
    expect(notFinishedNote(sectionMissing("text", { body: " " }))).toBe(
      "Not finished: it won't show on your site or in the preview until it has some words.",
    );
    expect(notFinishedNote(sectionMissing("text_photo", {}))).toBe(
      "Not finished: it won't show on your site or in the preview until it has some words and a photo.",
    );
    expect(notFinishedNote(sectionMissing("faq", {}))).toMatch(
      /until it has at least one question and answer\.$/,
    );
    expect(notFinishedNote(sectionMissing("button", {}))).toMatch(
      /until it has a button with words and a link\.$/,
    );
    expect(notFinishedNote(["it's fixed"])).toMatch(/until it's fixed\.$/);
  });

  it("joins in plain words", () => {
    expect(joinWords(["a"])).toBe("a");
    expect(joinWords(["a", "b"])).toBe("a and b");
    expect(joinWords(["a", "b", "c"])).toBe("a, b and c");
  });
});

describe("firstWords", () => {
  it("prefers the heading, then the words", () => {
    expect(firstWords("text", { heading: "Hello", body: "World" })).toBe("Hello");
    expect(firstWords("text", { heading: null, body: "World\n\nmore" })).toBe("World more");
    expect(firstWords("quote", { text: "Lovely", attribution: "Ann" })).toBe("Lovely");
    expect(firstWords("faq", { items: [{ question: "When?", answer: "Now" }] })).toBe("When?");
    expect(firstWords("text", { body: "x".repeat(100) }, 10)).toBe(`${"x".repeat(9)}…`);
    expect(firstWords("work", {})).toBe("");
  });
});

describe("addresses", () => {
  const ok = (slug: string) =>
    /^[a-z0-9](?:[a-z0-9-]{0,58}[a-z0-9])?$/.test(slug) && slug !== "classes";

  it("reads a page's path", () => {
    expect(pagePath("")).toBe("/");
    expect(pagePath("press")).toBe("/press");
  });

  it("says why an address can't be used", () => {
    expect(slugProblem("", ok, [])).toMatch(/address/);
    expect(slugProblem("Press!", ok, [])).toMatch(/small letters/);
    expect(slugProblem("classes", ok, [])).toMatch(/kept for something else/);
    expect(slugProblem("press", ok, ["press"])).toMatch(/already/);
    expect(slugProblem("press", ok, ["faq"])).toBeNull();
  });
});
