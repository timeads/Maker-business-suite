import { describe, expect, it } from "vitest";
import { giveChanges, giveFacts, hasPage } from "./give-page-words";

type S = {
  type: string;
  hidden?: boolean;
  nav_label?: string | null;
  fields?: Record<string, unknown>;
};
const home = (...sections: S[]) => ({
  slug: "",
  sections: sections.map((s) => ({ ...s, fields: s.fields ?? {} })),
});

describe("giveFacts", () => {
  it("reads the home page's hero, its button and the two sections", () => {
    const facts = giveFacts(
      [
        home(
          { type: "hero", fields: { button: { label: "Book", link: "/#classes" } } },
          { type: "classes", nav_label: "Classes" },
        ),
      ],
      false,
    );
    expect(facts.classes).toEqual({
      ownMenu: false,
      homeHasHero: true,
      heroHasButton: true,
      homeHasSection: true,
      homeLayout: "rows",
      homeNavLabel: "Classes",
    });
    // The work helper never changes the hero.
    expect(facts.work.homeHasHero).toBe(false);
    expect(facts.work.homeHasSection).toBe(false);
    expect(facts.work.homeLayout).toBeNull();
    expect(facts.work.homeNavLabel).toBeNull();
  });

  it("reads the section the helper changes: shown ones first, with its layout and header name", () => {
    const facts = giveFacts(
      [
        home(
          { type: "classes", hidden: true, nav_label: "Hidden", fields: { layout: "rows" } },
          { type: "classes", nav_label: " Workshops ", fields: { layout: "cards" } },
          { type: "work", nav_label: "  " },
        ),
      ],
      false,
    );
    expect(facts.classes.homeLayout).toBe("cards");
    expect(facts.classes.homeNavLabel).toBe("Workshops");
    expect(facts.work.homeHasSection).toBe(true);
    expect(facts.work.homeNavLabel).toBeNull();
    // No classes section: no layout.
    expect(giveFacts([home({ type: "hero" })], false).classes.homeLayout).toBeNull();
  });

  it("counts a hero only when it is first, and a button only with words", () => {
    const facts = giveFacts(
      [home({ type: "text" }, { type: "hero", fields: { button: { label: " ", link: "/" } } })],
      true,
    );
    expect(facts.classes.homeHasHero).toBe(false);
    expect(facts.classes.heroHasButton).toBe(false);
    expect(facts.classes.ownMenu).toBe(true);
  });
});

describe("giveChanges", () => {
  const all = {
    ownMenu: false,
    homeHasSection: true,
    homeHasHero: true,
    heroHasButton: false,
    homeLayout: null,
    homeNavLabel: "Classes",
  } as const;

  it("lists every change the classes helper makes", () => {
    const lines = giveChanges("classes", all);
    expect(lines).toHaveLength(4);
    expect(lines[0]).toMatch(/\/classes called “Classes”/);
    expect(lines[1]).toMatch(/next 3 dates.*“See all classes”/);
    expect(lines[2]).toMatch(/“See upcoming classes”/);
    expect(lines[3]).toBe("This moves “Classes” in the header to the new page.");
  });

  it("says “the next 3 dates” for rows and “3 classes” for cards", () => {
    expect(giveChanges("classes", { ...all, homeLayout: "rows" })[1]).toMatch(/the next 3 dates/);
    expect(giveChanges("classes", all)[1]).toMatch(/the next 3 dates/);
    const cards = giveChanges("classes", { ...all, homeLayout: "cards" })[1];
    expect(cards).toMatch(/shows 3 classes, with/);
    expect(cards).not.toMatch(/dates/);
  });

  it("says the header link moves only when it does", () => {
    expect(giveChanges("classes", { ...all, homeNavLabel: "Workshops" })[3]).toBe(
      "This moves “Workshops” in the header to the new page.",
    );
    const out = giveChanges("classes", { ...all, homeNavLabel: null })[3];
    expect(out).toMatch(/stays out of your header/);
    expect(out).not.toMatch(/moves/);
    expect(
      giveChanges("classes", { ...all, homeHasSection: false, homeNavLabel: null }).at(-1),
    ).toBe("The new page goes in your header as “Classes”.");
    expect(giveChanges("work", { ...all, homeHasSection: false, homeNavLabel: null }).at(-1)).toBe(
      "The new page goes in your header as “Work”.",
    );
    expect(giveChanges("work", { ...all, homeNavLabel: "Pieces" }).at(-1)).toBe(
      "This moves “Pieces” in the header to the new page.",
    );
    // Her own menu: only menu items are re-pointed.
    expect(giveChanges("classes", { ...all, ownMenu: true }).at(-1)).toMatch(/^In your menu/);
  });

  it("leaves out what isn't there and speaks of her menu when she has one", () => {
    const lines = giveChanges("classes", {
      ...all,
      homeHasSection: false,
      homeHasHero: false,
      ownMenu: true,
    });
    expect(lines).toHaveLength(2);
    expect(lines[1]).toMatch(/In your menu/);
  });

  it("keeps the hero's words when it has a button", () => {
    expect(giveChanges("classes", { ...all, heroHasButton: true })[2]).toMatch(/keeping its words/);
  });

  it("lists the work helper's changes, never the hero", () => {
    const lines = giveChanges("work", all);
    expect(lines).toHaveLength(3);
    expect(lines[0]).toMatch(/\/work called “Work”.*categories/);
    expect(lines[1]).toMatch(/6 pieces.*“See all work”/);
    expect(lines.join(" ")).not.toMatch(/top of your home page/);
  });
});

describe("hasPage", () => {
  it("knows a page by its address", () => {
    expect(hasPage([{ slug: "" }, { slug: "classes" }], "classes")).toBe(true);
    expect(hasPage([{ slug: "" }], "work")).toBe(false);
  });
});
