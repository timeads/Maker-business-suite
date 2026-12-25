/**
 * Pure. A loaded section as the editor keeps it: its stored fields (photos as
 * `photo_id`s, tidied by `validateSection`) plus the pictures it shows, by
 * photo id, so a card can draw a thumbnail without asking the server.
 */

import {
  isSectionKind,
  isTheme,
  validateSection,
  type SectionKind,
  type SectionTheme,
} from "@/lib/website/sections";

export type Fields = Record<string, unknown>;

export type LocalSection = {
  id: string;
  type: SectionKind;
  theme: SectionTheme | null;
  anchor: string | null;
  nav_label: string | null;
  hidden: boolean;
  fields: Fields;
};

type Picture = { id: string; url: string };

const isPicture = (value: unknown): value is Picture =>
  Boolean(value) &&
  typeof value === "object" &&
  typeof (value as Picture).id === "string" &&
  typeof (value as Picture).url === "string";

/** Every `{id, url}` photo anywhere in a value, into `into`. */
export function collectPictures(value: unknown, into: Map<string, string>): void {
  if (Array.isArray(value)) {
    for (const one of value) collectPictures(one, into);
    return;
  }
  if (!value || typeof value !== "object") return;
  if (isPicture(value)) into.set(value.id, value.url);
  for (const one of Object.values(value)) collectPictures(one, into);
}

/** Stored form: a resolved `photo: {id,…}` becomes `photo_id` (where the id isn't already there). */
export function storedFields(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(storedFields);
  if (!value || typeof value !== "object") return value;
  const out: Fields = {};
  const source = value as Fields;
  for (const [key, one] of Object.entries(source)) {
    if (isPicture(one) && !(`${key}_id` in source)) out[`${key}_id`] = one.id;
    else if (isPicture(one)) continue;
    else out[key] = storedFields(one);
  }
  return out;
}

/** A section from the loader, as the editor keeps it; null for a kind we don't know. */
export function toLocal(
  section: {
    id: string;
    type: string;
    theme?: string | null;
    anchor?: string | null;
    nav_label?: string | null;
    hidden?: boolean | null;
    fields?: unknown;
  },
  pictures: Map<string, string>,
): LocalSection | null {
  if (!isSectionKind(section.type)) return null;
  collectPictures(section, pictures);
  const stored = storedFields(section.fields ?? {});
  const checked = validateSection(section.type, stored);
  return {
    id: section.id,
    type: section.type,
    theme: isTheme(section.theme) ? section.theme : null,
    anchor: section.anchor || null,
    nav_label: section.nav_label || null,
    hidden: Boolean(section.hidden),
    fields: checked.ok ? (checked.fields as Fields) : ((stored as Fields) ?? {}),
  };
}
