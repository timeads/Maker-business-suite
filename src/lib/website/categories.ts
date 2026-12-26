/**
 * Pure. The categories a maker sorts her work into (docs/website-classes-work.md,
 * the contract's §4.7): the limits, the rule a category is held to on save
 * (the TypeScript twin of `private.website_category_ok`, held equal over the
 * shared cases in `tests/fixtures/website-category-cases.json`), and the
 * editor's warnings for a `/<page>/<category>` link and for "Show the
 * categories above the pieces".
 *
 * Lengths are counted in code points after trimming, as the site and the
 * database count them (`char_length(btrim)`: an emoji is one).
 */

import { RESERVED_SLUGS } from "./sections";

export {
  SHOW_FILTER_WORDS,
  categoryLinkParts,
  categoryLinkTarget,
  showFilterProblem,
  type CategoryLinkTarget,
  type LinkCatalog,
} from "./sections";

/** At most this many categories a workspace; a name and a description up to these lengths. */
export const CATEGORY_LIMITS = { count: 20, name: 40, description: 500 } as const;

/**
 * The refusals in plain words, word for word the database's
 * (`private.website_category_ok`, and `website_save_category`'s own).
 */
export const CATEGORY_WORDS = {
  noSlug: "Give the category an address.",
  slug: "A category's address can have only small letters, numbers and dashes, like wall-hangings.",
  reserved: "That address is kept for the site itself: choose another one for this category.",
  name: "Give the category a name.",
  nameLong: `A category's name can be up to ${CATEGORY_LIMITS.name} characters.`,
  description: `A category's description can be up to ${CATEGORY_LIMITS.description} characters.`,
  taken: "Another category already uses that address: choose another one",
  count: `You can have at most ${CATEGORY_LIMITS.count} categories`,
} as const;

/** A length as the site and the database count it: code points, after trimming. */
const chars = (value: string) => [...value.trim()].length;

/** The page address pattern (`slugOk` without the reserved list). */
const SLUG_SHAPE = /^[a-z0-9](?:[a-z0-9-]{0,58}[a-z0-9])?$/;

/**
 * Why a category can't be saved, in plain words (the database's, word for
 * word), or null when it can: an address, of the page address pattern, not
 * one the site keeps (in that order), the
 * name is 1–40 characters once trimmed, the description (null or blank is
 * none) up to 500. That the address is free and that there are at most 20
 * are the database's to say (`CATEGORY_WORDS.taken`, `.count`).
 */
export function categoryProblem(
  slug: string,
  name: string,
  description: string | null | undefined,
): string | null {
  if (typeof slug !== "string" || slug === "") return CATEGORY_WORDS.noSlug;
  if (!SLUG_SHAPE.test(slug)) return CATEGORY_WORDS.slug;
  if ((RESERVED_SLUGS as readonly string[]).includes(slug)) return CATEGORY_WORDS.reserved;
  if (typeof name !== "string" || name.trim() === "") return CATEGORY_WORDS.name;
  if (chars(name) > CATEGORY_LIMITS.name) return CATEGORY_WORDS.nameLong;
  if (description != null) {
    if (typeof description !== "string") return CATEGORY_WORDS.description;
    if (chars(description) > CATEGORY_LIMITS.description) return CATEGORY_WORDS.description;
  }
  return null;
}

/** What `saveCategory` takes: only the keys given change (a new one needs a name). */
export type CategoryPatch = Partial<{
  /** Made from the name for a new category when not given. */
  slug: string;
  name: string;
  /** Null or blank: none. */
  description: string | null;
}>;

/** A category change: the draft's new revision, and the category's id where there is one. */
export type CategoryResult = { ok: true; revision: number; id?: string } | { error: string };

/** How many visible pieces are in each category (by id), for the editor's counts and warnings. */
export function piecesPerCategory(
  pieces: readonly { category_ids?: readonly string[] | null; visible?: boolean }[],
  options: { visibleOnly?: boolean } = {},
): Map<string, number> {
  const counts = new Map<string, number>();
  for (const piece of pieces) {
    if (options.visibleOnly && piece.visible === false) continue;
    for (const id of new Set((piece.category_ids ?? []).map((one) => one.toLowerCase()))) {
      counts.set(id, (counts.get(id) ?? 0) + 1);
    }
  }
  return counts;
}
