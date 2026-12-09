import { createHash } from "node:crypto";
import type { BrandKitConfig } from "../brand/kit";
import type { StitchTheme } from "./client";

/**
 * A brand kit as a Stitch style (docs/stitch-emails.md): the main color,
 * the next two as secondary and tertiary, headings and body text in the
 * nearest of Stitch's typefaces, and the rest (the real typeface names, the
 * look, the voice, every named color) as the style's notes. Pure apart from
 * the fingerprint, which tells the worker when the kit changed.
 */

/** Stitch's typefaces, as its API names them (deprecated ones left out). */
export const STITCH_FONTS = [
  "BE_VIETNAM_PRO",
  "EPILOGUE",
  "INTER",
  "LEXEND",
  "MANROPE",
  "NEWSREADER",
  "NOTO_SERIF",
  "PLUS_JAKARTA_SANS",
  "PUBLIC_SANS",
  "SPACE_GROTESK",
  "SPLINE_SANS",
  "WORK_SANS",
  "DOMINE",
  "LIBRE_CASLON_TEXT",
  "EB_GARAMOND",
  "LITERATA",
  "SOURCE_SERIF_4",
  "MONTSERRAT",
  "METROPHOBIC",
  "SOURCE_SANS_3",
  "NUNITO_SANS",
  "ARIMO",
  "HANKEN_GROTESK",
  "RUBIK",
  "GEIST",
  "DM_SANS",
  "IBM_PLEX_SANS",
  "SORA",
  "ANYBODY",
  "ANTON",
  "ARCHIVO_NARROW",
  "ATKINSON_HYPERLEGIBLE_NEXT",
  "BARLOW_CONDENSED",
  "BEBAS_NEUE",
  "BODONI_MODA",
  "BRICOLAGE_GROTESQUE",
  "CHIVO",
  "CLIMATE_CRISIS",
  "COMFORTAA",
  "COURIER_PRIME",
  "FIRA_SANS",
  "GOOGLE_SANS",
  "GOOGLE_SANS_CODE",
  "GOOGLE_SANS_FLEX",
  "GOOGLE_SANS_MONO",
  "GOOGLE_SANS_TEXT",
  "IBM_PLEX_SERIF",
  "JETBRAINS_MONO",
  "KARLA",
  "LIBRE_FRANKLIN",
  "MERRIWEATHER",
  "NOTO_SANS",
  "OPEN_SANS",
  "OSWALD",
  "OUTFIT",
  "PLAYFAIR_DISPLAY",
  "POIRET_ONE",
  "QUESTRIAL",
  "QUICKSAND",
  "RALEWAY",
  "ROBOTO_FLEX",
  "SPACE_MONO",
  "SYNE",
  "VOLLKORN",
] as const;

/** What stands in when a kit's typeface isn't one of Stitch's. */
const STAND_IN = { serif: "NEWSREADER", sans: "DM_SANS" } as const;

/**
 * The Stitch typeface for one of the kit's: the same one where Stitch has it
 * ("Roboto" finds Roboto Flex), else a plain serif or sans to stand in.
 */
export function stitchFont(name: string | null | undefined, kind: "serif" | "sans"): string {
  const key = (name ?? "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "_")
    .replace(/^_|_$/g, "");
  if (key) {
    const exact = STITCH_FONTS.find((f) => f === key);
    if (exact) return exact;
    const family = STITCH_FONTS.find((f) => f.startsWith(`${key}_`));
    if (family && !/_(MONO|CODE)$/.test(family)) return family;
  }
  return STAND_IN[kind];
}

export type KitStyle = { name: string; theme: StitchTheme; fingerprint: string };

export function kitStyle(kit: BrandKitConfig): KitStyle {
  const [main, second, third] = kit.colors;
  const heading = kit.fonts.heading;
  const body = kit.fonts.body;
  const notes = [
    `# ${kit.name}${kit.tagline ? ` — ${kit.tagline}` : ""}`,
    "",
    "Marketing emails for this brand: one centered column 600px wide.",
    kit.about && `\n## What it is\n${kit.about}`,
    kit.look && `\n## How it looks\n${kit.look}`,
    kit.voice && `\n## How it sounds\n${kit.voice.slice(0, 800)}`,
    `\n## Colors (the first is the main one)\n${kit.colors
      .map((c) => `- ${c.name}: ${c.hex}`)
      .join("\n")}`,
    (heading || body) &&
      `\n## Type\n${[
        heading && `- Headings: ${heading.name} (${heading.fallback})`,
        body && `- Body text: ${body.name} (${body.fallback})`,
      ]
        .filter(Boolean)
        .join("\n")}`,
    kit.words_to_avoid.length > 0 && `\n## Never use these words\n${kit.words_to_avoid.join(", ")}`,
  ]
    .filter(Boolean)
    .join("\n")
    .slice(0, 4000);
  const theme: StitchTheme = {
    colorMode: "LIGHT",
    headlineFont: stitchFont(heading?.name, heading?.fallback ?? "serif"),
    bodyFont: stitchFont(body?.name, body?.fallback ?? "sans"),
    roundness: "ROUND_EIGHT",
    customColor: main.hex,
    // Keeps the brand's own colors rather than a palette worked out from them.
    colorVariant: "FIDELITY",
    overridePrimaryColor: main.hex,
    ...(second ? { overrideSecondaryColor: second.hex } : {}),
    ...(third ? { overrideTertiaryColor: third.hex } : {}),
    designMd: notes,
  };
  const name = `${kit.name} (from your brand kit)`.slice(0, 80);
  const fingerprint = createHash("sha256")
    .update(JSON.stringify({ name, theme }))
    .digest("hex")
    .slice(0, 32);
  return { name, theme, fingerprint };
}

const ENUM = /^[A-Z0-9_]{1,40}$/;
const HEX6 = /^#[0-9a-fA-F]{6}$/;
const ROUNDNESS = ["ROUND_FOUR", "ROUND_EIGHT", "ROUND_TWELVE", "ROUND_FULL"] as const;

/**
 * A style read from the business's Stitch account, made into one we can make
 * again in our own project: only the theme's known fields, each checked.
 * Null when it has no color to draw with.
 */
export function copiedStyle(asset: string, raw: unknown): KitStyle | null {
  if (!raw || typeof raw !== "object") return null;
  const system = ((raw as Record<string, unknown>).designSystem ?? {}) as Record<string, unknown>;
  const t = (system.theme ?? {}) as Record<string, unknown>;
  const hex = (v: unknown) => (typeof v === "string" && HEX6.test(v) ? v.toLowerCase() : undefined);
  const word = (v: unknown) =>
    typeof v === "string" && ENUM.test(v) && v !== "FONT_UNSPECIFIED" ? v : undefined;
  const customColor = hex(t.customColor) ?? hex(t.overridePrimaryColor);
  if (!customColor) return null;
  const theme: StitchTheme = {
    colorMode: t.colorMode === "DARK" ? "DARK" : "LIGHT",
    headlineFont: word(t.headlineFont) ?? "INTER",
    bodyFont: word(t.bodyFont) ?? word(t.headlineFont) ?? "INTER",
    roundness: (ROUNDNESS as readonly string[]).includes(String(t.roundness))
      ? (t.roundness as StitchTheme["roundness"])
      : "ROUND_EIGHT",
    customColor,
  };
  const variant = word(t.colorVariant);
  if (variant) theme.colorVariant = variant;
  for (const key of [
    "overridePrimaryColor",
    "overrideSecondaryColor",
    "overrideTertiaryColor",
    "overrideNeutralColor",
  ] as const) {
    const c = hex(t[key]);
    if (c) theme[key] = c;
  }
  if (typeof t.designMd === "string" && t.designMd.trim()) {
    theme.designMd = t.designMd.slice(0, 20_000);
  }
  const shown =
    typeof system.displayName === "string" && system.displayName.trim()
      ? system.displayName.trim().slice(0, 60)
      : "Your Stitch style";
  const name = `${shown} (copied for emails)`;
  const fingerprint = createHash("sha256")
    .update(JSON.stringify({ asset, name, theme }))
    .digest("hex")
    .slice(0, 32);
  return { name, theme, fingerprint: `picked-${fingerprint}`.slice(0, 40) };
}
