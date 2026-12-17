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
import { websitePhotoUrl } from "./photo-url";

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
};

export type SiteClassExtra = {
  /** The Bookings service's slug. */
  service: string;
  photo: Photo | null;
  summary: string | null;
  whats_included: string | null;
  what_to_bring: string | null;
};

type ContentBody = {
  site: SiteText;
  pieces: SitePiece[];
  class_extras: SiteClassExtra[];
};

export type PublishedSiteContent = ContentBody & {
  found: true;
  version: number;
  published_at: string;
  draft: false;
};

export type DraftSiteContent = ContentBody & {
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

export type ContentMeta =
  | { draft: false; version: number; published_at: string }
  | { draft: true; version: number; draft_revision: number; published_at?: string | null };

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

function toClassExtra(raw: unknown, photoUrl: PhotoUrl): SiteClassExtra | null {
  const extra = obj(raw);
  const service = text(extra.service);
  if (!service) return null;
  return {
    service,
    photo: toPhoto(extra.photo, photoUrl),
    summary: text(extra.summary),
    whats_included: text(extra.whats_included),
    what_to_bring: text(extra.what_to_bring),
  };
}

const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

/**
 * The contract's answer from a snapshot (`{site, pieces, class_extras}` in
 * storage terms). At most one piece is the hero: the first one marked.
 */
export function toPublicContent(
  snapshot: unknown,
  meta: ContentMeta,
  photoUrl: PhotoUrl = websitePhotoUrl,
): SiteContent {
  const content = obj(snapshot);
  let heroSeen = false;
  const pieces = list(content.pieces)
    .map((raw) => toPiece(raw, photoUrl))
    .filter((piece): piece is SitePiece => piece !== null)
    .map((piece) => {
      if (!piece.hero) return piece;
      if (heroSeen) return { ...piece, hero: false };
      heroSeen = true;
      return piece;
    });
  const body: ContentBody = {
    site: toSiteText(content.site, photoUrl),
    pieces,
    class_extras: list(content.class_extras)
      .map((raw) => toClassExtra(raw, photoUrl))
      .filter((extra): extra is SiteClassExtra => extra !== null),
  };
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
    { draft: false, version, published_at: publishedAt },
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
    },
    photoUrl,
  ) as DraftSiteContent;
}
