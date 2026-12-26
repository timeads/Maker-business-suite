/**
 * Pure. Links to one category of the work (docs/website-classes-work.md):
 * `/<page slug>/<category slug>`, offered by the Button and menu link
 * pickers for every page with a work section that shows the categories
 * above its pieces (`show_filter`). Whether such a link leads anywhere is
 * `categoryLinkTarget` (`lib/website/categories.ts`); these are only the
 * editor's choices and words.
 */

import { categoryLinkParts } from "@/lib/website/sections";

export type LinkCategory = { id: string; slug: string; name: string };

/** A page as the pickers read it: its sections, with their fields where known. */
export type CategoryLinkPage = {
  title: string;
  slug: string;
  sections: { type: string; fields?: Record<string, unknown>; hidden?: boolean }[];
};

/** Whether a link has the category form `/<page>/<category>` (`categoryLinkParts`). */
export function isCategoryLink(link: string | null | undefined): boolean {
  return typeof link === "string" && categoryLinkParts(link) !== null;
}

/** Whether the page has a shown work section showing the categories (never home). */
export function showsCategories(page: CategoryLinkPage): boolean {
  return (
    page.slug !== "" &&
    page.sections.some(
      (s) => s.type === "work" && s.hidden !== true && s.fields?.show_filter === true,
    )
  );
}

export type CategoryChoice = { link: string; words: string; page: string; name: string };

/**
 * Every category under every page that shows them, in page order then the
 * categories' own order: "Work → Vases" goes to `/work/vases`.
 */
export function categoryChoices(
  pages: readonly CategoryLinkPage[],
  categories: readonly LinkCategory[],
): CategoryChoice[] {
  const out: CategoryChoice[] = [];
  for (const page of pages) {
    if (!showsCategories(page)) continue;
    const name = page.title.trim() || `/${page.slug}`;
    for (const category of categories) {
      const own = category.name.trim() || category.slug;
      out.push({
        link: `/${page.slug}/${category.slug}`,
        words: `${name} → ${own}`,
        page: name,
        name: own,
      });
    }
  }
  return out;
}

/** `categoryLinkTarget`'s answers. */
export type CategoryTarget =
  "ok" | "missing_page" | "class_page" | "no_filter" | "missing_category" | "empty_category";

/** What the editor says about a category link that won't lead where it should; null when fine. */
export function categoryWarning(target: CategoryTarget | string, what = "link"): string | null {
  switch (target) {
    case "missing_page":
      return `That page isn't on your site, so the ${what} won't go anywhere.`;
    case "class_page":
      return "That's the address of one class's own page. To link to your classes, use Classes.";
    case "no_filter":
      return `That page doesn't show your categories above its pieces, so the ${what} won't go anywhere. Tick “Show the categories above the pieces” on its work section.`;
    case "missing_category":
      return `That category isn't there any more, so the ${what} won't go anywhere.`;
    case "empty_category":
      return `That category has no pieces showing yet, so the ${what} leads to an empty list.`;
    default:
      return null;
  }
}
