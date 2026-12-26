import { describe, expect, it } from "vitest";
import {
  MENU_LIMITS,
  MENU_WORDS,
  automaticMenu,
  countsProblem,
  itemMissing,
  menuItemFinished,
  menuItemProblem,
  menuLinkTarget,
  publicMenu,
  shownCountsProblem,
  type MenuRow,
} from "./menu";

const id = (n: number) => `a0000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

let position = 0;
const row = (n: number, patch: Partial<MenuRow> = {}): MenuRow => ({
  id: id(n),
  parent_id: null,
  position: position++,
  label: `Item ${n}`,
  link: `/page-${n}`,
  hidden: false,
  ...patch,
});

describe("menuItemProblem", () => {
  it("takes a fine item along the top or in a submenu", () => {
    expect(menuItemProblem(true, "Classes", "/#classes")).toBeNull();
    expect(menuItemProblem(false, "Press", "/press")).toBeNull();
    expect(menuItemProblem(true, "Shop", "https://shop.example.com")).toBeNull();
    expect(menuItemProblem(true, "Write", "mailto:ada@example.com")).toBeNull();
  });

  it("lets a top-level item go without a link (it may open a submenu)", () => {
    expect(menuItemProblem(true, "About", null)).toBeNull();
  });

  it("refuses a submenu item without a link", () => {
    expect(menuItemProblem(false, "Her story", null)).toBe(MENU_WORDS.childLink);
  });

  it("refuses a label over 30 characters, counted as the database counts them", () => {
    expect(menuItemProblem(true, "x".repeat(30), "/")).toBeNull();
    expect(menuItemProblem(true, "x".repeat(31), "/")).toBe(MENU_WORDS.label);
    // Thirty emoji are thirty characters (char_length), not sixty UTF-16 units.
    expect(menuItemProblem(true, "🧶".repeat(30), "/")).toBeNull();
    expect(menuItemProblem(true, "🧶".repeat(31), "/")).toBe(MENU_WORDS.label);
  });

  it("refuses a link outside the Button link rule", () => {
    for (const link of [" ", "http://x.com", "javascript:alert(1)", "press", "/Press", "/a b"]) {
      expect(menuItemProblem(true, "Go", link)).toBe(MENU_WORDS.link);
      expect(menuItemProblem(false, "Go", link)).toBe(MENU_WORDS.link);
    }
  });

  it("reads an empty link as no link (a)", () => {
    expect(menuItemProblem(true, "About", "")).toBeNull();
    expect(menuItemProblem(false, "Press", "")).toBe(MENU_WORDS.childLink);
    expect(itemMissing({ parent_id: null, label: "About", link: "" })).toEqual([
      "a link or a submenu item",
    ]);
    expect(itemMissing({ parent_id: id(1), label: "Press", link: "" })).toEqual(["a link"]);
    const top = row(1, { link: "" });
    expect(publicMenu([top, row(2, { parent_id: top.id, link: "/press" })])).toEqual([
      {
        id: id(1),
        label: "Item 1",
        link: null,
        children: [{ id: id(2), label: "Item 2", link: "/press" }],
      },
    ]);
    expect(publicMenu([row(3, { link: "" })])).toBeNull();
  });

  it("counts a label in code points after trimming (b)", () => {
    expect(menuItemProblem(true, `  ${"x".repeat(30)}  `, "/")).toBeNull();
    expect(menuItemProblem(true, `\u00a0${"x".repeat(30)}\n`, "/")).toBeNull();
    expect(menuItemProblem(true, ` ${"x".repeat(31)} `, "/")).toBe(MENU_WORDS.label);
    expect(menuItemProblem(true, ` ${"🧶".repeat(30)} `, "/")).toBeNull();
    expect(publicMenu([row(1, { label: `   ${"x".repeat(30)}   ` })])).toHaveLength(1);
  });

  it("never refuses an empty or blank label: the item is only unfinished", () => {
    expect(menuItemProblem(true, "", null)).toBeNull();
    expect(menuItemProblem(false, "   ", "/press")).toBeNull();
  });
});

describe("countsProblem", () => {
  it("is fine within the limits", () => {
    const tops = Array.from({ length: 8 }, (_, i) => ({ id: id(i), parent_id: null }));
    const kids = Array.from({ length: 32 }, (_, i) => ({
      id: id(100 + i),
      parent_id: id(i % 8),
    }));
    expect(countsProblem([...tops, ...kids])).toBeNull();
  });

  it("refuses a ninth item along the top", () => {
    const tops = Array.from({ length: 9 }, (_, i) => ({ id: id(i), parent_id: null }));
    expect(countsProblem(tops)).toBe(MENU_WORDS.top);
  });

  it("refuses an eleventh item in one submenu", () => {
    const kids = Array.from({ length: 11 }, (_, i) => ({ id: id(100 + i), parent_id: id(0) }));
    expect(countsProblem([{ id: id(0), parent_id: null }, ...kids])).toBe(MENU_WORDS.perParent);
  });

  it("refuses a forty-first item in all", () => {
    const tops = Array.from({ length: 5 }, (_, i) => ({ id: id(i), parent_id: null }));
    const kids = Array.from({ length: 36 }, (_, i) => ({
      id: id(100 + i),
      parent_id: id(i % 4),
    }));
    expect(countsProblem([...tops, ...kids])).toBe(MENU_WORDS.total);
  });
});

describe("shownCountsProblem", () => {
  it("counts only the items not hidden", () => {
    const tops = Array.from({ length: 13 }, (_, i) => ({
      id: id(i),
      parent_id: null,
      hidden: i >= 8,
    }));
    expect(countsProblem(tops)).toBe(MENU_WORDS.top);
    expect(shownCountsProblem(tops)).toBeNull();
    const shown = tops.map((one, i) => (i === 8 ? { ...one, hidden: false } : one));
    expect(shownCountsProblem(shown)).toBe(MENU_WORDS.shownTop);
  });

  it("holds each submenu and the whole menu too", () => {
    const kids = Array.from({ length: 11 }, (_, i) => ({
      id: id(100 + i),
      parent_id: id(0),
      hidden: false,
    }));
    const top = { id: id(0), parent_id: null, hidden: false };
    expect(shownCountsProblem([top, ...kids])).toBe(MENU_WORDS.shownPerParent);
    expect(
      shownCountsProblem([top, ...kids.map((k, i) => ({ ...k, hidden: i === 0 }))]),
    ).toBeNull();
    const many = Array.from({ length: 41 }, (_, i) => ({
      id: id(200 + i),
      parent_id: i < 5 ? null : id(200 + (i % 5)),
      hidden: false,
    }));
    expect(shownCountsProblem(many)).toBe(MENU_WORDS.shownTotal);
  });
});

describe("finished and missing", () => {
  it("needs a label and a link", () => {
    expect(itemMissing({ parent_id: null, label: "", link: "/" })).toEqual(["a label"]);
    expect(itemMissing({ parent_id: id(1), label: "Press", link: null })).toEqual(["a link"]);
    expect(itemMissing({ parent_id: null, label: " ", link: null })).toEqual([
      "a label",
      "a link or a submenu item",
    ]);
    expect(menuItemFinished({ parent_id: null, label: "Classes", link: "/#classes" })).toBe(true);
  });

  it("finishes a top-level item with no link by one shown, finished submenu item", () => {
    const top = { parent_id: null, label: "About", link: null };
    const child = { parent_id: id(1), label: "Her story", link: "/#about", hidden: false };
    expect(menuItemFinished(top, [child])).toBe(true);
    expect(menuItemFinished(top, [{ ...child, hidden: true }])).toBe(false);
    expect(menuItemFinished(top, [{ ...child, label: "" }])).toBe(false);
    expect(itemMissing(top, [])).toEqual(["a link or a submenu item"]);
  });
});

describe("publicMenu", () => {
  it("sends shown, finished items in order with their submenus", () => {
    const about = row(2, { label: "About", link: null, position: 5 });
    const menu = publicMenu([
      row(3, { label: "Shop", link: "https://shop.example.com", position: 9 }),
      row(21, { parent_id: about.id, label: "Press", link: "/press", position: 2 }),
      about,
      row(20, { parent_id: about.id, label: "Her story", link: "/#about", position: 1 }),
      row(1, { label: "Classes", link: "/#classes", position: 0 }),
    ]);
    expect(menu).toEqual([
      { id: id(1), label: "Classes", link: "/#classes", children: [] },
      {
        id: id(2),
        label: "About",
        link: null,
        children: [
          { id: id(20), label: "Her story", link: "/#about" },
          { id: id(21), label: "Press", link: "/press" },
        ],
      },
      { id: id(3), label: "Shop", link: "https://shop.example.com", children: [] },
    ]);
  });

  it("leaves out hidden and unfinished items, and the children of a parent left out", () => {
    const hiddenTop = row(1, { hidden: true });
    const blankTop = row(2, { label: "  " });
    const emptyTop = row(3, { link: null }); // no link, no child that shows
    const kept = row(4);
    const menu = publicMenu([
      hiddenTop,
      row(10, { parent_id: hiddenTop.id }),
      blankTop,
      row(11, { parent_id: blankTop.id }),
      emptyTop,
      row(12, { parent_id: emptyTop.id, hidden: true }),
      row(13, { parent_id: emptyTop.id, label: "" }),
      kept,
      row(14, { parent_id: kept.id, hidden: true }),
      row(15, { parent_id: kept.id, label: "" }),
    ]);
    expect(menu).toEqual([{ id: id(4), label: "Item 4", link: "/page-4", children: [] }]);
  });

  it("keeps two levels only", () => {
    const top = row(1);
    const child = row(2, { parent_id: top.id });
    const grandchild = row(3, { parent_id: child.id });
    const orphan = row(4, { parent_id: id(99) });
    expect(publicMenu([top, child, grandchild, orphan])).toEqual([
      {
        id: id(1),
        label: "Item 1",
        link: "/page-1",
        children: [{ id: id(2), label: "Item 2", link: "/page-2" }],
      },
    ]);
  });

  it("never sends what the contract forbids, whatever the rows hold", () => {
    const menu = publicMenu([
      row(1, { label: "x".repeat(31) }),
      row(2, { link: "javascript:alert(1)" }),
      row(3, { link: "" }),
      { ...row(4), id: "not-a-uuid" },
      row(5),
      { ...row(6), id: id(5) }, // the same id twice
    ]);
    expect(menu).toEqual([{ id: id(5), label: "Item 5", link: "/page-5", children: [] }]);
  });

  it("holds the limits, keeping the first items", () => {
    const tops = Array.from({ length: 10 }, (_, i) => row(i + 1));
    const kids = Array.from({ length: 12 }, (_, i) => row(100 + i, { parent_id: tops[0]!.id }));
    const menu = publicMenu([...tops, ...kids])!;
    expect(menu).toHaveLength(MENU_LIMITS.top);
    expect(menu[0]!.children).toHaveLength(MENU_LIMITS.perParent);
    expect(menu[7]!.id).toBe(id(8));

    // 40 in all: a parent with no link whose children don't fit is left out.
    const many: MenuRow[] = [];
    for (let t = 0; t < 4; t++) {
      const top = row(1000 + t, { link: null });
      many.push(top);
      for (let c = 0; c < 10; c++) many.push(row(2000 + t * 10 + c, { parent_id: top.id }));
    }
    const capped = publicMenu(many)!;
    const total = capped.reduce((n, item) => n + 1 + item.children.length, 0);
    expect(total).toBeLessThanOrEqual(MENU_LIMITS.total);
    expect(capped.every((item) => item.link !== null || item.children.length > 0)).toBe(true);
  });

  it("is null when nothing is left", () => {
    expect(publicMenu([])).toBeNull();
    expect(publicMenu([row(1, { hidden: true }), row(2, { label: "" })])).toBeNull();
  });
});

describe("automaticMenu", () => {
  const section = (type: string, nav_label: string | null, patch = {}) => ({
    type,
    anchor: null as string | null,
    nav_label,
    hidden: false,
    finished: true,
    ...patch,
  });

  it("copies the §4.2 header: home's named sections, then pages in the header", () => {
    const pages = [
      {
        slug: "",
        title: "Ada",
        in_nav: false,
        nav_label: null,
        sections: [
          section("hero", null),
          section("classes", "Classes"),
          section("work", "Work", { anchor: "rugs" }),
          section("about", "About", { hidden: true }),
          section("text", "Story"), // no anchor at all: nowhere to go
          section("faq", "  "),
          section("text", "Unfinished", { anchor: "x", finished: false }),
          section("newsletter", "A very long name for the newsletter part"),
        ],
      },
      { slug: "studio", title: "Studio", in_nav: true, nav_label: null, sections: [] },
      { slug: "faq", title: "Questions", in_nav: true, nav_label: "FAQ", sections: [] },
      { slug: "press", title: "Press", in_nav: false, nav_label: null, sections: [] },
      { slug: "press-kit", title: "", in_nav: true, nav_label: null, sections: [] },
    ];
    expect(automaticMenu(pages)).toEqual([
      { label: "Classes", link: "/#classes" },
      { label: "Work", link: "/#rugs" },
      { label: "A very long name for the newsl", link: "/#news" },
      { label: "Studio", link: "/studio" },
      { label: "FAQ", link: "/faq" },
      { label: "Press kit", link: "/press-kit" },
    ]);
  });

  it("makes no more than eight items", () => {
    const pages = [
      { slug: "", title: "", in_nav: false, nav_label: null, sections: [] },
      ...Array.from({ length: 12 }, (_, i) => ({
        slug: `p${i}`,
        title: `P${i}`,
        in_nav: true,
        nav_label: null,
        sections: [],
      })),
    ];
    expect(automaticMenu(pages)).toHaveLength(8);
    // The whole header as it is now, for showing it.
    const all = automaticMenu(pages, { all: true });
    expect(all).toHaveLength(12);
    expect(all.slice(0, 8)).toEqual(automaticMenu(pages));
  });
});

describe("menuLinkTarget", () => {
  const pages = [
    { slug: "", sections: [{ type: "classes", anchor: null }] },
    { slug: "press", sections: [] },
  ];
  it("reads #anchor as home's section whatever page is being edited (c)", () => {
    const withStudio = [
      { slug: "", sections: [{ type: "classes", anchor: null }] },
      { slug: "studio", sections: [{ type: "text", anchor: "welcome" }] },
    ];
    expect(menuLinkTarget("#welcome", withStudio)).toBe("missing_anchor");
    expect(menuLinkTarget("#classes", withStudio)).toBe("ok");
    expect(menuLinkTarget("/studio#welcome", withStudio)).toBe("ok");
    expect(menuLinkTarget("", withStudio)).toBe("none");
  });

  it("reads a link from home", () => {
    expect(menuLinkTarget(null, pages)).toBe("none");
    expect(menuLinkTarget("/#classes", pages)).toBe("ok");
    expect(menuLinkTarget("#classes", pages)).toBe("ok");
    expect(menuLinkTarget("/press", pages)).toBe("ok");
    expect(menuLinkTarget("/studio", pages)).toBe("missing_page");
    expect(menuLinkTarget("/#about", pages)).toBe("missing_anchor");
    expect(menuLinkTarget("https://shop.example.com", pages)).toBe("external");
  });
});
