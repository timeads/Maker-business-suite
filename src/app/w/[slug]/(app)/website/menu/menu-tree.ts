/**
 * Pure. The menu editor's own sums over the stored items
 * (docs/website-menu.md): the two levels in order, which moves an item may
 * make (up and down within its level, into the submenu above, out of its
 * submenu), where room is left under the limits, and a link in plain words.
 * The database checks every one of these again; these only decide which
 * buttons are on and what they say.
 */

import { MENU_LIMITS, MENU_WORDS, type MenuRow } from "@/lib/website/menu";

export type MenuLevel = { item: MenuRow; children: MenuRow[] };

const byPosition = (a: MenuRow, b: MenuRow) => a.position - b.position || a.id.localeCompare(b.id);

/**
 * Top-level items in order, each with its submenu items in order. A submenu
 * item whose parent isn't there is left out, as the site leaves it out.
 */
export function menuTree(items: readonly MenuRow[]): MenuLevel[] {
  const sorted = [...items].sort(byPosition);
  return sorted
    .filter((row) => row.parent_id === null)
    .map((item) => ({
      item,
      children: sorted.filter((row) => row.parent_id === item.id),
    }));
}

/** The ids at one level, in order: the top (null) or under one item. */
export function levelIds(items: readonly MenuRow[], parentId: string | null): string[] {
  return [...items]
    .filter((row) => row.parent_id === parentId)
    .sort(byPosition)
    .map((row) => row.id);
}

/** The items with one level put in the order given (positions 0, 1, 2…). */
export function withOrder(
  items: readonly MenuRow[],
  parentId: string | null,
  ids: readonly string[],
): MenuRow[] {
  const at = new Map(ids.map((id, index) => [id, index]));
  return items.map((row) =>
    row.parent_id === parentId && at.has(row.id) ? { ...row, position: at.get(row.id)! } : row,
  );
}

export type Move = { ok: true; parentId: string } | { ok: false; why: string };

/**
 * "Move into the submenu above": a top-level item goes last under the
 * top-level item above it. Not the first item (nothing above), not one with
 * submenu items of its own (only two levels), not one with no link (a
 * submenu item has to go somewhere), and not into a full submenu.
 */
export function canIndent(items: readonly MenuRow[], id: string): Move {
  const tree = menuTree(items);
  const index = tree.findIndex((level) => level.item.id === id);
  if (index < 0) return { ok: false, why: "It's already in a submenu." };
  if (index === 0) return { ok: false, why: "There's no item above it to go under." };
  const { item, children } = tree[index]!;
  if (children.length > 0) {
    return {
      ok: false,
      why: "It has a submenu of its own, and a submenu can't go inside another. Move its submenu items out first.",
    };
  }
  if (item.link === null) {
    return {
      ok: false,
      why: "Give it a link first: an item in a submenu needs somewhere to go.",
    };
  }
  const above = tree[index - 1]!;
  if (above.children.length >= MENU_LIMITS.perParent)
    return { ok: false, why: MENU_WORDS.perParent };
  return { ok: true, parentId: above.item.id };
}

/** "Move out of the submenu": a submenu item, while there's room along the top. */
export function canOutdent(items: readonly MenuRow[], id: string): Move {
  const row = items.find((one) => one.id === id);
  if (!row || row.parent_id === null) return { ok: false, why: "It's already along the top." };
  if (items.filter((one) => one.parent_id === null).length >= MENU_LIMITS.top) {
    return { ok: false, why: MENU_WORDS.top };
  }
  return { ok: true, parentId: row.parent_id };
}

/**
 * The order of the top level once a submenu item has come out of its
 * submenu: right after the item it was under.
 */
export function outdentOrder(items: readonly MenuRow[], id: string): string[] {
  const row = items.find((one) => one.id === id);
  const tops = levelIds(items, null).filter((one) => one !== id);
  if (!row?.parent_id) return [...tops, id];
  const at = tops.indexOf(row.parent_id);
  if (at < 0) return [...tops, id];
  return [...tops.slice(0, at + 1), id, ...tops.slice(at + 1)];
}

/** The items once one has moved into the submenu above (last under it). */
export function indented(items: readonly MenuRow[], id: string, parentId: string): MenuRow[] {
  const last = items
    .filter((one) => one.parent_id === parentId)
    .reduce((max, one) => Math.max(max, one.position), -1);
  return items.map((row) =>
    row.id === id ? { ...row, parent_id: parentId, position: last + 1 } : row,
  );
}

/** The items once a submenu item has come out, placed after its parent. */
export function outdented(items: readonly MenuRow[], id: string): MenuRow[] {
  const order = outdentOrder(items, id);
  const moved = items.map((row) => (row.id === id ? { ...row, parent_id: null } : row));
  return withOrder(moved, null, order);
}

/**
 * Why nothing more can be added (at the top, or under one item), in plain
 * words, or null while there's room. Hidden items count, as on save.
 */
export function addProblem(items: readonly MenuRow[], parentId: string | null): string | null {
  if (items.length >= MENU_LIMITS.total) return MENU_WORDS.total;
  if (parentId === null) {
    return items.filter((one) => one.parent_id === null).length >= MENU_LIMITS.top
      ? MENU_WORDS.top
      : null;
  }
  return items.filter((one) => one.parent_id === parentId).length >= MENU_LIMITS.perParent
    ? MENU_WORDS.perParent
    : null;
}

/** A link in plain words: where a person goes when they tap the item. */
export function linkWords(
  link: string | null,
  choices: readonly { link: string; words: string }[],
): string {
  if (link === null) return "No link: it only opens its submenu";
  if (link === "") return "No link yet";
  if (link.startsWith("mailto:")) return `Emails ${link.slice(7)}`;
  if (link.startsWith("https://")) return `Goes to ${link.slice(8).replace(/\/$/, "")}`;
  if (link === "/classes") return "Goes to your upcoming classes";
  const choice = choices.find((one) => one.link === link);
  if (choice) return `Goes to ${choice.words}`;
  return `Goes to ${link}`;
}
