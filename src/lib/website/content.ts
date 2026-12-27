/**
 * Pure. The website's content as the site reads it (`GET /api/site/content`,
 * docs/website-tool.md "The contract", the site's DATA_CONTRACT.md §3.1),
 * made from the snapshot `private.website_snapshot` serves in storage terms.
 *
 * The site fails its build on anything off-contract, so everything here is
 * defensive: a field of the wrong kind reads as null (or its default), empty
 * and blank strings are sent as null (the business's name excepted, which is
 * always a string), and a piece without a photo or a title (which a publish
 * refuses, so only a preview can meet one) is left out rather than sent
 * broken.
 */

import { isSizeLabel, type SizeLabel } from "./limits";
import { publicMenu, type MenuItem, type MenuRow } from "./menu";
import { websitePhotoUrl } from "./photo-url";
import { CATEGORY_LIMITS } from "./categories";
import { classTypeSlugMap, classTypesOut } from "./class-types";
import {
  CLASSES_LIMIT_MAX,
  LABEL_KEYS,
  MAX_CLASS_PHOTOS,
  MAX_FAQ_ITEMS,
  MAX_GALLERY_PHOTOS,
  MAX_PAGES,
  MAX_SECTIONS_PER_PAGE,
  WORK_LIMIT_MAX,
  anchorOk,
  isSectionKind,
  isTheme,
  isUuid,
  linkOk,
  slugOk,
  type LabelKey,
  type SectionKind,
  type SectionTheme,
} from "./sections";

export type Photo = { url: string; width: number; height: number };

export type SiteText = {
  display_name: string;
  tagline: string | null;
  intro: string | null;
  bio: string | null;
  about_photo: Photo | null;
  instagram_url: string | null;
  contact_email: string | null;
  cancellation_policy: string | null;
  seo_title: string | null;
  seo_description: string | null;
  /** Schema 2 only (§4.1). */
  footer_note?: string | null;
};

export type SitePiece = {
  id: string;
  title: string;
  photo: Photo;
  alt: string | null;
  year: number | null;
  size: number | null;
  size_label: SizeLabel;
  materials: string | null;
  hero: boolean;
  /** Schema 2 only (§4.7): ids of `piece_categories`, in her order of them. */
  category_ids?: string[];
};

/** A category of the work (§4.7), schema 2 only. */
export type SiteCategory = { id: string; slug: string; name: string; description: string | null };

/** One of a class's extra photos (§4.7). */
export type SiteClassPhoto = { photo: Photo; alt: string | null };

export type SiteClassExtra = {
  /** The Bookings service's slug. */
  service: string;
  photo: Photo | null;
  /** Schema 2 only (§4.7): up to 12, after `photo`. */
  photos?: SiteClassPhoto[];
  summary: string | null;
  whats_included: string | null;
  what_to_bring: string | null;
};

/** A Button (§4.1): both parts there, the link one of the contract's forms. */
export type SiteButton = { label: string; link: string };

type SectionBase = {
  id: string;
  theme: SectionTheme | null;
  anchor: string | null;
  nav_label: string | null;
};

/** A section as the site reads it (§4.1): its kind's fields spread beside id, theme and anchor. */
export type SiteSection = SectionBase &
  (
    | {
        type: "hero";
        heading: string | null;
        body: string | null;
        button: SiteButton | null;
        piece_id: string | null;
        photo: Photo | null;
        alt: string | null;
        caption: string | null;
      }
    | {
        type: "classes";
        heading: string | null;
        empty_text: string | null;
        layout: "rows" | "cards" | null;
        limit: number | null;
        button: SiteButton | null;
        /**
         * §4.8: only dates of these class types, by their slugs now. Left out
         * for every class; `[]` when none of the chosen types is left.
         */
        class_types?: string[];
      }
    | {
        type: "work";
        heading: string | null;
        piece_ids: string[] | null;
        show_count: boolean;
        category_id: string | null;
        limit: number | null;
        show_filter: boolean;
        button: SiteButton | null;
      }
    | {
        type: "about";
        heading: string | null;
        body: string | null;
        photo: Photo | null;
        alt: string | null;
      }
    | {
        type: "newsletter";
        heading: string | null;
        body: string | null;
        button_label: string | null;
      }
    | { type: "text"; heading: string | null; body: string }
    | {
        type: "text_photo";
        heading: string | null;
        body: string;
        photo: Photo;
        alt: string | null;
        photo_side: "left" | "right";
        button: SiteButton | null;
      }
    | {
        type: "gallery";
        heading: string | null;
        photos: { photo: Photo; alt: string | null; caption: string | null }[];
      }
    | { type: "quote"; text: string; attribution: string | null }
    | {
        type: "faq";
        heading: string | null;
        items: { question: string; answer: string }[];
      }
    | { type: "button"; heading: string | null; body: string | null; button: SiteButton }
  );

export type SitePage = {
  id: string;
  /** '' is home: exactly one, always first. */
  slug: string;
  title: string;
  in_nav: boolean;
  nav_label: string | null;
  seo_title: string | null;
  seo_description: string | null;
  sections: SiteSection[];
};

/** The words on class pages (§4.3): every key, null where the site's own words stand. */
export type SiteLabels = Record<LabelKey, string | null>;

type ContentBody = {
  site: SiteText;
  pieces: SitePiece[];
  class_extras: SiteClassExtra[];
};

/** A top-level item of the header menu (§4.6); a null link only opens its submenu. */
export type SiteMenuItem = MenuItem;

/**
 * What schema 2 adds (§4.1). A schema-1 answer has none of these keys.
 * `menu` (§4.6) is there only when the business arranged its own and
 * something of it shows; absent, the site makes the automatic header (§4.2).
 */
export type SchemaTwo = {
  schema: 2;
  labels: SiteLabels;
  /** §4.7: her categories of the work, in her order (empty when she has none). */
  piece_categories: SiteCategory[];
  pages: SitePage[];
  menu?: SiteMenuItem[];
};

export type PublishedSiteContent = ContentBody &
  Partial<SchemaTwo> & {
    found: true;
    version: number;
    published_at: string;
    draft: false;
  };

export type DraftSiteContent = ContentBody &
  Partial<SchemaTwo> & {
    found: true;
    /** The last published version, or 0 when nothing has been published. */
    version: number;
    /** When that version was published; null when the draft answer doesn't say or nothing was. */
    published_at: string | null;
    draft: true;
    draft_revision: number;
  };

export type SiteContent = PublishedSiteContent | DraftSiteContent;
export type NotFound = { found: false };
export type SiteContentAnswer = SiteContent | NotFound;

export const notFound: NotFound = Object.freeze({ found: false }) as NotFound;

/** Turns a storage path in the public `website` bucket into its address (`websitePhotoUrl`). */
export type PhotoUrl = (path: string) => string;

export type ContentMeta = (
  | { draft: false; version: number; published_at: string }
  | { draft: true; version: number; draft_revision: number; published_at?: string | null }
) & {
  /** §4.8: the workspace's class types now, id → slug (the row's `class_type_slugs`). */
  classTypes?: ReadonlyMap<string, string>;
};

type Obj = Record<string, unknown>;
const obj = (value: unknown): Obj =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Obj) : {};

/** A non-blank string as it was stored, else null. */
const text = (value: unknown): string | null =>
  typeof value === "string" && value.trim() !== "" ? value : null;

const wholeNumber = (value: unknown): number | null => {
  const n = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
  return typeof n === "number" && Number.isSafeInteger(n) ? n : null;
};

const finiteNumber = (value: unknown): number | null => {
  const n = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
  return typeof n === "number" && Number.isFinite(n) ? n : null;
};

/** `{path, width, height}` from storage, as `{url, width, height}`; null when any part is off. */
export function toPhoto(raw: unknown, photoUrl: PhotoUrl): Photo | null {
  const photo = obj(raw);
  const path = text(photo.path);
  const width = wholeNumber(photo.width);
  const height = wholeNumber(photo.height);
  if (!path || !width || !height || width < 1 || height < 1) return null;
  return { url: photoUrl(path), width, height };
}

function toSiteText(raw: unknown, photoUrl: PhotoUrl): SiteText {
  const site = obj(raw);
  return {
    display_name: typeof site.display_name === "string" ? site.display_name : "",
    tagline: text(site.tagline),
    intro: text(site.intro),
    bio: text(site.bio),
    about_photo: toPhoto(site.about_photo, photoUrl),
    instagram_url: text(site.instagram_url),
    contact_email: text(site.contact_email),
    cancellation_policy: text(site.cancellation_policy),
    seo_title: text(site.seo_title),
    seo_description: text(site.seo_description),
  };
}

function toPiece(raw: unknown, photoUrl: PhotoUrl): SitePiece | null {
  const piece = obj(raw);
  const id = text(piece.id);
  const title = text(piece.title);
  const photo = toPhoto(piece.photo, photoUrl);
  if (!id || !title || !photo) return null;
  return {
    id,
    title,
    photo,
    alt: text(piece.alt),
    year: wholeNumber(piece.year),
    size: finiteNumber(piece.size),
    size_label: isSizeLabel(piece.size_label) ? piece.size_label : "tall",
    materials: text(piece.materials),
    hero: piece.hero === true,
  };
}

/**
 * A class extra. In a schema-2 answer (`two`) it carries its extra photos
 * after `photo` (§4.7): those without a picture are left out, at most 12.
 */
function toClassExtra(raw: unknown, photoUrl: PhotoUrl, two = false): SiteClassExtra | null {
  const extra = obj(raw);
  const service = text(extra.service);
  if (!service) return null;
  return {
    service,
    photo: toPhoto(extra.photo, photoUrl),
    ...(two
      ? {
          photos: list(extra.photos)
            .map((item) => {
              const p = obj(item);
              const photo = toPhoto(p.photo, photoUrl);
              return photo ? { photo, alt: text(p.alt) } : null;
            })
            .filter((item) => item !== null)
            .slice(0, MAX_CLASS_PHOTOS),
        }
      : {}),
    summary: text(extra.summary),
    whats_included: text(extra.whats_included),
    what_to_bring: text(extra.what_to_bring),
  };
}

const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

/** A Button with both parts and a link of the contract's forms, else null. */
function toButton(raw: unknown): SiteButton | null {
  const button = obj(raw);
  const label = text(button.label);
  const link = text(button.link);
  return label && link && linkOk(link) ? { label, link } : null;
}

const pieceId = (value: unknown): string | null => (isUuid(value) ? value : null);

/** A whole number from 1 to `max` (a number, or words of one), else null ("all"). */
const howMany = (value: unknown, max: number): number | null => {
  const n = wholeNumber(value);
  return n !== null && n >= 1 && n <= max ? n : null;
};

/**
 * Her categories (§4.7) from the snapshot, in her order: each with a uuid,
 * an address of the page address rule and a name of 1–40 characters once
 * trimmed (sent trimmed); a repeated id or address is left out, and no more
 * than 20 are sent.
 */
function toCategories(raw: unknown): SiteCategory[] {
  const ids = new Set<string>();
  const slugs = new Set<string>();
  const categories: SiteCategory[] = [];
  for (const item of list(raw)) {
    const c = obj(item);
    const id = isUuid(c.id) ? c.id : null;
    const slug = typeof c.slug === "string" && slugOk(c.slug) ? c.slug : null;
    const name = text(c.name)?.trim() ?? null;
    if (!id || !slug || !name || [...name].length > CATEGORY_LIMITS.name) continue;
    if (ids.has(id.toLowerCase()) || slugs.has(slug)) continue;
    ids.add(id.toLowerCase());
    slugs.add(slug);
    categories.push({ id, slug, name, description: text(c.description) });
    if (categories.length >= CATEGORY_LIMITS.count) break;
  }
  return categories;
}

/** Category ids, lowercased, of the categories sent, each to its sent spelling. */
type Known = Map<string, string>;

/**
 * One section from the snapshot (its fields spread beside id, type, theme and
 * anchor; photos as `{path, width, height}`), or null when it can't be sent:
 * an unknown kind, or a required part missing (the snapshot leaves unfinished
 * sections out, so only a broken row meets this). Gallery photos without a
 * picture and questions without both halves are left out; a list left empty
 * drops the section.
 */
function toSection(
  raw: unknown,
  photoUrl: PhotoUrl,
  known: Known,
  classTypes: ReadonlyMap<string, string>,
): SiteSection | null {
  const s = obj(raw);
  const id = text(s.id);
  const type = s.type;
  if (!id || !isSectionKind(type)) return null;
  const base: SectionBase = {
    id,
    theme: isTheme(s.theme) ? s.theme : null,
    anchor: typeof s.anchor === "string" && anchorOk(s.anchor) ? s.anchor : null,
    nav_label: text(s.nav_label),
  };
  const heading = text(s.heading);
  const body = text(s.body);
  switch (type as SectionKind) {
    case "hero":
      return {
        ...base,
        type: "hero",
        heading,
        body,
        button: toButton(s.button),
        piece_id: pieceId(s.piece_id),
        photo: toPhoto(s.photo, photoUrl),
        alt: text(s.alt),
        caption: text(s.caption),
      };
    case "classes": {
      // §4.8: stored by id, sent as the slugs they have now; every class: left out.
      const types = classTypesOut(s.class_type_ids, classTypes);
      return {
        ...base,
        type: "classes",
        heading,
        empty_text: text(s.empty_text),
        layout: s.layout === "rows" || s.layout === "cards" ? s.layout : null,
        limit: howMany(s.limit, CLASSES_LIMIT_MAX),
        button: toButton(s.button),
        ...(types !== null ? { class_types: types } : {}),
      };
    }
    case "work":
      return {
        ...base,
        type: "work",
        heading,
        // Kept as given: the site skips ids it has no piece for.
        piece_ids: Array.isArray(s.piece_ids)
          ? [...new Set(s.piece_ids.filter((value): value is string => isUuid(value)))]
          : null,
        show_count: s.show_count !== false,
        // Only one of the categories sent: the site fails on any other.
        category_id: isUuid(s.category_id)
          ? (known.get(s.category_id.toLowerCase()) ?? null)
          : null,
        limit: howMany(s.limit, WORK_LIMIT_MAX),
        // Where it may be on is decided for the whole site in `toPages`.
        show_filter: s.show_filter === true,
        button: toButton(s.button),
      };
    case "about":
      return {
        ...base,
        type: "about",
        heading,
        body,
        photo: toPhoto(s.photo, photoUrl),
        alt: text(s.alt),
      };
    case "newsletter":
      return { ...base, type: "newsletter", heading, body, button_label: text(s.button_label) };
    case "text":
      return body ? { ...base, type: "text", heading, body } : null;
    case "text_photo": {
      const photo = toPhoto(s.photo, photoUrl);
      if (!body || !photo) return null;
      return {
        ...base,
        type: "text_photo",
        heading,
        body,
        photo,
        alt: text(s.alt),
        photo_side: s.photo_side === "left" ? "left" : "right",
        button: toButton(s.button),
      };
    }
    case "gallery": {
      const photos = list(s.photos)
        .map((item) => {
          const p = obj(item);
          const photo = toPhoto(p.photo, photoUrl);
          return photo ? { photo, alt: text(p.alt), caption: text(p.caption) } : null;
        })
        .filter((item) => item !== null)
        .slice(0, MAX_GALLERY_PHOTOS);
      return photos.length > 0 ? { ...base, type: "gallery", heading, photos } : null;
    }
    case "quote": {
      const words = text(s.text);
      return words
        ? { ...base, type: "quote", text: words, attribution: text(s.attribution) }
        : null;
    }
    case "faq": {
      const items = list(s.items)
        .map((item) => {
          const i = obj(item);
          const question = text(i.question);
          const answer = text(i.answer);
          return question && answer ? { question, answer } : null;
        })
        .filter((item) => item !== null)
        .slice(0, MAX_FAQ_ITEMS);
      return items.length > 0 ? { ...base, type: "faq", heading, items } : null;
    }
    case "button": {
      const button = toButton(s.button);
      return button ? { ...base, type: "button", heading, body, button } : null;
    }
  }
}

/** "press-kit" → "Press kit": a title for a page whose own went missing. */
const titleFromSlug = (slug: string) => {
  const words = slug.replace(/-/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/**
 * The pages (§4.1), or null when the snapshot has none to send (then the
 * answer is schema 1). Home ('') first, then the others in the snapshot's
 * order; a page whose address breaks the contract, or repeats, is left out.
 * On each page: a hero only as its first section, at most 30 sections, an
 * anchor of its own at most once (a repeat is sent without one), any number
 * of classes sections (§4.8); on the whole site one newsletter section, the
 * first met. `show_filter` (§4.7) stays on for one work section of the site
 * at most, the first met, and never on home or on the page `classes`.
 */
function toPages(
  raw: unknown,
  displayName: string,
  photoUrl: PhotoUrl,
  known: Known = new Map(),
  classTypes: ReadonlyMap<string, string> = new Map(),
): SitePage[] | null {
  if (!Array.isArray(raw)) return null;
  const seen = new Set<string>();
  const pages: (SitePage & { home: boolean })[] = [];
  const onSite = new Set<SectionKind>();
  for (const item of raw) {
    const p = obj(item);
    const id = text(p.id);
    const slug = typeof p.slug === "string" ? p.slug : null;
    if (!id || slug === null || seen.has(slug) || (slug !== "" && !slugOk(slug))) continue;
    seen.add(slug);
    const anchors = new Set<string>();
    const sections: SiteSection[] = [];
    for (const rawSection of list(p.sections)) {
      const section = toSection(rawSection, photoUrl, known, classTypes);
      if (!section) continue;
      // The header lists home's sections only (§4.2): no menu name elsewhere.
      if (slug !== "") section.nav_label = null;
      if (section.type === "hero" && sections.length > 0) continue;
      if (section.type === "newsletter") {
        if (onSite.has(section.type)) continue;
        onSite.add(section.type);
      }
      if (section.anchor) {
        if (anchors.has(section.anchor)) section.anchor = null;
        else anchors.add(section.anchor);
      }
      sections.push(section);
      if (sections.length >= MAX_SECTIONS_PER_PAGE) break;
    }
    pages.push({
      home: slug === "",
      id,
      slug,
      title: text(p.title) ?? (slug === "" ? displayName.trim() || "Home" : titleFromSlug(slug)),
      // Home is never listed (§4.1): its sections make the header.
      in_nav: slug !== "" && p.in_nav !== false,
      nav_label: text(p.nav_label),
      seo_title: text(p.seo_title),
      seo_description: text(p.seo_description),
      sections,
    });
  }
  const home = pages.find((page) => page.home);
  if (!home) return null;
  const sent = [home, ...pages.filter((page) => !page.home)]
    .slice(0, MAX_PAGES)
    .map(({ home: _home, ...page }) => page);
  // One filter on the site at most, on a page of its own (§4.7), in the order sent.
  let filterSeen = false;
  for (const page of sent) {
    for (const section of page.sections) {
      if (section.type !== "work" || !section.show_filter) continue;
      if (page.slug === "" || page.slug === "classes" || filterSeen) section.show_filter = false;
      else filterSeen = true;
    }
  }
  return sent;
}

/**
 * The header menu (§4.6) from the snapshot's `menu`, checked again: the
 * snapshot sends only shown, finished items while the business's own menu is
 * on, but nothing §4.6 forbids may reach the site whatever it holds. Each
 * item is read back into a stored row (blank words as nothing, a blank link
 * as none) and put through `publicMenu`, the one rule: blank or too-long
 * labels, links outside the Button rule, a submenu item without a link, a
 * top-level item with no link and no submenu, a third level, repeated or
 * non-uuid ids and anything past the limits are left out. Null when nothing
 * is left (then the answer has no `menu`).
 */
/** Stands in for a link of the wrong type: `linkOk` refuses it, so `publicMenu` drops the item. */
const NOT_A_LINK = "not a link";

function toMenu(raw: unknown): SiteMenuItem[] | null {
  if (!Array.isArray(raw)) return null;
  const rows: MenuRow[] = [];
  // A link that isn't words is a link that doesn't work (the item is left
  // out), never "no link" (which would turn it into a heading).
  const link = (value: unknown): string | null =>
    typeof value === "string"
      ? value.trim() === ""
        ? null
        : value
      : value == null
        ? null
        : NOT_A_LINK;
  raw.forEach((item, i) => {
    const top = obj(item);
    const id = typeof top.id === "string" ? top.id : "";
    rows.push({
      id,
      parent_id: null,
      position: i,
      label: text(top.label) ?? "",
      link: link(top.link),
      hidden: false,
    });
    list(top.children).forEach((child, j) => {
      const c = obj(child);
      rows.push({
        id: typeof c.id === "string" ? c.id : "",
        parent_id: id,
        position: j,
        label: text(c.label) ?? "",
        link: link(c.link),
        hidden: false,
      });
    });
  });
  return publicMenu(rows);
}

/**
 * A version's content without the keys kept for ourselves (those starting
 * with "_", such as `_draft`, the whole draft a restore brings back). The
 * database already leaves them out of what it serves
 * (`website_published_content`); nothing below reads them either.
 */
function ownKeysOnly(content: Obj): Obj {
  return Object.fromEntries(Object.entries(content).filter(([key]) => !key.startsWith("_")));
}

/** Every §4.3 key, null where nothing of the business's own is set. */
function toLabels(raw: unknown): SiteLabels {
  const labels = obj(raw);
  return Object.fromEntries(LABEL_KEYS.map((key) => [key, text(labels[key])])) as SiteLabels;
}

/**
 * The contract's answer from a snapshot (`{site, pieces, class_extras}` in
 * storage terms). At most one piece is the hero: the first one marked.
 *
 * A snapshot with pages (docs/website-v2.md) is a schema-2 answer: `schema: 2`,
 * `site.footer_note`, `labels` with every §4.3 key and `pages`. Without pages
 * (or without a home page among them) it is the v1 answer, key for key.
 */
export function toPublicContent(
  snapshot: unknown,
  meta: ContentMeta,
  photoUrl: PhotoUrl = websitePhotoUrl,
): SiteContent {
  const content = ownKeysOnly(obj(snapshot));
  let heroSeen = false;
  const rawPieces: unknown[] = [];
  const pieces = list(content.pieces)
    .map((raw) => {
      const piece = toPiece(raw, photoUrl);
      if (piece) rawPieces.push(raw);
      return piece;
    })
    .filter((piece): piece is SitePiece => piece !== null)
    .map((piece) => {
      if (!piece.hero) return piece;
      if (heroSeen) return { ...piece, hero: false };
      heroSeen = true;
      return piece;
    });
  const site = toSiteText(content.site, photoUrl);
  const categories = toCategories(content.piece_categories);
  const known: Known = new Map(categories.map((c) => [c.id.toLowerCase(), c.id]));
  const pages = toPages(content.pages, site.display_name, photoUrl, known, meta.classTypes);
  const menu = pages ? toMenu(content.menu) : null;
  const classExtras = list(content.class_extras)
    .map((raw) => toClassExtra(raw, photoUrl, pages !== null))
    .filter((extra): extra is SiteClassExtra => extra !== null);
  const body: ContentBody | (ContentBody & SchemaTwo) = pages
    ? {
        schema: 2 as const,
        site: { ...site, footer_note: text(obj(content.site).footer_note) },
        labels: toLabels(content.labels),
        pages,
        ...(menu ? { menu } : {}),
        // Only ids of the categories sent, each once, in her order of categories.
        pieces: pieces.map((piece, i) => {
          const mine = new Set(
            list(obj(rawPieces[i]).category_ids)
              .filter((value): value is string => isUuid(value))
              .map((value) => value.toLowerCase()),
          );
          return {
            ...piece,
            category_ids: categories.filter((c) => mine.has(c.id.toLowerCase())).map((c) => c.id),
          };
        }),
        piece_categories: categories,
        class_extras: classExtras,
      }
    : { site, pieces, class_extras: classExtras };
  const version = Math.max(0, wholeNumber(meta.version) ?? 0);
  if (meta.draft) {
    return {
      found: true,
      version,
      published_at: text(meta.published_at) ?? null,
      draft: true,
      draft_revision: Math.max(0, wholeNumber(meta.draft_revision) ?? 0),
      ...body,
    };
  }
  return { found: true, version, published_at: meta.published_at, draft: false, ...body };
}

/** The published answer from `website_published_content`; null when it isn't one. */
export function fromPublishedRow(
  row: unknown,
  photoUrl: PhotoUrl = websitePhotoUrl,
): PublishedSiteContent | null {
  const answer = obj(row);
  const version = wholeNumber(answer.version);
  const publishedAt = text(answer.published_at);
  if (!version || version < 1 || !publishedAt) return null;
  return toPublicContent(
    answer.content,
    {
      draft: false,
      version,
      published_at: publishedAt,
      classTypes: classTypeSlugMap(answer.class_type_slugs),
    },
    photoUrl,
  ) as PublishedSiteContent;
}

/** The draft answer from `website_draft_content`; null when it isn't one (a wrong token). */
export function fromDraftRow(
  row: unknown,
  photoUrl: PhotoUrl = websitePhotoUrl,
): DraftSiteContent | null {
  if (!row || typeof row !== "object") return null;
  const answer = obj(row);
  const revision = wholeNumber(answer.draft_revision);
  if (revision === null || !answer.content || typeof answer.content !== "object") return null;
  return toPublicContent(
    answer.content,
    {
      draft: true,
      version: wholeNumber(answer.version) ?? 0,
      draft_revision: revision,
      published_at: text(answer.published_at),
      classTypes: classTypeSlugMap(answer.class_type_slugs),
    },
    photoUrl,
  ) as DraftSiteContent;
}
