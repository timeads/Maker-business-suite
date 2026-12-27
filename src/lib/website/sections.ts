/**
 * Pure. The website's pages and sections (docs/website-v2.md, the contract's
 * §4): the eleven kinds of section, what each holds, its default theme,
 * anchor and words, the caps, and the rules for links, page addresses and
 * anchors.
 *
 * This is the TypeScript twin of the database's one rule per kind
 * (`private.website_section_fields` / `private.website_section_finished`),
 * held equal by `tests/db/website-sections-twin.test.ts` over the shared cases
 * in `tests/fixtures/website-section-cases.json`. Change a rule here only with
 * its twin.
 *
 * Stored fields (`website_sections.fields`) carry photos as `website_photos`
 * ids (`photo_id`, gallery `photos[].photo_id`); the snapshot turns them into
 * pictures. A section may be saved unfinished (a required field still empty)
 * so it can be added and then filled in; `sectionFinished` says whether it is
 * ready to show, and publishing refuses a visible one that isn't.
 */

import { z } from "zod";
import { httpsLinkOk } from "./limits";

/* ---------------------------------------------------------------- kinds -- */

export const SECTION_KINDS = [
  "hero",
  "classes",
  "work",
  "about",
  "newsletter",
  "text",
  "text_photo",
  "gallery",
  "quote",
  "faq",
  "button",
] as const;
export type SectionKind = (typeof SECTION_KINDS)[number];

export const isSectionKind = (value: unknown): value is SectionKind =>
  typeof value === "string" && (SECTION_KINDS as readonly string[]).includes(value);

/* --------------------------------------------------------------- themes -- */

export const THEME_KEYS = ["indigo", "marigold", "bone"] as const;
export type SectionTheme = (typeof THEME_KEYS)[number];

/** The three looks a section can take, in plain names, in the order to offer them. */
export const THEMES: readonly { key: SectionTheme; name: string }[] = [
  { key: "indigo", name: "Indigo" },
  { key: "marigold", name: "Marigold" },
  { key: "bone", name: "Bone" },
];

export const isTheme = (value: unknown): value is SectionTheme =>
  typeof value === "string" && (THEME_KEYS as readonly string[]).includes(value);

/* ----------------------------------------------------------------- caps -- */

/** How long each kind of words may be. The database holds the same caps. */
export const SECTION_LIMITS = {
  /** Headings, page titles, menu names, button words. */
  heading: 120,
  /** Paragraphs, answers, the classes section's "nothing on" words. */
  body: 5000,
  /** A quote's words. */
  quote: 1000,
  /** Captions, photo descriptions, attributions, questions. */
  short: 300,
  /** A button's link. */
  link: 500,
} as const;

/** A page's own words. Search title and description match the site-wide ones. */
export const PAGE_LIMITS = {
  title: 120,
  nav_label: 120,
  seo_title: 200,
  seo_description: 500,
} as const;

/** The footer note (`website_text.footer_note`). */
export const FOOTER_NOTE_MAX = 200;
/** Each of the words on class pages (`website_text.labels`). */
export const LABEL_MAX = 300;

/** Most pages a site may have, and sections a page. */
export const MAX_PAGES = 20;
export const MAX_SECTIONS_PER_PAGE = 30;
export const MAX_GALLERY_PHOTOS = 24;
export const MAX_FAQ_ITEMS = 30;
/** A work section may name at most this many pieces. */
export const MAX_WORK_PIECES = 500;
/** "How many to show" (§4.7): a classes section's dates or class types, a work section's pieces. */
export const CLASSES_LIMIT_MAX = 50;
export const WORK_LIMIT_MAX = 200;
/** A classes section may name at most this many class types (§4.8). */
export const MAX_CLASS_TYPES = 20;
/** A class's extra photos (§4.7). */
export const MAX_CLASS_PHOTOS = 12;
/** The words when a class's more photos name one photo twice (`website_extra_photos_value`'s). */
export const CLASS_PHOTO_TWICE = "That photo is already in this class's more photos.";
/** Whether a class's more photos name the same photo more than once (the database refuses it). */
export function classPhotoTwice(photos: readonly { photo_id: string }[]): boolean {
  const seen = new Set<string>();
  for (const one of photos) {
    const id = one.photo_id.toLowerCase();
    if (seen.has(id)) return true;
    seen.add(id);
  }
  return false;
}

/* ------------------------------------------------------ addresses & anchors -- */

/** Page addresses the site keeps for itself. */
export const RESERVED_SLUGS = [
  "api",
  "assets",
  "_astro",
  "admin",
  "404",
  "robots",
  "sitemap",
  "site-version",
  "content-export",
  "preview",
] as const;

const SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,58}[a-z0-9])?$/;
const ANCHOR_PATTERN = /^[a-z][a-z0-9-]{0,39}$/;
const SLUG_MAX = 60;
const ANCHOR_MAX = 40;

/** A page address (not home's ''): the contract's pattern, and not one the site keeps. */
export function slugOk(slug: string): boolean {
  return (
    typeof slug === "string" &&
    SLUG_PATTERN.test(slug) &&
    !(RESERVED_SLUGS as readonly string[]).includes(slug)
  );
}

/** A section's anchor (the part after `#`). */
export function anchorOk(anchor: string): boolean {
  return typeof anchor === "string" && ANCHOR_PATTERN.test(anchor);
}

/** Lowercase, accents taken off, anything but letters and digits as one dash, no dash at either end. */
function kebab(words: string, max: number): string {
  return words
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, max)
    .replace(/-+$/g, "");
}

/** The first of `base`, `base-2`, `base-3`… that `free` accepts, each kept within `max`. */
function firstFree(base: string, max: number, free: (candidate: string) => boolean): string {
  if (free(base)) return base;
  for (let n = 2; n < 10_000; n += 1) {
    const end = `-${n}`;
    const candidate = `${base.slice(0, max - end.length).replace(/-+$/g, "")}${end}`;
    if (free(candidate)) return candidate;
  }
  return base;
}

/**
 * A page address from its title: "Press & Studio" → "press-studio". Never a
 * reserved one, and never one in `taken` ("faq" → "faq-2").
 */
export function slugFrom(title: string, taken: ReadonlySet<string> = new Set()): string {
  const base = kebab(typeof title === "string" ? title : "", SLUG_MAX) || "page";
  return firstFree(base, SLUG_MAX, (slug) => slugOk(slug) && !taken.has(slug));
}

/** An anchor from a menu name or heading: "Our Studio!" → "our-studio". Starts with a letter. */
export function anchorFrom(label: string, taken: ReadonlySet<string> = new Set()): string {
  const base =
    kebab(typeof label === "string" ? label : "", ANCHOR_MAX * 2)
      .replace(/^[^a-z]+/, "")
      .slice(0, ANCHOR_MAX)
      .replace(/-+$/g, "") || "section";
  return firstFree(base, ANCHOR_MAX, (anchor) => anchorOk(anchor) && !taken.has(anchor));
}

/** `mailto:`, an address (`name@host.tld`, no `?` or blank inside it), then optionally `?…` with no blank. */
const MAILTO = /^mailto:[^@?\s]+@[^@?\s]+\.[^@?\s]+(?:\?\S*)?$/;

/**
 * A Button's link, exactly the contract's forms (§4.1) and only what the
 * site's own check takes: `https://` as `httpsLinkOk` (`SITE_LINK`), `mailto:`
 * and an email address (`MAILTO`), `/` (home), `/<page>`, `#<anchor>` (on the
 * same page), `/<page>#<anchor>`, `/#<anchor>` (on home), and (§4.7) a
 * category of the work on a page, `/<page>/<category>` (both the page address
 * rule, nothing after). `/classes` is a page address like any other now.
 * Schemes in small letters only. The twin of `private.website_link_ok`.
 */
export function linkOk(link: string): boolean {
  if (typeof link !== "string" || link === "" || link.length > SECTION_LIMITS.link) return false;
  if (link === "/") return true;
  if (link.startsWith("https://")) return httpsLinkOk(link);
  if (link.startsWith("mailto:")) return MAILTO.test(link);
  if (link.startsWith("#")) return anchorOk(link.slice(1));
  if (!link.startsWith("/")) return false;
  if (categoryLinkParts(link)) return true;
  const [page, anchor, ...rest] = link.slice(1).split("#");
  if (rest.length > 0) return false;
  if (anchor !== undefined && !anchorOk(anchor)) return false;
  return page === "" ? anchor !== undefined : slugOk(page);
}

/**
 * The page and category of a `/<page>/<category>` link (§4.7), or null when
 * the link isn't that form: exactly two parts, each the page address rule.
 */
export function categoryLinkParts(link: string): { page: string; category: string } | null {
  if (typeof link !== "string" || !link.startsWith("/") || link.includes("#")) return null;
  const parts = link.slice(1).split("/");
  if (parts.length !== 2) return null;
  const [page, category] = parts as [string, string];
  return slugOk(page) && slugOk(category) ? { page, category } : null;
}

/* ------------------------------------------------------------- labels -- */

/** The words on class pages a business may change (§4.3), with the site's own. */
export const LABEL_DEFAULTS = {
  class_eyebrow: "Class",
  class_about_heading: "About the class",
  class_included_heading: "What’s included",
  class_bring_heading: "What to bring",
  class_policy_heading: "Cancellation policy",
  book_button: "Book a seat",
  waitlist_button: "Join the waitlist",
  waitlist_note:
    "This class is full. Join the waitlist and you’ll get an email if a seat opens up.",
  sold_out: "Sold out",
  eventbrite_note: "Also listed on Eventbrite",
  not_found_text: "That page doesn’t exist, or the class has already happened.",
} as const;
export type LabelKey = keyof typeof LABEL_DEFAULTS;
export const LABEL_KEYS = Object.keys(LABEL_DEFAULTS) as LabelKey[];

export const isLabelKey = (value: unknown): value is LabelKey =>
  typeof value === "string" && (LABEL_KEYS as string[]).includes(value);

/* ------------------------------------------------------- stored fields -- */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (value: unknown): value is string =>
  typeof value === "string" && UUID.test(value);

/** Words: a string up to `max`; null or missing reads as "". */
const words = (max: number) =>
  z
    .string()
    .max(max)
    .nullish()
    .transform((value) => value ?? "");

const id = z
  .string()
  .regex(UUID)
  .transform((value) => value.toLowerCase());
/** An id, or none: null, missing or "" (as the database reads it). */
const photoId = z
  .union([z.literal(""), id])
  .nullish()
  .transform((value) => value || null);

/**
 * A Button. Both parts are needed for it to show; while one is still being
 * typed it may be empty, and both empty is no button at all (null). A link,
 * once there, must be one of the contract's forms.
 */
const button = z
  .strictObject({
    label: words(SECTION_LIMITS.heading),
    link: words(SECTION_LIMITS.link).refine((link) => link === "" || linkOk(link), {
      params: { link: true },
    }),
  })
  .nullish()
  .transform((value) =>
    !value || (value.label.trim() === "" && value.link.trim() === "") ? null : value,
  );

const heading = words(SECTION_LIMITS.heading);

/** "How many to show": a whole number from 1 to `max`, or none (null, missing). */
const howMany = (max: number) =>
  z
    .number()
    .int()
    .min(1)
    .max(max)
    .nullish()
    .transform((value) => value ?? null);
const body = words(SECTION_LIMITS.body);
const short = words(SECTION_LIMITS.short);

export const SECTION_SCHEMAS = {
  hero: z.strictObject({
    heading,
    body,
    button,
    piece_id: photoId,
    photo_id: photoId,
    alt: short,
    caption: short,
  }),
  classes: z.strictObject({
    heading,
    empty_text: body,
    layout: z
      .enum(["rows", "cards", ""])
      .nullish()
      .transform((value): "rows" | "cards" | null => value || null),
    limit: howMany(CLASSES_LIMIT_MAX),
    button,
    /** §4.8: the class types (Bookings workshops) it shows, by id; null is every class. */
    class_type_ids: z
      .array(id)
      .max(MAX_CLASS_TYPES)
      .refine((ids) => new Set(ids).size === ids.length, { params: { duplicateType: true } })
      .nullish()
      .transform((value) => value ?? null),
  }),
  work: z.strictObject({
    heading,
    piece_ids: z
      .array(id)
      .max(MAX_WORK_PIECES)
      .refine((ids) => new Set(ids).size === ids.length, { params: { duplicate: true } })
      .nullish()
      .transform((value) => value ?? null),
    show_count: z
      .boolean()
      .nullish()
      .transform((value) => value ?? true),
    category_id: photoId,
    limit: howMany(WORK_LIMIT_MAX),
    show_filter: z
      .boolean()
      .nullish()
      .transform((value) => value ?? false),
    button,
  }),
  about: z.strictObject({ heading, body, photo_id: photoId, alt: short }),
  newsletter: z.strictObject({ heading, body, button_label: heading }),
  text: z.strictObject({ heading, body }),
  text_photo: z.strictObject({
    heading,
    body,
    photo_id: photoId,
    alt: short,
    photo_side: z
      .enum(["left", "right", ""])
      .nullish()
      .transform((value): "left" | "right" => value || "right"),
    button,
  }),
  gallery: z.strictObject({
    heading,
    photos: z
      .array(z.strictObject({ photo_id: photoId, alt: short, caption: short }))
      .max(MAX_GALLERY_PHOTOS)
      .nullish()
      .transform((value) => value ?? []),
  }),
  quote: z.strictObject({ text: words(SECTION_LIMITS.quote), attribution: short }),
  faq: z.strictObject({
    heading,
    items: z
      .array(z.strictObject({ question: short, answer: body }))
      .max(MAX_FAQ_ITEMS)
      .nullish()
      .transform((value) => value ?? []),
  }),
  button: z.strictObject({ heading, body, button }),
} as const satisfies Record<SectionKind, z.ZodType>;

export type SectionFields = { [K in SectionKind]: z.output<(typeof SECTION_SCHEMAS)[K]> };
export type AnySectionFields = SectionFields[SectionKind];
export type Button = { label: string; link: string };

/* ----------------------------------------------------------- the kinds -- */

export type SectionInfo = {
  /** What a maker calls it. */
  name: string;
  /** One line on what it is for. */
  explain: string;
  theme: SectionTheme;
  /** The anchor it has when none is set; null when it has none. */
  anchor: string | null;
  /** At most this many on a page / on the whole site; null for no limit. */
  maxPerPage: number | null;
  maxPerSite: number | null;
  /** Only ever the first section of its page. */
  firstOnly: boolean;
  /** Can be copied ("Duplicate"). */
  duplicable: boolean;
  /** Stored fields that must be filled in for it to show. */
  required: string[];
  /** The words the site shows when a field is left empty (for the editor's placeholders). */
  defaultWords: Record<string, string>;
};

export const SECTION_INFO: Record<SectionKind, SectionInfo> = {
  hero: {
    name: "Big opening",
    explain: "The first thing people see: a heading, a few words, a photo or piece and a button.",
    theme: "indigo",
    anchor: null,
    maxPerPage: 1,
    maxPerSite: null,
    firstOnly: true,
    duplicable: false,
    required: [],
    defaultWords: {},
  },
  classes: {
    name: "Upcoming classes",
    explain:
      "Your classes from Bookings, with dates and seats, kept up to date by themselves: all of them, or only some kinds of class.",
    theme: "marigold",
    anchor: "classes",
    maxPerPage: null,
    maxPerSite: null,
    firstOnly: false,
    duplicable: true,
    required: [],
    defaultWords: { heading: "Upcoming classes" },
  },
  work: {
    name: "Your work",
    explain: "Your pieces as a grid: all of them, or the ones you pick.",
    theme: "bone",
    anchor: "work",
    maxPerPage: null,
    maxPerSite: null,
    firstOnly: false,
    duplicable: true,
    required: [],
    defaultWords: { heading: "Work" },
  },
  about: {
    name: "About you",
    explain: "A few words about you, with a photo.",
    theme: "indigo",
    anchor: "about",
    maxPerPage: null,
    maxPerSite: null,
    firstOnly: false,
    duplicable: true,
    required: [],
    defaultWords: { heading: "About" },
  },
  newsletter: {
    name: "Newsletter sign-up",
    explain: "A place for people to leave their email to hear from you.",
    theme: "indigo",
    anchor: "news",
    maxPerPage: 1,
    maxPerSite: 1,
    firstOnly: false,
    duplicable: false,
    required: [],
    defaultWords: { button_label: "Sign up" },
  },
  text: {
    name: "Words",
    explain: "A heading and paragraphs, for anything you want to say.",
    theme: "bone",
    anchor: null,
    maxPerPage: null,
    maxPerSite: null,
    firstOnly: false,
    duplicable: true,
    required: ["body"],
    defaultWords: {},
  },
  text_photo: {
    name: "Words and a photo",
    explain: "Paragraphs beside a photo, with a button if you like.",
    theme: "bone",
    anchor: null,
    maxPerPage: null,
    maxPerSite: null,
    firstOnly: false,
    duplicable: true,
    required: ["body", "photo_id"],
    defaultWords: {},
  },
  gallery: {
    name: "Photos",
    explain: "A set of photos, each with a caption if you like.",
    theme: "bone",
    anchor: null,
    maxPerPage: null,
    maxPerSite: null,
    firstOnly: false,
    duplicable: true,
    required: ["photos"],
    defaultWords: {},
  },
  quote: {
    name: "Quote",
    explain: "Kind words from someone, and who said them.",
    theme: "marigold",
    anchor: null,
    maxPerPage: null,
    maxPerSite: null,
    firstOnly: false,
    duplicable: true,
    required: ["text"],
    defaultWords: {},
  },
  faq: {
    name: "Questions",
    explain: "Questions people ask, each with your answer.",
    theme: "bone",
    anchor: "faq",
    maxPerPage: null,
    maxPerSite: null,
    firstOnly: false,
    duplicable: true,
    required: ["items"],
    defaultWords: { heading: "Questions" },
  },
  button: {
    name: "Button",
    explain: "A short line and one button, to send people somewhere.",
    theme: "marigold",
    anchor: null,
    maxPerPage: null,
    maxPerSite: null,
    firstOnly: false,
    duplicable: true,
    required: ["button"],
    defaultWords: {},
  },
};

/* --------------------------------------------------------- validation -- */

/** What each stored field is called in a sentence ("<words> can be up to …"). */
const FIELD_WORDS: Record<string, string> = {
  heading: "The heading",
  body: "The words",
  empty_text: "The words for when nothing is on",
  button_label: "The button's words",
  label: "The button's words",
  link: "The button's link",
  text: "The quote",
  attribution: "Who said it",
  alt: "The photo's description",
  caption: "The caption",
  question: "A question",
  answer: "An answer",
  photo_id: "The photo",
  piece_id: "The piece",
  piece_ids: "The pieces",
  photos: "The photos",
  items: "The questions",
  photo_side: "Which side the photo sits",
  show_count: "Showing the count",
  button: "The button",
  layout: "The layout",
  limit: "How many to show",
  category_id: "The category",
  show_filter: "Showing the categories",
  class_type_ids: "The kinds of class",
};

const LINK_HELP =
  "That link won't work on your site. Use a web address starting https://, an email starting mailto:, or one of your pages like /press or /#classes.";

const CATEGORY_GONE = "That category isn't here any more. Pick it again.";
const CLASS_TYPE_GONE = "That kind of class isn't in Bookings any more. Pick again.";

/** "How many to show" out of range, in the kind's own words. */
const limitWords = (kind: SectionKind) =>
  kind === "classes"
    ? `How many to show can be from 1 to ${CLASSES_LIMIT_MAX}, or leave it empty to show them all.`
    : `How many to show can be from 1 to ${WORK_LIMIT_MAX}, or leave it empty to show them all.`;

/** The first problem in plain words. */
function explain(kind: SectionKind, issue: z.core.$ZodIssue): string {
  const field = [...issue.path].reverse().find((part) => typeof part === "string") as
    string | undefined;
  const what = (field && FIELD_WORDS[field]) ?? "That";
  const name = SECTION_INFO[kind].name.toLowerCase();
  switch (issue.code) {
    case "unrecognized_keys":
      return `A ${name} section doesn't hold “${issue.keys[0]}”.`;
    case "too_big":
      if (field === "photos")
        return `A photos section can hold up to ${MAX_GALLERY_PHOTOS} photos.`;
      if (field === "items")
        return `A questions section can hold up to ${MAX_FAQ_ITEMS} questions.`;
      if (field === "piece_ids") return `A work section can pick up to ${MAX_WORK_PIECES} pieces.`;
      if (field === "class_type_ids")
        return `A classes section can show up to ${MAX_CLASS_TYPES} kinds of class.`;
      if (field === "limit") return limitWords(kind);
      return `${what} can be up to ${Number(issue.maximum).toLocaleString("en")} characters.`;
    case "too_small":
      if (field === "limit") return limitWords(kind);
      return `${what} isn't right.`;
    case "custom":
      if (issue.params?.link) return LINK_HELP;
      if (issue.params?.duplicate) return "A piece is picked twice. Pick each piece once.";
      if (issue.params?.duplicateType)
        return "A kind of class is ticked twice. Tick each one once.";
      return `${what} isn't right.`;
    case "invalid_format":
      if (field === "photo_id" || field === "photos")
        return "That photo didn't read. Please add it again.";
      if (field === "piece_id" || field === "piece_ids")
        return "That piece isn't here any more. Pick it again.";
      if (field === "category_id") return CATEGORY_GONE;
      if (field === "class_type_ids") return CLASS_TYPE_GONE;
      return `${what} isn't right.`;
    default:
      if (field === "photo_id") return "That photo didn't read. Please add it again.";
      if (field === "limit") return limitWords(kind);
      if (field === "category_id") return CATEGORY_GONE;
      return `${what} isn't right.`;
  }
}

export type ValidateResult<K extends SectionKind = SectionKind> =
  { ok: true; fields: SectionFields[K] } | { ok: false; error: string };

/**
 * Checks a section's stored fields and returns them tidied: every key the
 * kind has, words as strings ('' when empty), ids lowercased, a button with
 * nothing in it as null, `show_count` true and `photo_side` "right" when not
 * given. Refuses unknown keys, text over its cap, a link outside the
 * contract's forms, and too many photos, questions or pieces. Empty required
 * fields are allowed (see `sectionFinished`).
 */
export function validateSection(type: string, fields: unknown): ValidateResult {
  if (!isSectionKind(type)) return { ok: false, error: "That isn't a kind of section we know." };
  if (fields === null || fields === undefined) fields = {};
  if (typeof fields !== "object" || Array.isArray(fields)) {
    return { ok: false, error: "That section didn't read. Please try again." };
  }
  const parsed = SECTION_SCHEMAS[type].safeParse(fields);
  if (!parsed.success) return { ok: false, error: explain(type, parsed.error.issues[0]!) };
  return { ok: true, fields: parsed.data as AnySectionFields };
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * `validateSection` for a change to a section that is already saved: a field
 * handed back exactly as `stored` keeps it isn't checked again (words longer
 * than a cap that came from v1, such as a long bio), so changing one field
 * never fails on another nobody touched. The twin of the database's
 * `website_section_fields(…, p_old)`. Untouched fields come back as they were.
 */
export function validateSectionChange(
  type: string,
  fields: unknown,
  stored: unknown,
): ValidateResult {
  if (
    !stored ||
    typeof stored !== "object" ||
    !fields ||
    typeof fields !== "object" ||
    Array.isArray(fields)
  ) {
    return validateSection(type, fields);
  }
  const before = stored as Record<string, unknown>;
  const probe: Record<string, unknown> = { ...(fields as Record<string, unknown>) };
  const kept: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(probe)) {
    if (value !== undefined && value !== null && key in before && same(value, before[key])) {
      kept[key] = value;
      delete probe[key];
    }
  }
  const checked = validateSection(type, probe);
  if (!checked.ok) return checked;
  return { ok: true, fields: { ...checked.fields, ...kept } as AnySectionFields };
}

/**
 * When the only thing wrong with a section's fields is words longer than
 * their cap (a v1 bio made into the about section, kept whole), the largest
 * of those caps; otherwise null.
 */
export function overCap(type: string, fields: unknown): number | null {
  if (!isSectionKind(type) || !fields || typeof fields !== "object") return null;
  const parsed = SECTION_SCHEMAS[type].safeParse(fields);
  if (parsed.success) return null;
  let cap = 0;
  for (const issue of parsed.error.issues) {
    if (issue.code !== "too_big" || issue.origin !== "string") return null;
    cap = Math.max(cap, Number(issue.maximum));
  }
  return cap > 0 ? cap : null;
}

/** A copy with every string longer than its cap cut to it (for working out what is missing). */
function withinCaps(type: SectionKind, fields: unknown): unknown {
  const parsed = SECTION_SCHEMAS[type].safeParse(fields);
  if (parsed.success) return fields;
  const copy = structuredClone(fields) as Record<string | number, unknown>;
  for (const issue of parsed.error.issues) {
    if (issue.code !== "too_big" || issue.origin !== "string") continue;
    let at: Record<string | number, unknown> = copy;
    const path = issue.path.filter((part) => typeof part !== "symbol") as (string | number)[];
    for (const part of path.slice(0, -1)) at = at[part] as Record<string | number, unknown>;
    const last = path[path.length - 1]!;
    at[last] = (at[last] as string).slice(0, Number(issue.maximum));
  }
  return copy;
}

const filled = (value: unknown) => typeof value === "string" && value.trim() !== "";
const wholeButton = (value: unknown) => {
  const b = value as Button | null | undefined;
  return !!b && filled(b.label) && filled(b.link) && linkOk(b.link);
};

/**
 * Which required parts are still missing, in words for "Not finished: it
 * won't show until …" (`it has its words`); empty when it is ready to show.
 * Fields that don't validate count as missing everything ("it's fixed"),
 * except words that are only longer than their cap (see `overCap`): the
 * database keeps those as they are, so the rest is judged as usual.
 */
export function sectionMissing(type: string, fields: unknown): string[] {
  const checked = validateSection(
    type,
    isSectionKind(type) && overCap(type, fields) !== null ? withinCaps(type, fields) : fields,
  );
  if (!checked.ok) return ["it's fixed"];
  const f = checked.fields as Record<string, unknown>;
  const missing: string[] = [];
  const halfButton = (value: unknown) => value !== null && !wholeButton(value);
  switch (type as SectionKind) {
    case "text":
      if (!filled(f.body)) missing.push("it has its words");
      break;
    case "text_photo":
      if (!filled(f.body)) missing.push("it has its words");
      if (!f.photo_id) missing.push("it has a photo");
      if (halfButton(f.button)) missing.push("its button has both words and a link");
      break;
    case "hero":
    case "classes":
    case "work":
      if (halfButton(f.button)) missing.push("its button has both words and a link");
      break;
    case "gallery": {
      const photos = f.photos as { photo_id: string | null }[];
      if (photos.length === 0) missing.push("it has at least one photo");
      else if (photos.some((p) => !p.photo_id)) missing.push("every space has a photo");
      break;
    }
    case "quote":
      if (!filled(f.text)) missing.push("it has the quote");
      break;
    case "faq": {
      const items = f.items as { question: string; answer: string }[];
      if (items.length === 0) missing.push("it has at least one question");
      else if (items.some((i) => !filled(i.question) || !filled(i.answer)))
        missing.push("every question has an answer");
      break;
    }
    case "button":
      if (!wholeButton(f.button)) missing.push("its button has both words and a link");
      break;
    default:
      break;
  }
  return missing;
}

/**
 * Ready to show: the fields validate and every required part is filled in
 * (text `body`; text_photo `body` and `photo_id`; gallery 1+ photos, each with
 * one; quote `text`; faq 1+ items, each with a question and an answer; button
 * a whole `button`). A button that is only half filled in (on a hero or words
 * and a photo) leaves the section unfinished too, rather than vanishing.
 * Words count as filled only with something besides spaces.
 */
export function sectionFinished(type: string, fields: unknown): boolean {
  return sectionMissing(type, fields).length === 0;
}

/** A new section's fields: everything empty, the kind's defaults where it has one. */
export function emptyFields<K extends SectionKind>(type: K): SectionFields[K] {
  const checked = validateSection(type, {});
  if (!checked.ok) throw new Error(`No empty fields for ${type}`);
  return checked.fields as SectionFields[K];
}

/** Why a menu name is refused on a page other than home (the database's own words). */
export const NAV_LABEL_HOME_ONLY = "Only sections on your home page can have a name in the menu.";

/**
 * Whether a section on the page with this address may carry this menu name:
 * the header lists home's sections only (§4.2), so elsewhere only none (null
 * or blank). The twin of `website_save_section`'s refusal.
 */
export function navLabelAllowed(pageSlug: string, label: string | null | undefined): boolean {
  return pageSlug === "" || label == null || label.trim() === "";
}

/** The anchor a section answers to: its own, else its kind's default, else none. */
export function effectiveAnchor(section: { type: string; anchor?: string | null }): string | null {
  if (section.anchor) return section.anchor;
  return isSectionKind(section.type) ? SECTION_INFO[section.type].anchor : null;
}

/* ---------------------------------------------------------- home page -- */

export type NewSection = {
  type: SectionKind;
  theme: SectionTheme | null;
  anchor: string | null;
  nav_label: string | null;
  hidden: boolean;
  fields: AnySectionFields;
};

export type NewPage = {
  slug: string;
  title: string;
  in_nav: boolean;
  nav_label: string | null;
  seo_title: string;
  seo_description: string;
  sections: NewSection[];
};

const section = <K extends SectionKind>(
  type: K,
  nav_label: string | null,
  fields: Partial<SectionFields[K]> = {},
): NewSection => ({
  type,
  theme: null,
  anchor: null,
  nav_label,
  hidden: false,
  // Words are kept as they were, even past a section's cap (a long bio):
  // they are checked again only when a person changes them, as the SQL does.
  fields: { ...emptyFields(type), ...fields } as AnySectionFields,
});

/**
 * The home page made the first time v2 opens (§4.4; its SQL twin is
 * `website_ensure_pages`): the site's name as the title ("Home" when it has
 * none yet), then a hero with the
 * intro and a "See upcoming classes" button, classes, work, about (the bio and
 * about photo) and the newsletter, with menu names Classes, Work, About,
 * Newsletter. Themes and anchors are left to each kind's default and every
 * heading to the site's own words, so the site looks as it did.
 */
export function defaultHomePage(text: {
  display_name: string;
  intro: string;
  bio: string;
  about_photo_id: string | null;
}): NewPage {
  return {
    slug: "",
    title: text.display_name?.trim() || "Home",
    in_nav: true,
    nav_label: null,
    seo_title: "",
    seo_description: "",
    sections: [
      section("hero", null, {
        body: text.intro ?? "",
        piece_id: null,
        button: { label: "See upcoming classes", link: "/#classes" },
      }),
      section("classes", "Classes"),
      section("work", "Work"),
      section("about", "About", { body: text.bio ?? "", photo_id: text.about_photo_id ?? null }),
      section("newsletter", "Newsletter"),
    ],
  };
}

/* -------------------------------------------------------- link targets -- */

export type LinkTarget = "ok" | "missing_page" | "missing_anchor" | "external";

/** What a category link (§4.7) can find wrong, for the editor's warning (it never refuses). */
export type CategoryLinkTarget =
  "ok" | "missing_page" | "class_page" | "no_filter" | "missing_category" | "empty_category";

/** A page as the link warnings read it: its address and its sections. */
export type LinkPage = {
  slug: string;
  sections: {
    anchor: string | null;
    type: string;
    /** Only a work section's `show_filter` is read. */
    fields?: unknown;
    /** A hidden section isn't on the site, so its filter isn't either. */
    hidden?: boolean;
  }[];
};

/** The workspace's categories and pieces, for the category warnings. */
export type LinkCatalog = {
  categories: readonly { id: string; slug: string }[];
  pieces: readonly { category_ids?: readonly string[] | null; visible?: boolean }[];
};

const filterOn = (section: LinkPage["sections"][number]) =>
  section.type === "work" &&
  section.hidden !== true &&
  (section.fields as { show_filter?: unknown } | null | undefined)?.show_filter === true;

/**
 * Where a `/<page>/<category>` link goes (§4.7): "missing_page" when the page
 * isn't there (or the link isn't that form), "class_page" for `/classes/<x>`
 * (one class's own page, never a category), "no_filter" when no shown work
 * section on it shows the categories, "missing_category" when the category
 * isn't one of hers, "empty_category" when no visible piece is in it (the
 * site makes no page for it), else "ok". For the editor's warning only.
 */
export function categoryLinkTarget(
  link: string,
  pages: readonly LinkPage[],
  categories: LinkCatalog["categories"],
  pieces: LinkCatalog["pieces"],
): CategoryLinkTarget {
  const parts = categoryLinkParts(link);
  if (!parts) return "missing_page";
  if (parts.page === "classes") return "class_page";
  const page = pages.find((p) => p.slug === parts.page);
  if (!page) return "missing_page";
  if (!page.sections.some(filterOn)) return "no_filter";
  const category = categories.find((c) => c.slug === parts.category);
  if (!category) return "missing_category";
  const id = category.id.toLowerCase();
  const shown = pieces.some(
    (piece) =>
      piece.visible !== false && (piece.category_ids ?? []).some((one) => one.toLowerCase() === id),
  );
  return shown ? "ok" : "empty_category";
}

/**
 * Where a Button's link goes, for the editor's "that page or section isn't
 * there" warning. `pages` are the site's pages (home's slug ''), each with its
 * sections' anchors (null = the kind's default). A bare `#anchor` is looked
 * for on `fromSlug`'s page (home unless given). `/classes` goes to the page
 * `classes` when there is one, else to wherever the classes section is (§4.7).
 * A category link (`/<page>/<category>`) is `categoryLinkTarget`'s answer;
 * without `catalog` only its page and filter are looked at. A link that isn't
 * one of the contract's forms at all reads as "missing_page".
 */
export function linkTarget(
  link: string,
  pages: readonly LinkPage[],
  fromSlug = "",
  catalog?: LinkCatalog,
): LinkTarget | CategoryLinkTarget {
  if (!linkOk(link)) return "missing_page";
  if (link.startsWith("https://") || link.startsWith("mailto:")) return "external";
  if (categoryLinkParts(link)) {
    if (catalog) return categoryLinkTarget(link, pages, catalog.categories, catalog.pieces);
    const answer = categoryLinkTarget(link, pages, [], []);
    return answer === "missing_category" ? "ok" : answer;
  }
  const anchorsOn = (page: LinkPage) =>
    new Set(page.sections.map((s) => effectiveAnchor(s)).filter(Boolean));
  if (link === "/classes" && !pages.some((page) => page.slug === "classes")) {
    return pages.some((page) => page.sections.some((s) => s.type === "classes"))
      ? "ok"
      : "missing_anchor";
  }
  const [path, anchor] = link.split("#");
  const slug = path === "" ? fromSlug : path!.slice(1);
  const page = pages.find((p) => p.slug === slug);
  if (!page) return "missing_page";
  if (anchor === undefined) return "ok";
  return anchorsOn(page).has(anchor) ? "ok" : "missing_anchor";
}

/* ---------------------------------------------------------- show filter -- */

/** Why a work section can't show the categories, word for word the database's refusals. */
export const SHOW_FILTER_WORDS = {
  home: "Your work's categories can be shown only on a page of its own, not on your home page: give your work its own page",
  classes:
    "Your work's categories can't be shown on your Classes page (the addresses under it are your class pages): use another page",
  /** `{page}` is the other section's page, as `pageName` says it. */
  twice:
    "Only one work section on your site can show the categories, and the one on {page} already does: turn it off there first",
} as const;

/** A page as the database names it in a refusal ("your home page", its title, else /<slug>). */
export function pageName(slug: string, title: string | null | undefined): string {
  if (slug === "") return "your home page";
  return typeof title === "string" && title.trim() !== "" ? title.trim() : `/${slug}`;
}

/** A section of the site as `showFilterProblem` reads it, with its page. */
export type FilterSection = {
  id?: string | null;
  type: string;
  fields?: unknown;
  hidden?: boolean;
  /** Its page; or, more simply, `pageSlug` (and `pageTitle`) beside it. */
  page?: { slug: string; title?: string | null; position?: number };
  pageSlug?: string;
  pageTitle?: string | null;
  position?: number;
};

const pageOf = (s: FilterSection) =>
  s.page ?? { slug: s.pageSlug ?? "", title: s.pageTitle ?? null, position: 0 };

/**
 * Whether a work section on the page with this address may switch on "Show
 * the categories above the pieces" (§4.7): never on home or on the page
 * `classes`, and only one work section on the whole site, hidden ones
 * counted (the twin of `private.website_filter_check` turning it on).
 * `siteSections` are every section of the site with its page; `sectionId` is
 * the one being changed (null for a new one), so it doesn't count against
 * itself. The database's words, or null when it may.
 */
export function showFilterProblem(
  pageSlug: string,
  siteSections: readonly FilterSection[],
  sectionId: string | null = null,
): string | null {
  if (pageSlug === "") return SHOW_FILTER_WORDS.home;
  if (pageSlug === "classes") return SHOW_FILTER_WORDS.classes;
  const others = siteSections
    .filter(
      (s) =>
        s.type === "work" &&
        (sectionId === null || s.id !== sectionId) &&
        (s.fields as { show_filter?: unknown } | null | undefined)?.show_filter === true,
    )
    .sort(
      (a, b) =>
        Number(pageOf(a).slug !== "") - Number(pageOf(b).slug !== "") ||
        (pageOf(a).position ?? 0) - (pageOf(b).position ?? 0) ||
        (a.position ?? 0) - (b.position ?? 0),
    );
  const other = others[0];
  if (!other) return null;
  const page = pageOf(other);
  return SHOW_FILTER_WORDS.twice.replace("{page}", pageName(page.slug, page.title));
}
