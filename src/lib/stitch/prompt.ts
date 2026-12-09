import type { BrandKitConfig } from "../brand/kit";

/**
 * What Stitch is asked for: the person's own words, with the brand kit's
 * colors, type and voice, and the shape an email needs (one centered column
 * 600 pixels wide, sections stacked top to bottom, nothing that moves or
 * floats), so what Stitch draws comes across into an email cleanly. When a
 * Stitch style is used, its colors and typefaces aren't repeated in words,
 * as Stitch asks.
 */
export function stitchEmailPrompt(
  ask: string,
  kit: BrandKitConfig | null,
  /** Drawn with a Stitch style: its colors and type aren't said again. */
  { styled = false }: { styled?: boolean } = {},
): string {
  const lines: string[] = [
    "Design a marketing EMAIL (not a website) as one centered column exactly 600px wide on a plain page background.",
    "Stack full-width sections top to bottom: a header with the logo or name, a hero, content sections, a clear call-to-action button, and a simple footer with an unsubscribe link.",
    "Rows of two or three cards side by side are fine. No navigation menus that open, no sticky or fixed elements, no animations, no forms, no video.",
    "Use real photos where photos belong. Keep text as real text, not inside images.",
    "",
    `What the email is for: ${ask.trim()}`,
  ];
  if (kit) {
    lines.push("", `The brand: ${kit.name}${kit.tagline ? ` (${kit.tagline})` : ""}.`);
    if (kit.about) lines.push(`What it is: ${kit.about}`);
    if (kit.look) lines.push(`How it looks: ${kit.look}`);
    if (kit.voice) lines.push(`How it sounds: ${kit.voice.slice(0, 600)}`);
    if (styled) {
      lines.push("Use the project's design system for every color and typeface.");
    } else if (kit.colors.length) {
      lines.push(
        `Brand colors (use these, the first is the main one): ${kit.colors
          .map((c) => `${c.name} ${c.hex}`)
          .join(", ")}.`,
      );
    }
    const type = [
      kit.fonts.heading &&
        `headings in ${kit.fonts.heading.name} (a ${kit.fonts.heading.fallback === "serif" ? "serif" : "sans-serif"})`,
      kit.fonts.body &&
        `body text in ${kit.fonts.body.name} (a ${kit.fonts.body.fallback === "serif" ? "serif" : "sans-serif"})`,
    ].filter(Boolean);
    if (type.length && !styled) {
      lines.push(
        `Type: ${type.join("; ")}. Where those aren't on Google Fonts, use the closest Google Font.`,
      );
    }
    if (kit.words_to_avoid.length)
      lines.push(`Never use these words: ${kit.words_to_avoid.join(", ")}.`);
    if (kit.site) lines.push(`Website: ${kit.site}`);
  }
  return lines.join("\n").slice(0, 5000);
}
