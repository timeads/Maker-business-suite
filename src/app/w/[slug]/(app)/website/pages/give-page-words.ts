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
  /**
   * The home classes section's layout (null: rows, the default). Cards show
   * 3 classes, rows the next 3 dates. Always null for work.
   */
  homeLayout: "rows" | "cards" | null;
  /**
   * The home section's name in the automatic header (null: it isn't in the
   * header). The helper moves it to the new page.
   */
  homeNavLabel: string | null;
};

/** The header line: what really happens to the header link (the helpers move it). */
function headerLine(kind: GiveKind, facts: GiveFacts): string {
  const where = kind === "classes" ? "the classes" : "the work";
  if (facts.ownMenu) {
    return `In your menu, items that went to ${where} on your home page go to /${kind} instead.`;
  }
  if (!facts.homeHasSection) {
    return `The new page goes in your header as “${kind === "classes" ? "Classes" : "Work"}”.`;
  }
  if (facts.homeNavLabel) {
    return `This moves “${facts.homeNavLabel}” in the header to the new page.`;
  }
  return `The new page stays out of your header, like the ${kind} section on your home page.`;
}

/** Exactly what each helper changes, in the plan's words (docs/website-classes-work.md). */
export function giveChanges(kind: GiveKind, facts: GiveFacts): string[] {
  if (kind === "classes") {
    return [
      "A new page at /classes called “Classes”, with your upcoming classes as a card for each class, under the heading “Coming up”.",
      ...(facts.homeHasSection
        ? [
            `On your home page, the classes section shows ${
              facts.homeLayout === "cards" ? "3 classes" : "the next 3 dates"
            }, with a button “See all classes” that goes to /classes.`,
          ]
        : []),
      ...(facts.homeHasHero
        ? [
            facts.heroHasButton
              ? "The button at the top of your home page goes to /classes, keeping its words."
              : "The top of your home page gets a button “See upcoming classes” that goes to /classes.",
          ]
        : []),
      headerLine(kind, facts),
    ];
  }
  return [
    "A new page at /work called “Work”, with all your pieces under the heading “All work”, and your categories shown above them.",
    ...(facts.homeHasSection
      ? [
          "On your home page, the work section shows 6 pieces, with a button “See all work” that goes to /work.",
        ]
      : []),
    headerLine(kind, facts),
  ];
}

export const UNDO_WORDS =
  "You can undo it by hand: delete the page and clear the limit and button.";

type FactsSection = {
  type: string;
  hidden?: boolean;
  nav_label?: string | null;
  fields: Record<string, unknown>;
};

type FactsPage = {
  slug: string;
  sections: FactsSection[];
};

/** The home section the helper changes: as the server picks it, shown ones first, then in page order. */
function homeSection(sections: readonly FactsSection[], type: string): FactsSection | null {
  const ofType = sections.filter((s) => s.type === type);
  return ofType.find((s) => !s.hidden) ?? ofType[0] ?? null;
}

const navLabel = (section: FactsSection | null) => section?.nav_label?.trim() || null;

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
  const classes = homeSection(sections, "classes");
  const work = homeSection(sections, "work");
  return {
    classes: {
      ...base,
      homeHasSection: classes !== null,
      homeLayout: classes?.fields.layout === "cards" ? "cards" : classes ? "rows" : null,
      homeNavLabel: navLabel(classes),
    },
    work: {
      ...base,
      homeHasHero: false,
      homeHasSection: work !== null,
      homeLayout: null,
      homeNavLabel: navLabel(work),
    },
  };
}

/** Whether the site already has a page at that address. */
export const hasPage = (pages: readonly { slug: string }[], kind: GiveKind) =>
  pages.some((page) => page.slug === kind);
