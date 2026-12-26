import { describe, expect, it } from "vitest";
import { MENU_LIMITS, MENU_WORDS, type MenuRow } from "@/lib/website/menu";
import {
  addProblem,
  canIndent,
  canOutdent,
  indented,
  levelIds,
  linkWords,
  menuTree,
  outdentOrder,
  outdented,
  withOrder,
} from "./menu-tree";

const row = (
  id: string,
  position: number,
  parent_id: string | null = null,
  link: string | null = "/press",
): MenuRow => ({ id, parent_id, position, label: id, link, hidden: false });

// a [a1, a2], b, c [c1]
const items: MenuRow[] = [
  row("c", 2, null, null),
  row("a", 0),
  row("b", 1),
  row("a2", 1, "a"),
  row("a1", 0, "a"),
  row("c1", 0, "c"),
];

describe("menuTree", () => {
  it("puts top-level items in order with their submenu items under them", () => {
    expect(
      menuTree(items).map((level) => [level.item.id, level.children.map((c) => c.id)]),
    ).toEqual([
      ["a", ["a1", "a2"]],
      ["b", []],
      ["c", ["c1"]],
    ]);
  });

  it("leaves out a submenu item whose parent isn't there", () => {
    const tree = menuTree([row("a", 0), row("x", 0, "gone")]);
    expect(tree.flatMap((level) => [level.item.id, ...level.children.map((c) => c.id)])).toEqual([
      "a",
    ]);
  });
});

describe("levelIds and withOrder", () => {
  it("reads and sets one level's order without touching the other", () => {
    expect(levelIds(items, null)).toEqual(["a", "b", "c"]);
    expect(levelIds(items, "a")).toEqual(["a1", "a2"]);
    const next = withOrder(items, "a", ["a2", "a1"]);
    expect(levelIds(next, "a")).toEqual(["a2", "a1"]);
    expect(levelIds(next, null)).toEqual(["a", "b", "c"]);
  });
});

describe("canIndent", () => {
  it("lets an item go under the top-level item above it", () => {
    expect(canIndent(items, "b")).toEqual({ ok: true, parentId: "a" });
  });

  it("refuses the first item, which has nothing above", () => {
    expect(canIndent(items, "a")).toMatchObject({ ok: false });
  });

  it("refuses an item with submenu items of its own, in plain words", () => {
    const result = canIndent([row("z", 0), ...items.map((r) => ({ ...r }))], "c");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.why).toMatch(/submenu of its own/);
  });

  it("refuses an item with no link", () => {
    const result = canIndent([row("a", 0), row("n", 1, null, null)], "n");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.why).toMatch(/link/);
  });

  it("refuses a submenu item and a full submenu above", () => {
    expect(canIndent(items, "a1").ok).toBe(false);
    const full = [
      row("p", 0),
      ...Array.from({ length: MENU_LIMITS.perParent }, (_, i) => row(`k${i}`, i, "p")),
      row("q", 1),
    ];
    expect(canIndent(full, "q")).toEqual({ ok: false, why: MENU_WORDS.perParent });
  });
});

describe("canOutdent and outdentOrder", () => {
  it("brings a submenu item out right after the item it was under", () => {
    expect(canOutdent(items, "a2")).toEqual({ ok: true, parentId: "a" });
    expect(outdentOrder(items, "a2")).toEqual(["a", "a2", "b", "c"]);
    expect(outdentOrder(items, "c1")).toEqual(["a", "b", "c", "c1"]);
    const next = outdented(items, "a1");
    expect(levelIds(next, null)).toEqual(["a", "a1", "b", "c"]);
    expect(levelIds(next, "a")).toEqual(["a2"]);
  });

  it("refuses a top-level item, and when the top is full", () => {
    expect(canOutdent(items, "b").ok).toBe(false);
    const full = [
      ...Array.from({ length: MENU_LIMITS.top }, (_, i) => row(`t${i}`, i)),
      row("s", 0, "t0"),
    ];
    expect(canOutdent(full, "s")).toEqual({ ok: false, why: MENU_WORDS.top });
  });

  it("puts an indented item last under its new parent", () => {
    const next = indented(items, "b", "a");
    expect(levelIds(next, "a")).toEqual(["a1", "a2", "b"]);
    expect(levelIds(next, null)).toEqual(["a", "c"]);
  });
});

describe("addProblem", () => {
  it("says why at each limit, hidden items counted", () => {
    expect(addProblem(items, null)).toBeNull();
    expect(addProblem(items, "a")).toBeNull();
    const tops = Array.from({ length: MENU_LIMITS.top }, (_, i) => ({
      ...row(`t${i}`, i),
      hidden: true,
    }));
    expect(addProblem(tops, null)).toBe(MENU_WORDS.top);
    const under = [
      row("p", 0),
      ...Array.from({ length: MENU_LIMITS.perParent }, (_, i) => row(`k${i}`, i, "p")),
    ];
    expect(addProblem(under, "p")).toBe(MENU_WORDS.perParent);
    const many = [
      ...Array.from({ length: 4 }, (_, i) => row(`t${i}`, i)),
      ...Array.from({ length: MENU_LIMITS.total - 4 }, (_, i) => row(`c${i}`, i, `t${i % 4}`)),
    ];
    expect(addProblem(many, null)).toBe(MENU_WORDS.total);
    expect(addProblem(many, "t0")).toBe(MENU_WORDS.total);
  });
});

describe("linkWords", () => {
  const choices = [
    { link: "/", words: "Home" },
    { link: "/#classes", words: "Home → Classes" },
    { link: "/press", words: "Press" },
  ];

  it("says where a link goes in plain words", () => {
    expect(linkWords(null, choices)).toBe("No link: it only opens its submenu");
    expect(linkWords("/#classes", choices)).toBe("Goes to Home → Classes");
    expect(linkWords("/press", choices)).toBe("Goes to Press");
    expect(linkWords("/gone", choices)).toBe("Goes to /gone");
    expect(linkWords("mailto:hi@example.com", choices)).toBe("Emails hi@example.com");
    expect(linkWords("https://shop.example.com/", choices)).toBe("Goes to shop.example.com");
    expect(linkWords("/classes", choices)).toBe("Goes to your upcoming classes");
  });
});
