/**
 * Pure. The words of the two helpers' confirms ("Give classes their own
 * page", "Give your work its own page"; docs/website-classes-work.md), and
 * the facts they are worked out from.
 */

export type GiveKind = "classes" | "work";

/** What the site looks like now, so the confirm says only what will really change. */
export type GiveFacts = {
  /** The header is the workspace's own menu (Website → Menu). */
  ownMenu: boolean;
  /** The home page has a classes / work section. */
  homeHasSection: boolean;
  /** The home page starts with a hero (classes only: its button is pointed at the page). */
  homeHasHero: boolean;
  /** That hero already has a button (it keeps its words). */
  heroHasButton: boolean;
};

/** Exactly what each helper changes, in the plan's words (docs/website-classes-work.md). */
export function giveChanges(kind: GiveKind, facts: GiveFacts): string[] {
  if (kind === "classes") {
    return [
      "A new page at /classes called “Classes”, with your upcoming classes as a card for each class, under the heading “Coming up”.",
      ...(facts.homeHasSection
        ? [
            "On your home page, the classes section shows the next 3 dates, with a button “See all classes” that goes to /classes.",
          ]
        : []),
      ...(facts.homeHasHero
        ? [
            facts.heroHasButton
              ? "The button at the top of your home page goes to /classes, keeping its words."
              : "The top of your home page gets a button “See upcoming classes” that goes to /classes.",
          ]
        : []),
      facts.ownMenu
        ? "In your menu, items that went to the classes on your home page go to /classes instead."
        : "The new page goes in your header as “Classes”, in place of any link to the classes on your home page.",
    ];
  }
  return [
    "A new page at /work called “Work”, with all your pieces under the heading “All work”, and your categories shown above them.",
    ...(facts.homeHasSection
      ? [
          "On your home page, the work section shows 6 pieces, with a button “See all work” that goes to /work.",
        ]
      : []),
    facts.ownMenu
      ? "In your menu, items that went to the work on your home page go to /work instead."
      : "The new page goes in your header, in place of any link to the work on your home page.",
  ];
}

export const UNDO_WORDS =
  "You can undo it by hand: delete the page and clear the limit and button.";

type FactsPage = {
  slug: string;
  sections: { type: string; fields: Record<string, unknown> }[];
};

/** The facts each confirm needs, read from the pages as the editor has them. */
export function giveFacts(
  pages: readonly FactsPage[],
  ownMenu: boolean,
): Record<GiveKind, GiveFacts> {
  const home = pages.find((page) => page.slug === "");
  const sections = home?.sections ?? [];
  const hero = sections[0]?.type === "hero" ? sections[0] : null;
  const button = hero?.fields.button as { label?: string; link?: string } | null | undefined;
  const heroHasButton = Boolean(button && (button.label ?? "").trim());
  const base = { ownMenu, homeHasHero: hero !== null, heroHasButton };
  return {
    classes: { ...base, homeHasSection: sections.some((s) => s.type === "classes") },
    work: { ...base, homeHasHero: false, homeHasSection: sections.some((s) => s.type === "work") },
  };
}

/** Whether the site already has a page at that address. */
export const hasPage = (pages: readonly { slug: string }[], kind: GiveKind) =>
  pages.some((page) => page.slug === kind);
