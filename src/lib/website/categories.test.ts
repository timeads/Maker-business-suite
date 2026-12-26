import { describe, expect, it } from "vitest";
import {
  CATEGORY_LIMITS,
  CATEGORY_WORDS,
  categoryLinkTarget,
  categoryProblem,
  piecesPerCategory,
} from "./categories";
import { menuLinkTarget } from "./menu";
import { slugFrom } from "./sections";

describe("categoryProblem", () => {
  it("takes a category of the page address rule, a name and a short description", () => {
    expect(CATEGORY_LIMITS).toEqual({ count: 20, name: 40, description: 500 });
    expect(categoryProblem("vases", "Vases", null)).toBeNull();
    expect(categoryProblem("vases", "Vases", undefined)).toBeNull();
    expect(categoryProblem("vases", "Vases", "")).toBeNull();
    expect(categoryProblem("v", "V", "d".repeat(500))).toBeNull();
    expect(categoryProblem("big-bowls-2", "  Big bowls  ", null)).toBeNull();
  });

  it("refuses a bad address, a reserved one included", () => {
    expect(categoryProblem("", "Vases", null)).toBe(CATEGORY_WORDS.noSlug);
    for (const bad of ["Vases", "-vases", "vases-", "va_ses", "x".repeat(61), "a b"]) {
      expect(categoryProblem(bad, "Vases", null), bad).toBe(CATEGORY_WORDS.slug);
    }
    for (const kept of ["admin", "api", "preview", "site-version"]) {
      expect(categoryProblem(kept, "Vases", null), kept).toBe(CATEGORY_WORDS.reserved);
    }
    // The address is checked before the name.
    expect(categoryProblem("", "", null)).toBe(CATEGORY_WORDS.noSlug);
    // classes is a page address like any other now.
    expect(categoryProblem("classes", "Classes", null)).toBeNull();
  });

  it("counts the name in code points once trimmed", () => {
    expect(categoryProblem("v", "", null)).toBe(CATEGORY_WORDS.name);
    expect(categoryProblem("v", " \u00a0 ", null)).toBe(CATEGORY_WORDS.name);
    expect(categoryProblem("v", "n".repeat(40), null)).toBeNull();
    expect(categoryProblem("v", `  ${"n".repeat(40)}  `, null)).toBeNull();
    expect(categoryProblem("v", "n".repeat(41), null)).toBe(CATEGORY_WORDS.nameLong);
    expect(categoryProblem("v", "🏺".repeat(40), null)).toBeNull();
    expect(categoryProblem("v", "🏺".repeat(41), null)).toBe(CATEGORY_WORDS.nameLong);
  });

  it("holds the description to 500", () => {
    expect(categoryProblem("v", "V", "d".repeat(501))).toBe(CATEGORY_WORDS.description);
    expect(categoryProblem("v", "V", "🏺".repeat(500))).toBeNull();
  });

  it("makes an address from a name", () => {
    expect(slugFrom("Big Bowls!")).toBe("big-bowls");
    expect(slugFrom("Vases", new Set(["vases"]))).toBe("vases-2");
    expect(slugFrom("Admin")).toBe("admin-2");
  });
});

describe("the category warnings", () => {
  const V = "ca7e0000-0000-4000-8000-000000000001";
  const pages = [
    { slug: "", sections: [{ type: "classes", anchor: null }] },
    { slug: "work", sections: [{ type: "work", anchor: null, fields: { show_filter: true } }] },
  ];
  const categories = [{ id: V, slug: "vases" }];

  it("count visible pieces per category", () => {
    const counts = piecesPerCategory(
      [
        { category_ids: [V, V.toUpperCase()], visible: true },
        { category_ids: [V], visible: false },
        { category_ids: null },
      ],
      { visibleOnly: true },
    );
    expect(counts.get(V)).toBe(1);
    expect(piecesPerCategory([{ category_ids: [V], visible: false }]).get(V)).toBe(1);
  });

  it("say where a category link goes, in a menu too", () => {
    const pieces = [{ category_ids: [V], visible: true }];
    expect(categoryLinkTarget("/work/vases", pages, categories, pieces)).toBe("ok");
    expect(categoryLinkTarget("/work/vases", pages, categories, [])).toBe("empty_category");
    expect(menuLinkTarget("/work/vases", pages, { categories, pieces })).toBe("ok");
    expect(menuLinkTarget("/work/bowls", pages, { categories, pieces })).toBe("missing_category");
    expect(menuLinkTarget("/home/vases", pages, { categories, pieces })).toBe("missing_page");
    expect(menuLinkTarget("/classes", pages)).toBe("ok");
  });
});
