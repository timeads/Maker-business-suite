/**
 * Pure. The page editor's own small rules, kept apart so they can be tested:
 * which kinds of section may be added at a spot, which moves are allowed,
 * what an unfinished section still needs (in plain words), and the first
 * words a closed card shows. The database refuses the same things on save
 * (docs/website-v2.md, "What is refused on save"); these only keep the
 * editor from offering them.
 */

import {
  MAX_SECTIONS_PER_PAGE,
  SECTION_INFO,
  isSectionKind,
  type SectionKind,
} from "@/lib/website/sections";

type Typed = { type: string };

/** A page's address on the site: "/" for home, else "/<slug>". */
export function pagePath(slug: string): string {
  return slug ? `/${slug}` : "/";
}

const count = (list: readonly Typed[], kind: string) =>
  list.filter((section) => section.type === kind).length;

/**
 * The kinds that may be added at a spot of a page: `after` is the index of
 * the section the new one goes below, or null for the top. A kind that is
 * only ever first (the hero) only at the top of a page without one; nothing
 * above it; a kind with a limit a page or a site only while there's room;
 * nothing once the page is full. From `SECTION_INFO`, so a kind's limits live
 * in one place.
 */
export function kindsAllowedAt(
  kinds: readonly SectionKind[],
  page: readonly Typed[],
  site: readonly Typed[],
  after: number | null,
): SectionKind[] {
  if (page.length >= MAX_SECTIONS_PER_PAGE) return [];
  const first = page[0];
  if (after === null && first && isSectionKind(first.type) && SECTION_INFO[first.type].firstOnly) {
    return [];
  }
  return kinds.filter((kind) => {
    const info = SECTION_INFO[kind];
    if (info.firstOnly && after !== null) return false;
    if (info.maxPerPage !== null && count(page, kind) >= info.maxPerPage) return false;
    if (info.maxPerSite !== null && count(site, kind) >= info.maxPerSite) return false;
    return true;
  });
}

/** Whether a section of this kind can be copied onto its page. */
export function canDuplicate(type: string, pageCount: number): boolean {
  return isSectionKind(type) && SECTION_INFO[type].duplicable && pageCount < MAX_SECTIONS_PER_PAGE;
}

const firstOnly = (type: string) => isSectionKind(type) && SECTION_INFO[type].firstOnly;

/** Whether a section may move from one place to another: a hero stays first. */
export function canMove(sections: readonly Typed[], from: number, to: number): boolean {
  if (from === to || to < 0 || to >= sections.length || from < 0 || from >= sections.length) {
    return false;
  }
  if (firstOnly(sections[from].type)) return false;
  if (to === 0 && firstOnly(sections[0].type)) return false;
  return true;
}

/** The list with one item moved. */
export function moveTo<T>(list: readonly T[], from: number, to: number): T[] {
  const next = list.slice();
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
}

type Fields = Record<string, unknown>;

const text = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

const list = (value: unknown): Fields[] =>
  Array.isArray(value)
    ? value.filter((one): one is Fields => Boolean(one) && typeof one === "object")
    : [];

/** "a", "a and b", "a, b and c". */
export function joinWords(parts: string[]): string {
  if (parts.length <= 1) return parts[0] ?? "";
  return `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}

/** `sectionMissing`'s phrases, as what the section still needs. */
const NEEDS: Record<string, string> = {
  "it has its words": "some words",
  "it has a photo": "a photo",
  "it has at least one photo": "at least one photo",
  "every space has a photo": "a photo in every space",
  "it has the quote": "the quote's words",
  "it has at least one question": "at least one question and answer",
  "every question has an answer": "an answer for every question",
  "its button has both words and a link": "a button with words and a link",
};

/**
 * The card's line for a section that isn't finished, from `sectionMissing`'s
 * list; null when nothing is missing. An unfinished section is left out of
 * the site and of the preview, so the line says both.
 */
export function notFinishedNote(missing: readonly string[]): string | null {
  if (missing.length === 0) return null;
  const start = "Not finished: it won't show on your site or in the preview until";
  if (missing.includes("it's fixed")) return `${start} it's fixed.`;
  const needs = missing.map((one) => NEEDS[one] ?? one.replace(/^it has /, ""));
  return `${start} it has ${joinWords(needs)}.`;
}

/** The first words of a section, for its closed card; empty when it has none yet. */
export function firstWords(type: string, fields: Fields, max = 80): string {
  const items = list(fields.items);
  const candidates = [
    text(fields.heading),
    type === "quote" ? text(fields.text) : "",
    text(fields.body),
    items.length ? text(items[0].question) : "",
    text((fields.button as Fields | null | undefined)?.label),
  ];
  const words = candidates.find(Boolean) ?? "";
  const line = words.replace(/\s+/g, " ");
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
}

const SLUG_SHAPE = /^[a-z0-9](?:[a-z0-9-]{0,58}[a-z0-9])?$/;

/**
 * Why a page address can't be used, in plain words, or null when it can.
 * `ok` is the contract's rule (`slugOk`); `taken` is the other pages' addresses.
 */
export function slugProblem(
  slug: string,
  ok: (slug: string) => boolean,
  taken: readonly string[],
): string | null {
  if (!slug) return "Give the page an address.";
  if (!ok(slug)) {
    return SLUG_SHAPE.test(slug)
      ? "That address is kept for something else on your site. Try another."
      : "Use small letters, numbers and dashes, like studio-visits.";
  }
  if (taken.includes(slug)) return "Another page already has that address.";
  return null;
}
