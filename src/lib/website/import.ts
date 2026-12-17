// "Import from my site", the pure part: reading the live site's `/content-export.json` (the
// contract's §3.1 shape, photos as full-size URLs on the live site) into what to copy, then,
// once the browser has copied each photo into our own storage, the content `website_import`
// takes. Defensive throughout: unknown keys are ignored, strings are trimmed and cut to the
// database's caps (`limits.ts`), a piece that can't be used is skipped with a reason, and a
// photo is only ever an https address on the live site's own host.
//
// The content handed to `website_import(p_tenant_id, p_content)` (photo ids already registered
// through `website_register_photo`, source 'import'):
//
//   {
//     site: { display_name, tagline, intro, bio, about_photo_id, instagram_url, contact_email,
//             cancellation_policy, seo_title, seo_description },      // text '' when none
//     pieces: [ { title, photo_id, alt, year, size, size_label, materials, hero, visible } ],
//                                                                    // in site order
//     class_extras: [ { service /* the service's slug */, photo_id, summary, whats_included,
//                       what_to_bring } ]
//   }
//
// `photo_id` / `about_photo_id` are uuids or null; `year` an integer or null; `size` a number or
// null; `size_label` tall | across | wide; at most one piece has `hero` true.

import { z } from "zod";
import {
  CLASS_EXTRA_LIMITS,
  PIECE_LIMITS,
  SITE_TEXT_LIMITS,
  SIZE_LABELS,
  SITE_LINK,
  SIZE_MAX,
  YEAR_MAX,
  YEAR_MIN,
  isSizeLabel,
  type SizeLabel,
} from "./limits";

export const EXPORT_PATH = "/content-export.json";
export const EXPORT_MAX_BYTES = 2 * 1024 * 1024;
export const MAX_IMPORT_PIECES = 500;
export const MAX_IMPORT_CLASS_EXTRAS = 200;
const SERVICE_MAX = 200;

type SiteTextKey = keyof typeof SITE_TEXT_LIMITS;
export type ImportSiteText = Record<SiteTextKey, string>;

export type PlannedPiece = {
  title: string;
  photo_url: string | null;
  alt: string;
  year: number | null;
  size: number | null;
  size_label: SizeLabel;
  materials: string;
  hero: boolean;
  visible: boolean;
};

export type PlannedClassExtra = {
  service: string;
  photo_url: string | null;
  summary: string;
  whats_included: string;
  what_to_bring: string;
};

export type Skipped = { what: string; reason: string };

/** What the export says to copy, before any photo is copied. */
export type ImportPlan = {
  site: ImportSiteText & { about_photo_url: string | null };
  pieces: PlannedPiece[];
  class_extras: PlannedClassExtra[];
  /** Every photo to copy, once each, in the order they're first used. */
  photoUrls: string[];
  /** Parts of the export left out, in plain words. */
  skipped: Skipped[];
};

export type ImportCounts = { pieces: number; classExtras: number; photos: number; text: number };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** A string trimmed and cut to `max`; anything else is ''. */
export function cleanText(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  return value
    .replace(/\r\n?/g, "\n")
    .replace(/\u0000/g, "")
    .trim()
    .slice(0, max)
    .trim();
}

/**
 * A photo address from the export, or null: a Photo object's `url` or a plain string, https,
 * on the live site's own host, with no port or sign-in details.
 */
export function photoAddress(raw: unknown, liveUrl: string): string | null {
  const text = isRecord(raw) ? raw.url : raw;
  if (typeof text !== "string" || text.trim() === "" || text.length > 2000) return null;
  let live: URL;
  let url: URL;
  try {
    live = new URL(liveUrl);
    url = new URL(text.trim(), live);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username || url.password || url.port !== "") return null;
  if (live.protocol !== "https:" || url.hostname.toLowerCase() !== live.hostname.toLowerCase()) {
    return null;
  }
  url.hash = "";
  return url.toString();
}

function readYear(value: unknown): number | null {
  const n = typeof value === "string" && value.trim() !== "" ? Number(value.trim()) : value;
  return typeof n === "number" && Number.isInteger(n) && n >= YEAR_MIN && n <= YEAR_MAX ? n : null;
}

function readSize(value: unknown): number | null {
  const n = typeof value === "string" && value.trim() !== "" ? Number(value.trim()) : value;
  if (typeof n !== "number" || !Number.isFinite(n)) return null;
  const size = Math.round(n * 100) / 100;
  // Above 0 and under SIZE_MAX, as the database keeps it.
  return size > 0 && size < SIZE_MAX ? size : null;
}

/** Only a link the database's `private.website_url` would keep (`SITE_LINK`), else blank. */
function readInstagram(value: unknown): string {
  const text = cleanText(value, SITE_TEXT_LIMITS.instagram_url.max);
  return text && SITE_LINK.test(text) ? text : "";
}

function readEmail(value: unknown): string {
  const text = cleanText(value, SITE_TEXT_LIMITS.contact_email.max);
  return /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(text) ? text : "";
}

/**
 * Reads the export. `{ error }` only when the file as a whole isn't one; anything smaller that
 * can't be used is left out and listed in `skipped`.
 */
export function parseSiteExport(raw: unknown, liveUrl: string): ImportPlan | { error: string } {
  if (!isRecord(raw)) return { error: "Your site's export file isn't in the shape we expected." };
  const skipped: Skipped[] = [];
  const photoUrls: string[] = [];
  const takePhoto = (value: unknown, what: string): string | null => {
    if (value === null || value === undefined || value === "") return null;
    const url = photoAddress(value, liveUrl);
    if (!url) {
      skipped.push({ what, reason: "Its photo isn't on your site's own address, so we left it." });
      return null;
    }
    if (!photoUrls.includes(url)) photoUrls.push(url);
    return url;
  };

  // The site's own words.
  const siteRaw = isRecord(raw.site) ? raw.site : {};
  const site = {} as ImportSiteText;
  for (const key of Object.keys(SITE_TEXT_LIMITS) as SiteTextKey[]) {
    site[key] = cleanText(siteRaw[key], SITE_TEXT_LIMITS[key].max);
  }
  site.instagram_url = readInstagram(siteRaw.instagram_url);
  if (cleanText(siteRaw.instagram_url, 1) && !site.instagram_url) {
    skipped.push({ what: "Instagram link", reason: "It isn't an https:// address." });
  }
  site.contact_email = readEmail(siteRaw.contact_email);
  if (cleanText(siteRaw.contact_email, 1) && !site.contact_email) {
    skipped.push({ what: "Contact email", reason: "It doesn't look like an email address." });
  }
  const about_photo_url = takePhoto(siteRaw.about_photo, "About photo");

  // The pieces, in site order. At most one is shown at the top.
  const pieces: PlannedPiece[] = [];
  const piecesRaw = Array.isArray(raw.pieces) ? raw.pieces : [];
  if (piecesRaw.length > MAX_IMPORT_PIECES) {
    skipped.push({
      what: `${piecesRaw.length - MAX_IMPORT_PIECES} pieces`,
      reason: `We copy up to ${MAX_IMPORT_PIECES} pieces.`,
    });
  }
  let heroTaken = false;
  piecesRaw.slice(0, MAX_IMPORT_PIECES).forEach((entry, index) => {
    const label = `Piece ${index + 1}`;
    if (!isRecord(entry)) {
      skipped.push({ what: label, reason: "We couldn't read it." });
      return;
    }
    const title = cleanText(entry.title, PIECE_LIMITS.title.max);
    const what = title ? `“${title}”` : label;
    const photo_url = takePhoto(entry.photo, what);
    if (!title && !photo_url) {
      skipped.push({ what, reason: "It has no title and no photo." });
      return;
    }
    const hero = entry.hero === true && !heroTaken;
    if (hero) heroTaken = true;
    pieces.push({
      title,
      photo_url,
      alt: cleanText(entry.alt, PIECE_LIMITS.alt.max),
      year: readYear(entry.year),
      size: readSize(entry.size),
      size_label: isSizeLabel(entry.size_label) ? entry.size_label : SIZE_LABELS[0],
      materials: cleanText(entry.materials, PIECE_LIMITS.materials.max),
      hero,
      visible: entry.visible !== false,
    });
  });

  // Class extras, one per service.
  const class_extras: PlannedClassExtra[] = [];
  const extrasRaw = Array.isArray(raw.class_extras) ? raw.class_extras : [];
  const seen = new Set<string>();
  extrasRaw.slice(0, MAX_IMPORT_CLASS_EXTRAS).forEach((entry, index) => {
    const label = `Class ${index + 1}`;
    if (!isRecord(entry)) {
      skipped.push({ what: label, reason: "We couldn't read it." });
      return;
    }
    const service = cleanText(entry.service, SERVICE_MAX);
    if (!service) {
      skipped.push({ what: label, reason: "It doesn't say which class it is for." });
      return;
    }
    if (seen.has(service)) {
      skipped.push({ what: `Class “${service}”`, reason: "It's in the file twice." });
      return;
    }
    seen.add(service);
    const extra: PlannedClassExtra = {
      service,
      photo_url: takePhoto(entry.photo, `Class “${service}”`),
      summary: cleanText(entry.summary, CLASS_EXTRA_LIMITS.summary.max),
      whats_included: cleanText(entry.whats_included, CLASS_EXTRA_LIMITS.whats_included.max),
      what_to_bring: cleanText(entry.what_to_bring, CLASS_EXTRA_LIMITS.what_to_bring.max),
    };
    if (!extra.photo_url && !extra.summary && !extra.whats_included && !extra.what_to_bring) return;
    class_extras.push(extra);
  });

  return { site: { ...site, about_photo_url }, pieces, class_extras, photoUrls, skipped };
}

/** How much the plan would copy, for the confirm step. */
export function importCounts(plan: ImportPlan): ImportCounts {
  const text = (Object.keys(SITE_TEXT_LIMITS) as SiteTextKey[]).filter((k) => plan.site[k]).length;
  return {
    pieces: plan.pieces.length,
    classExtras: plan.class_extras.length,
    photos: plan.photoUrls.length,
    text,
  };
}

const text = (max: number) => z.string().max(max);
const photoId = z.uuid().nullable();

/** What `importSite` accepts from the browser, checked again on the server before the rpc. */
export const importContentSchema = z.object({
  site: z.object({
    display_name: text(SITE_TEXT_LIMITS.display_name.max),
    tagline: text(SITE_TEXT_LIMITS.tagline.max),
    intro: text(SITE_TEXT_LIMITS.intro.max),
    bio: text(SITE_TEXT_LIMITS.bio.max),
    about_photo_id: photoId,
    instagram_url: text(SITE_TEXT_LIMITS.instagram_url.max),
    contact_email: text(SITE_TEXT_LIMITS.contact_email.max),
    cancellation_policy: text(SITE_TEXT_LIMITS.cancellation_policy.max),
    seo_title: text(SITE_TEXT_LIMITS.seo_title.max),
    seo_description: text(SITE_TEXT_LIMITS.seo_description.max),
  }),
  pieces: z
    .array(
      z.object({
        title: text(PIECE_LIMITS.title.max),
        photo_id: photoId,
        alt: text(PIECE_LIMITS.alt.max),
        year: z.number().int().min(YEAR_MIN).max(YEAR_MAX).nullable(),
        size: z.number().positive().lt(SIZE_MAX).nullable(),
        size_label: z.enum(SIZE_LABELS),
        materials: text(PIECE_LIMITS.materials.max),
        hero: z.boolean(),
        visible: z.boolean(),
      }),
    )
    .max(MAX_IMPORT_PIECES)
    .refine((pieces) => pieces.filter((p) => p.hero).length <= 1, "Only one piece can be on top."),
  class_extras: z
    .array(
      z.object({
        service: z.string().min(1).max(SERVICE_MAX),
        photo_id: photoId,
        summary: text(CLASS_EXTRA_LIMITS.summary.max),
        whats_included: text(CLASS_EXTRA_LIMITS.whats_included.max),
        what_to_bring: text(CLASS_EXTRA_LIMITS.what_to_bring.max),
      }),
    )
    .max(MAX_IMPORT_CLASS_EXTRAS),
});

export type ImportContent = z.infer<typeof importContentSchema>;

/**
 * The content for `website_import`, with each photo address swapped for the id it was
 * registered under. A photo that didn't copy leaves its piece or class without one.
 */
export function buildImportContent(
  plan: ImportPlan,
  photoIds: Readonly<Record<string, string>>,
): ImportContent {
  const idFor = (url: string | null) =>
    url && Object.prototype.hasOwnProperty.call(photoIds, url) ? photoIds[url] : null;
  const { about_photo_url, ...words } = plan.site;
  return {
    site: { ...words, about_photo_id: idFor(about_photo_url) },
    pieces: plan.pieces.map(({ photo_url, ...piece }) => ({
      ...piece,
      photo_id: idFor(photo_url),
    })),
    class_extras: plan.class_extras.map(({ photo_url, ...extra }) => ({
      ...extra,
      photo_id: idFor(photo_url),
    })),
  };
}
