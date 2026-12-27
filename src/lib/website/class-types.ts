/**
 * Pure. Classes sections by class type (contract §4.8,
 * docs/website-classes-by-type.md).
 *
 * A classes section keeps the class types it shows by id
 * (`fields.class_type_ids`: null is every class). The answer writes them as
 * the types' slugs as they are NOW (`class_types`), from the workspace's
 * class types read when the content is asked for
 * (`website_published_content` / `website_draft_content` carry
 * `class_type_slugs`, id → slug), so renaming a type or changing its slug
 * never breaks a section, even one published before. A type deleted since is
 * left out; if none is left the list is `[]` and the site shows the section's
 * `empty_text`.
 *
 * The editor's warnings live here too: a section whose chosen types were all
 * deleted, and a class type with coming dates that no shown classes section
 * on any page shows.
 */

import { MAX_CLASS_TYPES, anchorFrom, isUuid } from "./sections";

/** id (lowercase) → slug, from a content row's `class_type_slugs`; anything else is left out. */
export function classTypeSlugMap(raw: unknown): Map<string, string> {
  const out = new Map<string, string>();
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [id, slug] of Object.entries(raw as Record<string, unknown>)) {
    if (isUuid(id) && typeof slug === "string" && slug !== "") out.set(id.toLowerCase(), slug);
  }
  return out;
}

/**
 * A section's `class_types` for the answer: null when it shows every class
 * (`class_type_ids` not a list), else the slugs of the types still there,
 * each once, in the section's order, at most 20 (possibly `[]`).
 */
export function classTypesOut(ids: unknown, slugs: ReadonlyMap<string, string>): string[] | null {
  if (!Array.isArray(ids)) return null;
  const out: string[] = [];
  for (const id of ids) {
    if (!isUuid(id)) continue;
    const slug = slugs.get(id.toLowerCase());
    if (slug && !out.includes(slug)) out.push(slug);
    if (out.length >= MAX_CLASS_TYPES) break;
  }
  return out;
}

/** A class type as the editor knows it (a Bookings workshop of the workspace). */
export type ClassType = {
  id: string;
  name: string;
  slug: string;
  /** Active and not sold through the shop: on the site's class list (§2.1), so offered to tick. */
  offered: boolean;
  /** Has a public date still to come (on the site's class list). */
  hasComingDates: boolean;
};

/** The ids a section names, lowercased; null when it shows every class. */
export function chosenIds(fields: { class_type_ids?: unknown }): string[] | null {
  const ids = fields.class_type_ids;
  if (!Array.isArray(ids)) return null;
  return ids.filter((id): id is string => isUuid(id)).map((id) => id.toLowerCase());
}

/**
 * A section's ticked types, kept to those still in Bookings: a type deleted
 * since drops off as soon as the list is changed. Types still there but no
 * longer offered (put away, or sold through the shop) stay, as they were
 * picked.
 */
export function tidyChosen(ids: readonly string[], types: readonly ClassType[]): string[] {
  const known = new Set(types.map((type) => type.id.toLowerCase()));
  return ids.filter((id) => known.has(id.toLowerCase()));
}

/**
 * The editor's note for a classes section that names types none of which is
 * in Bookings any more (it then shows its "When nothing is on" words), or
 * that names none at all; null when it shows something.
 */
export function chosenTypesNote(
  fields: { class_type_ids?: unknown },
  types: readonly ClassType[],
): string | null {
  const ids = chosenIds(fields);
  if (ids === null) return null;
  if (ids.length === 0) {
    return "No kinds of class are ticked, so this section shows its “When nothing is on” words.";
  }
  if (tidyChosen(ids, types).length === 0) {
    return "The kinds of class this section showed aren't in Bookings any more, so it shows its “When nothing is on” words. Tick the ones to show, or choose “All classes”.";
  }
  return null;
}

type ShownSection = { type: string; hidden?: boolean; fields: { class_type_ids?: unknown } };

/**
 * The offered class types with coming dates that no shown classes section on
 * any page shows, in the order given: a new kind of class nobody would see.
 * Nothing when the site has no shown classes section at all (then it shows no
 * classes by choice).
 */
export function typesShownNowhere(
  pages: readonly { sections: readonly ShownSection[] }[],
  types: readonly ClassType[],
): ClassType[] {
  const shown = pages
    .flatMap((page) => page.sections)
    .filter((section) => section.type === "classes" && !section.hidden);
  if (shown.length === 0) return [];
  const lists = shown.map((section) => chosenIds(section.fields));
  if (lists.some((ids) => ids === null)) return [];
  const covered = new Set(lists.flatMap((ids) => ids ?? []));
  return types.filter(
    (type) => type.offered && type.hasComingDates && !covered.has(type.id.toLowerCase()),
  );
}

/** "Printmaking", "Printmaking and Weaving", "A, B and C". */
const names = (types: readonly ClassType[]) => {
  const all = types.map((type) => `“${type.name.trim() || type.slug}”`);
  if (all.length <= 1) return all[0] ?? "";
  return `${all.slice(0, -1).join(", ")} and ${all[all.length - 1]}`;
};

/** The warning for `typesShownNowhere`, or null when every kind of class shows somewhere. */
export function shownNowhereNote(types: readonly ClassType[]): string | null {
  if (types.length === 0) return null;
  const one = types.length === 1;
  return `${names(types)} ${one ? "has" : "have"} dates coming up but ${one ? "isn't" : "aren't"} shown in any classes section on your site. Tick ${one ? "it" : "them"} in a classes section, or set one to “All classes”.`;
}

/**
 * The anchor a new classes section takes from its heading ("Printmaking" →
 * `printmaking`), never one in `taken` (the page's other sections'); with no
 * heading yet, the next free `classes-<n>`.
 */
export function anchorFromHeading(heading: string, taken: ReadonlySet<string>): string {
  return anchorFrom(heading.trim() || "classes", taken);
}
