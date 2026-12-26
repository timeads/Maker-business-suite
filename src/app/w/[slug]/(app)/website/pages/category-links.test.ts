import { describe, expect, it } from "vitest";
import {
  categoryChoices,
  categoryWarning,
  isCategoryLink,
  showsCategories,
} from "./category-links";

const vases = { id: "c1", slug: "vases", name: "Vases" };
const rugs = { id: "c2", slug: "rugs", name: "Rugs" };
const work = (show_filter: boolean) => ({ type: "work", fields: { show_filter } });

describe("isCategoryLink", () => {
  it("knows /<page>/<category> and nothing else", () => {
    expect(isCategoryLink("/work/vases")).toBe(true);
    expect(isCategoryLink("/work-2/big-rugs")).toBe(true);
    expect(isCategoryLink("/work")).toBe(false);
    expect(isCategoryLink("/work/vases#x")).toBe(false);
    expect(isCategoryLink("/work/Vases")).toBe(false);
    expect(isCategoryLink("//vases")).toBe(false);
    expect(isCategoryLink("/work/vases/more")).toBe(false);
    expect(isCategoryLink("https://example.com/a")).toBe(false);
    expect(isCategoryLink(null)).toBe(false);
  });
});

describe("categoryChoices", () => {
  it("lists every category under each page that shows them, never home", () => {
    const pages = [
      { title: "Home", slug: "", sections: [work(true)] },
      { title: "Work", slug: "work", sections: [{ type: "text" }, work(true)] },
      { title: "Press", slug: "press", sections: [work(false)] },
      { title: "", slug: "shop", sections: [work(true)] },
    ];
    expect(categoryChoices(pages, [vases, rugs])).toEqual([
      { link: "/work/vases", words: "Work → Vases", page: "Work", name: "Vases" },
      { link: "/work/rugs", words: "Work → Rugs", page: "Work", name: "Rugs" },
      { link: "/shop/vases", words: "/shop → Vases", page: "/shop", name: "Vases" },
      { link: "/shop/rugs", words: "/shop → Rugs", page: "/shop", name: "Rugs" },
    ]);
  });

  it("is empty with no categories or no page showing them", () => {
    expect(categoryChoices([{ title: "W", slug: "w", sections: [work(true)] }], [])).toEqual([]);
    expect(categoryChoices([{ title: "W", slug: "w", sections: [work(false)] }], [vases])).toEqual(
      [],
    );
  });

  it("reads a section without fields, or a hidden one, as not showing them", () => {
    expect(showsCategories({ title: "W", slug: "w", sections: [{ type: "work" }] })).toBe(false);
    expect(
      showsCategories({ title: "W", slug: "w", sections: [{ ...work(true), hidden: true }] }),
    ).toBe(false);
  });
});

describe("categoryWarning", () => {
  it("says nothing for a link that works", () => {
    expect(categoryWarning("ok")).toBeNull();
  });

  it("says why each other one won't", () => {
    expect(categoryWarning("empty_category", "button")).toBe(
      "That category has no pieces showing yet, so the button leads to an empty list.",
    );
    expect(categoryWarning("missing_page")).toMatch(/isn't on your site/);
    expect(categoryWarning("no_filter")).toMatch(/Show the categories above the pieces/);
    expect(categoryWarning("missing_category")).toMatch(/isn't there any more/);
    expect(categoryWarning("class_page", "item")).toBe(
      "That's the address of one class's own page. To link to your classes, use Classes.",
    );
  });
});
