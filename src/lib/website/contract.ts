/**
 * Pure. The contract's whole answer for `GET /api/site/content` as a strict
 * Zod schema: §3.1 (schema 1, docs/website-tool.md) and §4.1 (schema 2,
 * docs/website-v2.md), published and draft, and `{found: false}`. The tests
 * hold every answer `toPublicContent` makes to it, and the site's repo can
 * check `tests/fixtures/site-content-schema2.json` against the same rules.
 * §4.7's additions (categories, class photos, the new section fields) and
 * §4.8's (a classes section's `class_types`, several classes sections on a
 * page) are in the schema-2 answer only; schema 1 is unchanged.
 *
 * Strict everywhere: a key the contract doesn't name fails, as the site's
 * build does. Empty strings are never sent (null instead), except the
 * business's name, which is always a string.
 */

import { z } from "zod";
import { CATEGORY_LIMITS } from "./categories";
import { MENU_LIMITS } from "./menu";
import {
  CLASSES_LIMIT_MAX,
  LABEL_KEYS,
  MAX_CLASS_PHOTOS,
  MAX_CLASS_TYPES,
  MAX_FAQ_ITEMS,
  MAX_GALLERY_PHOTOS,
  MAX_PAGES,
  MAX_SECTIONS_PER_PAGE,
  WORK_LIMIT_MAX,
  anchorOk,
  effectiveAnchor,
  linkOk,
  slugOk,
  type LabelKey,
} from "./sections";

const words = z.string().min(1);
const maybe = words.nullable();
const uuid = z
  .string()
  .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, "not a uuid");

export const photoContract = z.strictObject({
  url: z.string().regex(/^https:\/\/\S+$/, "a photo's address is https"),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
});

const siteV1 = {
  display_name: z.string(),
  tagline: maybe,
  intro: maybe,
  bio: maybe,
  about_photo: photoContract.nullable(),
  instagram_url: maybe,
  contact_email: maybe,
  cancellation_policy: maybe,
  seo_title: maybe,
  seo_description: maybe,
};

const pieceV1 = {
  id: words,
  title: words,
  photo: photoContract,
  alt: maybe,
  year: z.number().int().nullable(),
  size: z.number().finite().nullable(),
  size_label: z.enum(["tall", "across", "wide"]),
  materials: maybe,
  hero: z.boolean(),
};
const piece = z.strictObject(pieceV1);
/** Schema 2 (§4.7): each piece names its categories (each one of `piece_categories`, checked below). */
const pieceV2 = z.strictObject({
  ...pieceV1,
  category_ids: z
    .array(uuid)
    .refine((ids) => new Set(ids.map((id) => id.toLowerCase())).size === ids.length, {
      message: "a piece names a category twice",
    }),
});

const classExtraV1 = {
  service: words,
  photo: photoContract.nullable(),
  summary: maybe,
  whats_included: maybe,
  what_to_bring: maybe,
};
const classExtra = z.strictObject(classExtraV1);
/** Schema 2 (§4.7): a class's extra photos, after `photo`, 0–12. */
const classExtraV2 = z.strictObject({
  service: words,
  photo: photoContract.nullable(),
  photos: z.array(z.strictObject({ photo: photoContract, alt: maybe })).max(MAX_CLASS_PHOTOS),
  summary: maybe,
  whats_included: maybe,
  what_to_bring: maybe,
});

/** A category of the work (§4.7): `name` 1–40 characters, no blanks around it. */
const categoryContract = z.strictObject({
  id: uuid,
  slug: z.string().refine(slugOk, "a category's address breaks the page address rule"),
  name: words
    .refine((name) => name.trim() === name, "a category's name is sent trimmed")
    .refine(
      (name) => [...name].length <= CATEGORY_LIMITS.name,
      "a category's name is up to 40 characters",
    ),
  description: maybe,
});

const categoriesContract = z
  .array(categoryContract)
  .max(CATEGORY_LIMITS.count)
  .superRefine((categories, ctx) => {
    if (new Set(categories.map((c) => c.id.toLowerCase())).size !== categories.length) {
      ctx.addIssue({ code: "custom", message: "a category's id repeats" });
    }
    if (new Set(categories.map((c) => c.slug)).size !== categories.length) {
      ctx.addIssue({ code: "custom", message: "a category's address repeats" });
    }
  });

const buttonContract = z.strictObject({
  label: words,
  link: words.refine(linkOk, "a link outside the contract's forms"),
});

const base = {
  id: words,
  theme: z.enum(["indigo", "marigold", "bone"]).nullable(),
  anchor: z.string().refine(anchorOk, "an anchor breaks its pattern").nullable(),
  nav_label: maybe,
};

export const sectionContract = z.discriminatedUnion("type", [
  z.strictObject({
    ...base,
    type: z.literal("hero"),
    heading: maybe,
    body: maybe,
    button: buttonContract.nullable(),
    piece_id: uuid.nullable(),
    photo: photoContract.nullable(),
    alt: maybe,
    caption: maybe,
  }),
  z.strictObject({
    ...base,
    type: z.literal("classes"),
    heading: maybe,
    empty_text: maybe,
    layout: z.enum(["rows", "cards"]).nullable(),
    limit: z.number().int().min(1).max(CLASSES_LIMIT_MAX).nullable(),
    button: buttonContract.nullable(),
    // §4.8: class types' slugs; null or absent is every class, [] none.
    class_types: z
      .array(words)
      .max(MAX_CLASS_TYPES)
      .refine((slugs) => new Set(slugs).size === slugs.length, "a class type repeats")
      .nullable()
      .optional(),
  }),
  z.strictObject({
    ...base,
    type: z.literal("work"),
    heading: maybe,
    piece_ids: z.array(uuid).nullable(),
    show_count: z.boolean(),
    category_id: uuid.nullable(),
    limit: z.number().int().min(1).max(WORK_LIMIT_MAX).nullable(),
    show_filter: z.boolean(),
    button: buttonContract.nullable(),
  }),
  z.strictObject({
    ...base,
    type: z.literal("about"),
    heading: maybe,
    body: maybe,
    photo: photoContract.nullable(),
    alt: maybe,
  }),
  z.strictObject({
    ...base,
    type: z.literal("newsletter"),
    heading: maybe,
    body: maybe,
    button_label: maybe,
  }),
  z.strictObject({ ...base, type: z.literal("text"), heading: maybe, body: words }),
  z.strictObject({
    ...base,
    type: z.literal("text_photo"),
    heading: maybe,
    body: words,
    photo: photoContract,
    alt: maybe,
    photo_side: z.enum(["left", "right"]),
    button: buttonContract.nullable(),
  }),
  z.strictObject({
    ...base,
    type: z.literal("gallery"),
    heading: maybe,
    photos: z
      .array(z.strictObject({ photo: photoContract, alt: maybe, caption: maybe }))
      .min(1)
      .max(MAX_GALLERY_PHOTOS),
  }),
  z.strictObject({ ...base, type: z.literal("quote"), text: words, attribution: maybe }),
  z.strictObject({
    ...base,
    type: z.literal("faq"),
    heading: maybe,
    items: z
      .array(z.strictObject({ question: words, answer: words }))
      .min(1)
      .max(MAX_FAQ_ITEMS),
  }),
  z.strictObject({
    ...base,
    type: z.literal("button"),
    heading: maybe,
    body: maybe,
    button: buttonContract,
  }),
]);

export const pageContract = z
  .strictObject({
    id: words,
    slug: z
      .string()
      .refine((slug) => slug === "" || slugOk(slug), "a page address breaks its rule"),
    title: words,
    in_nav: z.boolean(),
    nav_label: maybe,
    seo_title: maybe,
    seo_description: maybe,
    sections: z.array(sectionContract).max(MAX_SECTIONS_PER_PAGE),
  })
  .superRefine((page, ctx) => {
    page.sections.forEach((section, i) => {
      if (section.type === "hero" && i > 0) {
        ctx.addIssue({ code: "custom", message: "a hero only as the first section" });
      }
    });
    const anchors = page.sections.map((s) => s.anchor).filter((a): a is string => a !== null);
    if (new Set(anchors).size !== anchors.length) {
      ctx.addIssue({ code: "custom", message: "an anchor repeats on its page" });
    }
    if (
      (page.slug === "" || page.slug === "classes") &&
      page.sections.some((s) => s.type === "work" && s.show_filter)
    ) {
      ctx.addIssue({
        code: "custom",
        message: "show_filter only on a page other than home and classes",
      });
    }
  });

const pagesContract = z
  .array(pageContract)
  .min(1)
  .max(MAX_PAGES)
  .superRefine((pages, ctx) => {
    if (pages[0]?.slug !== "" || pages.filter((p) => p.slug === "").length !== 1) {
      ctx.addIssue({ code: "custom", message: "exactly one home page, first" });
    }
    for (const page of pages) {
      if (page.slug === "" && page.in_nav) {
        ctx.addIssue({ code: "custom", message: "home is never listed (in_nav false)" });
      }
      if (page.slug !== "" && page.sections.some((s) => s.nav_label !== null)) {
        ctx.addIssue({ code: "custom", message: "a menu name only on home's sections" });
      }
    }
    if (new Set(pages.map((p) => p.slug)).size !== pages.length) {
      ctx.addIssue({ code: "custom", message: "a page address repeats" });
    }
    const all = pages.flatMap((p) => p.sections);
    if (all.filter((s) => s.type === "newsletter").length > 1) {
      ctx.addIssue({ code: "custom", message: "more than one newsletter section" });
    }
    if (all.filter((s) => s.type === "work" && s.show_filter).length > 1) {
      ctx.addIssue({ code: "custom", message: "show_filter on more than one work section" });
    }
  });

/** A menu label (§4.6): not blank, at most 30 code points once trimmed. */
const menuLabel = z
  .string()
  .refine((label) => label.trim() !== "", "a menu label is never blank")
  .refine(
    (label) => [...label.trim()].length <= MENU_LIMITS.label,
    "a menu label is up to 30 characters (code points, trimmed)",
  );
const menuLink = z.string().refine(linkOk, "a link outside the contract's forms");

/** A submenu item: no submenu of its own (`children` absent, null or empty; we send none). */
const menuChild = z.strictObject({
  id: uuid,
  label: menuLabel,
  link: menuLink,
  children: z.array(z.never()).max(0).nullable().optional(),
});

const menuItem = z
  .strictObject({
    id: uuid,
    label: menuLabel,
    link: menuLink.nullable(),
    children: z.array(menuChild).max(MENU_LIMITS.perParent),
  })
  .superRefine((item, ctx) => {
    if (item.link === null && item.children.length === 0) {
      ctx.addIssue({ code: "custom", message: "no link only on an item with a submenu" });
    }
  });

/**
 * The header menu (§4.6): two levels, within the limits, each id once. The
 * suite never sends an empty one (no `menu` key instead), so at least one item.
 */
export const menuContract = z
  .array(menuItem)
  .min(1)
  .max(MENU_LIMITS.top)
  .superRefine((menu, ctx) => {
    const ids = menu.flatMap((item) => [item.id, ...item.children.map((child) => child.id)]);
    if (ids.length > MENU_LIMITS.total) {
      ctx.addIssue({ code: "custom", message: "more than 40 menu items in all" });
    }
    if (new Set(ids.map((id) => id.toLowerCase())).size !== ids.length) {
      ctx.addIssue({ code: "custom", message: "a menu item's id repeats" });
    }
  });

const labelsContract = z.strictObject(
  Object.fromEntries(LABEL_KEYS.map((key) => [key, maybe])) as Record<LabelKey, typeof maybe>,
);

const published = {
  found: z.literal(true),
  version: z.number().int().positive(),
  published_at: words,
  draft: z.literal(false),
};
const draft = {
  found: z.literal(true),
  version: z.number().int().nonnegative(),
  published_at: maybe,
  draft: z.literal(true),
  draft_revision: z.number().int().nonnegative(),
};
const bodyV1 = {
  site: z.strictObject(siteV1),
  pieces: z.array(piece),
  class_extras: z.array(classExtra),
};
const bodyV2 = {
  schema: z.literal(2),
  site: z.strictObject({ ...siteV1, footer_note: maybe }),
  labels: labelsContract,
  pieces: z.array(pieceV2),
  piece_categories: categoriesContract,
  class_extras: z.array(classExtraV2),
  pages: pagesContract,
  menu: menuContract.optional(),
};

/**
 * §4.7 across the answer: a piece's categories and a work section's
 * `category_id` are each one of `piece_categories`.
 */
const knownCategories = (
  answer: {
    piece_categories: { id: string }[];
    pieces: { category_ids: string[] }[];
    pages: { sections: { type: string; category_id?: string | null }[] }[];
  },
  ctx: z.RefinementCtx,
) => {
  const known = new Set(answer.piece_categories.map((c) => c.id.toLowerCase()));
  if (answer.pieces.some((p) => p.category_ids.some((id) => !known.has(id.toLowerCase())))) {
    ctx.addIssue({ code: "custom", message: "a piece names a category that isn't sent" });
  }
  const sections = answer.pages.flatMap((p) => p.sections);
  if (
    sections.some(
      (s) => s.type === "work" && s.category_id && !known.has(s.category_id.toLowerCase()),
    )
  ) {
    ctx.addIssue({ code: "custom", message: "a work section's category_id isn't sent" });
  }
};

/** At most one piece is the hero. */
const oneHeroPiece = <T extends { pieces: { hero: boolean }[] }>(
  answer: T,
  ctx: z.RefinementCtx,
) => {
  if (answer.pieces.filter((p) => p.hero).length > 1) {
    ctx.addIssue({ code: "custom", message: "more than one piece at the top" });
  }
};

export const publishedV1Contract = z
  .strictObject({ ...published, ...bodyV1 })
  .superRefine(oneHeroPiece);
export const draftV1Contract = z.strictObject({ ...draft, ...bodyV1 }).superRefine(oneHeroPiece);
export const publishedV2Contract = z
  .strictObject({ ...published, ...bodyV2 })
  .superRefine(oneHeroPiece)
  .superRefine(knownCategories);
export const draftV2Contract = z
  .strictObject({ ...draft, ...bodyV2 })
  .superRefine(oneHeroPiece)
  .superRefine(knownCategories);
export const notFoundContract = z.strictObject({ found: z.literal(false) });

/** Every answer the endpoint may give with a 200. */
export const siteContentContract = z.union([
  notFoundContract,
  publishedV1Contract,
  draftV1Contract,
  publishedV2Contract,
  draftV2Contract,
]);

export type SiteContentContract = z.infer<typeof siteContentContract>;

/**
 * Two sections with no anchor of their own can still answer to the same
 * default one (two work sections are both `#work`). The contract leaves that
 * to the site; the editor refuses it. For tests that want the stricter rule.
 */
export function anchorsClash(sections: { type: string; anchor: string | null }[]): boolean {
  const anchors = sections.map((s) => effectiveAnchor(s)).filter((a): a is string => a !== null);
  return new Set(anchors).size !== anchors.length;
}
