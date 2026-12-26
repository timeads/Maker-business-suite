/**
 * Pure. The header menu a maker arranges herself (docs/website-menu.md, the
 * contract's §4.6): the rules an item is held to on save (the TypeScript twin
 * of `private.website_menu_item_ok`), when an item is finished, what the
 * answer's `menu` carries (the twin of the snapshot's `menu`), and the
 * automatic header (§4.2) that "Arrange it myself" starts from.
 *
 * A label's length is counted in code points after trimming, as the site and
 * the database count it (`char_length(btrim)`: an emoji is one), not in UTF-16
 * units. Blank is what `trim()` takes off, as `private.website_trim`. An empty
 * link ('') is no link, as the site reads it.
 */

import {
  effectiveAnchor,
  isUuid,
  linkOk,
  linkTarget,
  type CategoryLinkTarget,
  type LinkCatalog,
  type LinkTarget,
} from "./sections";

/** How many items the menu may hold, and how long a label may be. Hidden items count too. */
export const MENU_LIMITS = { top: 8, perParent: 10, total: 40, label: 30 } as const;

/** An item as stored (`website_menu_items`), as the editor reads it. */
export type MenuRow = {
  id: string;
  /** Null for an item along the top; else the top-level item it sits under. */
  parent_id: string | null;
  position: number;
  label: string;
  link: string | null;
  hidden: boolean;
};

/** A submenu item in the answer (§4.6): always a link. */
export type MenuChild = { id: string; label: string; link: string };

/** A top-level item in the answer (§4.6). A null link only opens its submenu. */
export type MenuItem = { id: string; label: string; link: string | null; children: MenuChild[] };

/** An item of the automatic header (§4.2), as "Arrange it myself" would copy it. */
export type AutomaticItem = { label: string; link: string };

/** A label's length as the site and the database count it: code points, after trimming (`char_length(btrim)`). */
const chars = (value: string) => [...value.trim()].length;
/** An empty link is no link (§4.6, as the site reads it). */
const noEmpty = (link: string | null | undefined): string | null =>
  link === "" || link == null ? null : link;
const blank = (value: string | null | undefined) =>
  typeof value !== "string" || value.trim() === "";

/**
 * The refusals, word for word the database's (`private.website_menu_item_ok`,
 * `website_menu_counts_ok`, `website_menu_shown_ok`), held equal by
 * tests/db/website-menu-twin.test.ts.
 */
export const MENU_WORDS = {
  label: `A menu label can be up to ${MENU_LIMITS.label} characters.`,
  link: "That link won't work on your site. Use a page of your site (like /press), a part of a page (like /#classes), an https:// address or a mailto: email address.",
  childLink: "An item in a submenu needs a link.",
  top: `Your menu can have up to ${MENU_LIMITS.top} items along the top, hidden ones counted.`,
  perParent: `A submenu can have up to ${MENU_LIMITS.perParent} items, hidden ones counted.`,
  total: `Your menu can have up to ${MENU_LIMITS.total} items in all, hidden ones counted.`,
  shownTop: `Your menu can show up to ${MENU_LIMITS.top} items along the top. Hide or delete one first.`,
  shownPerParent: `A submenu can show up to ${MENU_LIMITS.perParent} items. Hide or delete one first.`,
  shownTotal: `Your menu can show up to ${MENU_LIMITS.total} items in all. Hide or delete one first.`,
  /** The editor's note on a menu over the limits (a restore can leave one, the extra items hidden). */
  over: `You have more items than a menu can show (${MENU_LIMITS.top} along the top, ${MENU_LIMITS.perParent} under one, ${MENU_LIMITS.total} in all, hidden ones counted). Delete some hidden ones to add more.`,
} as const;

/**
 * Why an item can't be saved, in plain words, or null when it can. An empty
 * label is not a refusal: the item is only unfinished. The twin of
 * `private.website_menu_item_ok(p_parent_is_top, p_label, p_link)`; held equal
 * by the shared cases in `tests/fixtures/website-menu-cases.json`.
 */
export function menuItemProblem(
  parentIsTop: boolean,
  label: string,
  link: string | null,
): string | null {
  const to = noEmpty(link);
  if (typeof label === "string" && chars(label) > MENU_LIMITS.label) return MENU_WORDS.label;
  if (to !== null && !linkOk(to)) return MENU_WORDS.link;
  if (!parentIsTop && to === null) return MENU_WORDS.childLink;
  return null;
}

type Counted = { id: string; parent_id: string | null };

/** Which limit the items pass first (top, then under one, then in all), or null. */
function overLimit(items: readonly Counted[]): "top" | "perParent" | "total" | null {
  const tops = items.filter((item) => item.parent_id === null);
  if (tops.length > MENU_LIMITS.top) return "top";
  const under = new Map<string, number>();
  for (const item of items) {
    if (item.parent_id !== null) under.set(item.parent_id, (under.get(item.parent_id) ?? 0) + 1);
  }
  if ([...under.values()].some((n) => n > MENU_LIMITS.perParent)) return "perParent";
  if (items.length > MENU_LIMITS.total) return "total";
  return null;
}

/**
 * The limits over every item, hidden ones included, after an item is added
 * or moved to another level: plain words, or null when within them. The twin
 * of `private.website_menu_counts_ok`.
 */
export function countsProblem(items: readonly Counted[]): string | null {
  const over = overLimit(items);
  return over ? MENU_WORDS[over] : null;
}

const SHOWN_WORDS = {
  top: MENU_WORDS.shownTop,
  perParent: MENU_WORDS.shownPerParent,
  total: MENU_WORDS.shownTotal,
} as const;

/**
 * The limits over the items not hidden, after a hidden item is shown again:
 * plain words, or null when the shown ones stay within them. A restore can
 * leave more items than the limits (the extra ones hidden); this is all that
 * showing one again is held to. The twin of `private.website_menu_shown_ok`.
 */
export function shownCountsProblem(
  items: readonly (Counted & { hidden: boolean })[],
): string | null {
  const over = overLimit(items.filter((item) => !item.hidden));
  return over ? SHOWN_WORDS[over] : null;
}

type ItemLike = { parent_id: string | null; label: string; link: string | null; hidden?: boolean };

const labelOk = (label: string) => !blank(label) && chars(label) <= MENU_LIMITS.label;

/** A submenu item that would show: shown, labelled, and a link of the contract's forms. */
const childShows = (child: ItemLike) => {
  const to = noEmpty(child.link);
  return child.hidden !== true && labelOk(child.label) && to !== null && linkOk(to);
};

/**
 * Whether an item is finished (its own hidden switch aside): a label, and a
 * link of the contract's forms; a top-level item may instead have no link and
 * at least one shown, finished submenu item.
 */
export function menuItemFinished(item: ItemLike, children: readonly ItemLike[] = []): boolean {
  return itemMissing(item, children).length === 0;
}

/**
 * What an unfinished item still needs, in plain words for the editor's "Not
 * finished: it won't show on your site or in the preview until it has …".
 * Empty when it is finished.
 */
export function itemMissing(item: ItemLike, children: readonly ItemLike[] = []): string[] {
  const missing: string[] = [];
  if (blank(item.label)) missing.push("a label");
  else if (chars(item.label) > MENU_LIMITS.label) {
    missing.push(`a label of up to ${MENU_LIMITS.label} characters`);
  }
  const to = noEmpty(item.link);
  if (to !== null && !linkOk(to)) missing.push("a link that works");
  else if (to === null) {
    if (item.parent_id !== null) missing.push("a link");
    else if (!children.some(childShows)) missing.push("a link or a submenu item");
  }
  return missing;
}

const byPosition = (a: MenuRow, b: MenuRow) => a.position - b.position || a.id.localeCompare(b.id);

/**
 * The answer's `menu` (§4.6) from every stored item: only shown, finished
 * items, two levels (a submenu item under a submenu item, or under an item
 * that isn't there, is left out), the children of a hidden or left-out item
 * left out, in order, within the limits and with each id once, labels
 * without their outer blanks. Null when nothing is left, which the site reads
 * as the automatic header. The twin of `private.website_menu_json` (sent only
 * while `own_menu` is on), held equal by tests/db/website-menu-twin.test.ts
 * over tests/fixtures/website-menu-answer-cases.json.
 */
export function publicMenu(items: readonly MenuRow[]): MenuItem[] | null {
  const rows = [...items].filter((row) => isUuid(row.id)).sort(byPosition);
  const seen = new Set<string>();
  const once = (row: MenuRow) => {
    const id = row.id.toLowerCase();
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  };
  const tops = rows.filter((row) => row.parent_id === null && once(row));
  const topIds = new Set(tops.map((row) => row.id));
  const childrenOf = new Map<string, MenuRow[]>();
  for (const row of rows) {
    if (row.parent_id === null || !topIds.has(row.parent_id) || !once(row)) continue;
    const list = childrenOf.get(row.parent_id) ?? [];
    list.push(row);
    childrenOf.set(row.parent_id, list);
  }

  const menu: MenuItem[] = [];
  let used = 0;
  for (const top of tops) {
    if (menu.length >= MENU_LIMITS.top || used >= MENU_LIMITS.total) break;
    const link = noEmpty(top.link);
    if (top.hidden || !labelOk(top.label)) continue;
    if (link !== null && !linkOk(link)) continue;
    const room = MENU_LIMITS.total - used - 1;
    const children: MenuChild[] = (childrenOf.get(top.id) ?? [])
      .filter(childShows)
      .slice(0, Math.min(MENU_LIMITS.perParent, room))
      .map((child) => ({ id: child.id, label: child.label.trim(), link: child.link as string }));
    if (link === null && children.length === 0) continue;
    menu.push({ id: top.id, label: top.label.trim(), link, children });
    used += 1 + children.length;
  }
  return menu.length > 0 ? menu : null;
}

/** The first `max` characters (as the database counts them), trimmed. */
const cut = (value: string, max: number) => [...value.trim()].slice(0, max).join("").trimEnd();

/** "press-kit" → "Press kit": a label for a page whose title went missing. */
const titleFromSlug = (slug: string) => {
  const words = slug.replace(/-/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
};

type AutoPage = {
  slug: string;
  title: string | null;
  in_nav: boolean;
  nav_label: string | null;
  sections: {
    type: string;
    anchor: string | null;
    nav_label: string | null;
    hidden?: boolean;
    finished?: boolean;
  }[];
};

/**
 * The automatic header (§4.2) from the editor's pages, as the site shows it
 * today: home's shown, finished sections with a menu name, in page order,
 * linking to `/#<anchor>` (the section's own, else its kind's; one with
 * neither has nowhere to go and is left out), then the other pages listed in
 * the header (`in_nav`), in order, linking to `/<slug>` and named by their
 * menu name, else their title. Labels are cut to 30 characters, and no more
 * than 8 items are made (the menu's own limit): the twin of what
 * `website_start_menu` copies. With `{ all: true }` every item is kept, for
 * showing the whole automatic header as it is now.
 */
export function automaticMenu(
  pages: readonly AutoPage[],
  options: { all?: boolean } = {},
): AutomaticItem[] {
  const items: AutomaticItem[] = [];
  const home = pages.find((page) => page.slug === "");
  for (const section of home?.sections ?? []) {
    if (section.hidden === true || section.finished === false) continue;
    if (blank(section.nav_label)) continue;
    const anchor = effectiveAnchor(section);
    if (!anchor) continue;
    items.push({ label: cut(section.nav_label as string, MENU_LIMITS.label), link: `/#${anchor}` });
  }
  for (const page of pages) {
    if (page.slug === "" || !page.in_nav) continue;
    const name = !blank(page.nav_label)
      ? (page.nav_label as string)
      : !blank(page.title)
        ? (page.title as string)
        : titleFromSlug(page.slug);
    items.push({ label: cut(name, MENU_LIMITS.label), link: `/${page.slug}` });
  }
  return options.all === true ? items : items.slice(0, MENU_LIMITS.top);
}

/**
 * Where a menu item's link goes, for the editor's "that page or section isn't
 * there" warning: `linkTarget` read from home, whatever page is being edited
 * (in the menu `#<anchor>` is home's section, the same as `/#<anchor>`), or
 * "none" for an item with no link (it only opens its submenu). A category
 * link (§4.7) is checked against `catalog` when it is given.
 */
export function menuLinkTarget(
  link: string | null,
  pages: Parameters<typeof linkTarget>[1],
  catalog?: LinkCatalog,
): LinkTarget | CategoryLinkTarget | "none" {
  const to = noEmpty(link);
  return to === null ? "none" : linkTarget(to, pages, "", catalog);
}
