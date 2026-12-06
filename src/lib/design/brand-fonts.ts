/**
 * A brand's own typefaces: font files the business uploaded (they hold the licence) into the
 * public `brand-fonts` bucket, one for headings and one for body text. They are only ever loaded
 * from that bucket's addresses, and every place that uses one names a safe typeface after it, so
 * an email program that won't load web fonts (Gmail, Outlook on Windows) shows the safe one.
 */

export type FontFallback = "serif" | "sans";

/** One uploaded typeface, as a design or an email carries it. */
export interface BrandFace {
  /** The name the business gave it ("Larken"); letters, digits and spaces only. */
  family: string;
  url: string;
  fallback: FontFallback;
}

export type BrandFaces = { heading: BrandFace | null; body: BrandFace | null };

export const FONT_FAMILY = /^[A-Za-z0-9][A-Za-z0-9 ]{0,59}$/;

/** Where a kit keeps a font: `<workspace id>/font-<random>.<kind>` in the `brand-fonts` bucket. */
export const FONT_PATH = /^[0-9a-f-]{36}\/font-[a-z0-9]{8,40}\.(woff2|woff|ttf|otf)$/;

const FONT_URL =
  /^https:\/\/[a-z0-9.-]+(?::\d+)?\/storage\/v1\/object\/public\/brand-fonts\/[0-9a-f-]{36}\/font-[a-z0-9]{8,40}\.(woff2|woff|ttf|otf)$/;

/** A safe typeface every email program and computer has, for each kind of brand font. */
export const FALLBACK_STACK: Record<FontFallback, string> = {
  serif: "Georgia, 'Times New Roman', serif",
  sans: "Arial, Helvetica, sans-serif",
};

/** The public address of a font kept in the bucket, or "" when the storage address isn't known. */
export function brandFontUrl(
  path: string,
  base = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "",
): string {
  const root = base.replace(/\/+$/, "");
  if (!root || !FONT_PATH.test(path)) return "";
  return `${root}/storage/v1/object/public/brand-fonts/${path}`;
}

/** What kind of font file an address is, by its ending (the upload checked the bytes). */
export function fontFormat(url: string): "woff2" | "woff" | "truetype" | "opentype" {
  const ext = url.slice(url.lastIndexOf(".") + 1);
  return ext === "woff2"
    ? "woff2"
    : ext === "woff"
      ? "woff"
      : ext === "otf"
        ? "opentype"
        : "truetype";
}

/** A face read from stored data, kept only when its name and address are ones we would make. */
export function safeFace(raw: unknown): BrandFace | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const family = typeof r.family === "string" ? r.family.trim() : "";
  const url = typeof r.url === "string" ? r.url : "";
  if (!FONT_FAMILY.test(family) || !FONT_URL.test(url)) return null;
  return { family, url, fallback: r.fallback === "serif" ? "serif" : "sans" };
}

export function safeFaces(raw: unknown): BrandFaces | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const r = raw as Record<string, unknown>;
  const faces = { heading: safeFace(r.heading), body: safeFace(r.body) };
  return faces.heading || faces.body ? faces : undefined;
}

/** A font stack with the brand's face first and the safe one after it. */
export function withFace(face: BrandFace | null | undefined, stack: string): string {
  return face ? `'${face.family}', ${stack}` : stack;
}

/**
 * The `@font-face` rules for a page or an email. `mso-font-alt` tells Outlook on Windows which
 * safe typeface to use in its place, so it never falls back to Times New Roman.
 */
export function fontFaceCss(faces: BrandFaces | undefined): string {
  if (!faces) return "";
  const seen = new Set<string>();
  return [faces.heading, faces.body]
    .filter((f): f is BrandFace => Boolean(f))
    .filter((f) => !seen.has(f.family) && seen.add(f.family))
    .map(
      (f) =>
        `@font-face{font-family:'${f.family}';src:url('${f.url}') format('${fontFormat(f.url)}');font-weight:100 900;font-style:normal;font-display:swap;mso-font-alt:'${f.fallback === "serif" ? "Georgia" : "Arial"}';}`,
    )
    .join("");
}

/** Reads the first bytes of an uploaded file: which font file it really is, or null. */
export function sniffFont(bytes: Uint8Array): "woff2" | "woff" | "ttf" | "otf" | null {
  if (bytes.length < 4) return null;
  const tag = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
  if (tag === "wOF2") return "woff2";
  if (tag === "wOFF") return "woff";
  if (tag === "OTTO") return "otf";
  if (tag === "true" || (bytes[0] === 0 && bytes[1] === 1 && bytes[2] === 0 && bytes[3] === 0)) {
    return "ttf";
  }
  return null;
}

export const FONT_MIME: Record<"woff2" | "woff" | "ttf" | "otf", string> = {
  woff2: "font/woff2",
  woff: "font/woff",
  ttf: "font/ttf",
  otf: "font/otf",
};
