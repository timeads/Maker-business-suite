import { describe, expect, it } from "vitest";
import { giveChanges, giveFacts, hasPage } from "./give-page-words";

const home = (...sections: { type: string; fields?: Record<string, unknown> }[]) => ({
  slug: "",
  sections: sections.map((s) => ({ type: s.type, fields: s.fields ?? {} })),
});

describe("giveFacts", () => {
  it("reads the home page's hero, its button and the two sections", () => {
    const facts = giveFacts(
      [
        home(
          { type: "hero", fields: { button: { label: "Book", link: "/#classes" } } },
          { type: "classes" },
        ),
      ],
      false,
    );
    expect(facts.classes).toEqual({
      ownMenu: false,
      homeHasHero: true,
      heroHasButton: true,
      homeHasSection: true,
    });
    // The work helper never changes the hero.
    expect(facts.work.homeHasHero).toBe(false);
    expect(facts.work.homeHasSection).toBe(false);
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
  const all = { ownMenu: false, homeHasSection: true, homeHasHero: true, heroHasButton: false };

  it("lists every change the classes helper makes", () => {
    const lines = giveChanges("classes", all);
    expect(lines).toHaveLength(4);
    expect(lines[0]).toMatch(/\/classes called “Classes”/);
    expect(lines[1]).toMatch(/next 3 dates.*“See all classes”/);
    expect(lines[2]).toMatch(/“See upcoming classes”/);
    expect(lines[3]).toMatch(/header/);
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
