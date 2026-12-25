/**
 * Pure. How long each of the website's fields may be, and the size labels.
 *
 * `max` is the database's own cap (the migration refuses anything longer);
 * `hint` is the length we suggest beside the box. Lengths are hints in the
 * editor, never errors: the page says "a little long" past the hint and only
 * the cap stops a save.
 */

export type FieldLimit = { max: number; hint: number };

export const SITE_TEXT_LIMITS = {
  display_name: { max: 120, hint: 60 },
  tagline: { max: 300, hint: 120 },
  intro: { max: 2000, hint: 600 },
  bio: { max: 20000, hint: 4000 },
  instagram_url: { max: 300, hint: 300 },
  contact_email: { max: 254, hint: 254 },
  cancellation_policy: { max: 5000, hint: 1500 },
  seo_title: { max: 200, hint: 60 },
  seo_description: { max: 500, hint: 160 },
} as const satisfies Record<string, FieldLimit>;

export const PIECE_LIMITS = {
  title: { max: 200, hint: 80 },
  alt: { max: 500, hint: 150 },
  materials: { max: 500, hint: 120 },
} as const satisfies Record<string, FieldLimit>;

export const CLASS_EXTRA_LIMITS = {
  summary: { max: 5000, hint: 300 },
  whats_included: { max: 5000, hint: 600 },
  what_to_bring: { max: 5000, hint: 600 },
} as const satisfies Record<string, FieldLimit>;

export type SiteTextField = keyof typeof SITE_TEXT_LIMITS;
export type PieceTextField = keyof typeof PIECE_LIMITS;
export type ClassExtraField = keyof typeof CLASS_EXTRA_LIMITS;

export const SITE_TEXT_FIELDS = Object.keys(SITE_TEXT_LIMITS) as SiteTextField[];
export const PIECE_TEXT_FIELDS = Object.keys(PIECE_LIMITS) as PieceTextField[];
export const CLASS_EXTRA_FIELDS = Object.keys(CLASS_EXTRA_LIMITS) as ClassExtraField[];

/** What a piece's size measures, in the site's order. */
export const SIZE_LABELS = ["tall", "across", "wide"] as const;
export type SizeLabel = (typeof SIZE_LABELS)[number];

/** The plain words beside each choice. */
export const SIZE_LABEL_WORDS: Record<SizeLabel, string> = {
  tall: "tall",
  across: "across",
  wide: "wide",
};

export const isSizeLabel = (value: unknown): value is SizeLabel =>
  typeof value === "string" && (SIZE_LABELS as readonly string[]).includes(value);

/** Years a piece may carry. */
export const YEAR_MIN = 1000;
export const YEAR_MAX = 9999;
/** A piece's size is above 0 and below this (inches or whatever the maker measures in). */
export const SIZE_MAX = 100000;

/**
 * A web address the site takes (a Button's https link, the Instagram link):
 * the twin of the database's `private.website_https_ok` (used by
 * `website_link_ok` and `website_url`), written so the suite never keeps what
 * the site's own check (`isValidLink`: WHATWG `new URL()`, protocol `https:`,
 * a host) refuses. Held equal by the link cases in
 * tests/fixtures/website-section-cases.json, which both sides run.
 *
 *  - `https://` in small letters (not `HTTPS://` or `Https://`);
 *  - a host of labels of letters, digits and dashes split by dots, none
 *    empty and none starting `xn--` (punycode can't be checked in the
 *    database, and the parser refuses bad punycode). When the last label is
 *    all digits (or `0x` and hex, which the parser also reads as a number)
 *    the host must be a dotted IPv4 address: four parts, each 0–255, no
 *    leading zeros. No IPv6 (`[…]`) and no name or password;
 *  - a port, if any, 1–65535 (no leading zero);
 *  - then `/`, `?` or `#` and anything but blank characters: no whitespace of
 *    any kind (`\s` knows the Unicode spaces, as the SQL's spelled-out list).
 *
 * No `i` flag: the scheme is matched in small letters only, the host's
 * letters in either case.
 */
export const SITE_LINK = new RegExp(
  "^https://(?:" +
    // IPv4
    "(?:25[0-5]|2[0-4][0-9]|1[0-9]{2}|[1-9]?[0-9])(?:\\.(?:25[0-5]|2[0-4][0-9]|1[0-9]{2}|[1-9]?[0-9])){3}" +
    // or names: the last one not a number
    "|(?:(?![xX][nN]--)[a-zA-Z0-9-]+\\.)*" +
    "(?![0-9]+(?:[:/?#]|$))(?!0[xX][0-9a-fA-F]*(?:[:/?#]|$))(?![xX][nN]--)[a-zA-Z0-9-]+" +
    ")" +
    "(?::(?:6553[0-5]|655[0-2][0-9]|65[0-4][0-9]{2}|6[0-4][0-9]{3}|[1-5][0-9]{4}|[1-9][0-9]{0,3}))?" +
    "(?:[/?#]\\S*)?$",
);

/**
 * An https link the site takes: `SITE_LINK`, and (as the site itself asks)
 * one WHATWG `new URL()` reads, with protocol `https:` and a host. The rule
 * alone already implies the second part; asking both keeps it so if either
 * ever changes.
 */
export function httpsLinkOk(link: string): boolean {
  if (typeof link !== "string" || !SITE_LINK.test(link)) return false;
  try {
    const url = new URL(link);
    return url.protocol === "https:" && url.hostname !== "";
  } catch {
    return false;
  }
}

/** Over the hint (worth a gentle word) or over the cap (won't save). */
export function lengthNote(value: string, limit: FieldLimit): "ok" | "long" | "too_long" {
  if (value.length > limit.max) return "too_long";
  if (value.length > limit.hint) return "long";
  return "ok";
}
