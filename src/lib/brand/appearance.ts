import { z } from "zod";
import { PHONE_BAR_MAX } from "../nav/phone-bar";
import { emailRoles } from "./email";
import { contrast, luminance, saturation, type BrandKitConfig } from "./kit";

/**
 * How a workspace looks to its own team: a light page, a dark one, or
 * whatever each person's device is set to, and whether the menu and buttons
 * wear the brand's colours. A setting like any other (`configs`, module
 * "brand").
 */
export const APPEARANCE_KEY = "appearance";

export const appearanceSchema = z.object({
  version: z.literal(1),
  mode: z.enum(["light", "dark", "device"]).default("light"),
  brand_colors: z.boolean().default(false),
  /**
   * The tools on the phone's bottom bar, in the rail's order; everything else
   * is under "More". Empty: Home and the first three tools, as before.
   */
  /**
   * How the logo shows at the top of the menu rail: on its own, in a white
   * circle, in a white rounded square, or the workspace's letters instead.
   */
  rail_logo: z.enum(["plain", "circle", "square", "letters"]).default("plain"),
  /**
   * The browser tab's icon: a picture in the workspace's photos (its storage
   * path), or null for the brand kit's logo.
   */
  favicon: z.string().min(1).max(200).nullable().default(null),
  phone_bar: z.array(z.string().min(1).max(40)).max(PHONE_BAR_MAX).default([]),
});
export type Appearance = z.infer<typeof appearanceSchema>;
export const DEFAULT_APPEARANCE: Appearance = {
  version: 1,
  mode: "light",
  brand_colors: false,
  rail_logo: "plain",
  favicon: null,
  phone_bar: [],
};

export function parseAppearance(body: unknown): Appearance {
  const parsed = appearanceSchema.safeParse(body);
  return parsed.success ? parsed.data : DEFAULT_APPEARANCE;
}

const channels = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
/** A colour moved part of the way toward another. */
export function mix(from: string, to: string, amount: number): string {
  const a = channels(from);
  const b = channels(to);
  return `#${a
    .map((value, i) =>
      Math.round(value + (b[i] - value) * amount)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
}

/** A colour's hue in degrees (0 red, 120 green, 240 blue). Greys answer 0. */
export function hue(hex: string): number {
  const [r, g, b] = channels(hex).map((value) => value / 255);
  const max = Math.max(r, g, b);
  const span = max - Math.min(r, g, b);
  if (span === 0) return 0;
  const raw =
    max === r ? ((g - b) / span) % 6 : max === g ? (b - r) / span + 2 : (r - g) / span + 4;
  return (raw * 60 + 360) % 360;
}

/**
 * Whether a colour would be read as the house's warning colour (brick): a
 * red or red-orange with some strength to it. On screen red means "this went
 * wrong" or "this deletes", so it is never the filled button, the one thing
 * to do next, however much red a brand uses elsewhere.
 */
export function readsAsWarning(hex: string): boolean {
  const h = hue(hex);
  return (h <= 27 || h >= 345) && saturation(hex) >= 0.35;
}

/**
 * The brand's colours as the handful of variables the interface is drawn
 * from: the menu, and the one filled button. Everything else (page, cards,
 * text, warnings) stays the house style so screens remain readable whatever
 * colours a brand has. Returns nothing when the kit has no colours to use.
 */
export function brandThemeVars(kit: BrandKitConfig | null): Record<string, string> {
  if (!kit) return {};
  const roles = emailRoles(kit);
  const vars: Record<string, string> = {};

  // The menu wants a dark ground with light words on it.
  const menu = luminance(roles.dark) <= 0.12 ? roles.dark : mix(roles.dark, "#000000", 0.6);
  if (contrast(menu, "#ffffff") >= 7) {
    vars["--tuft-teal"] = menu;
    vars["--tuft-teal-2"] = mix(menu, "#ffffff", 0.08);
    vars["--tuft-teal-3"] = mix(menu, "#ffffff", 0.16);
    vars["--tuft-teal-ink"] = mix(menu, "#000000", 0.2);
  }

  // The filled button: the brand's liveliest colour, with words that read on
  // it. Never a red: where the liveliest colour is one, the next that isn't
  // is used, and if there is none the button stays the house indigo.
  const usable = (hex: string) =>
    hex !== roles.dark &&
    hex !== roles.light &&
    contrast(hex, "#ffffff") >= 1.6 &&
    !readsAsWarning(hex);
  const button = [
    roles.accent,
    roles.primary,
    ...kit.colors.map((color) => color.hex).sort((a, b) => saturation(b) - saturation(a)),
  ].find(usable);
  if (button) {
    const on = contrast(button, "#1b2340") >= contrast(button, "#ffffff") ? "#1b2340" : "#ffffff";
    vars["--tuft-action"] = button;
    vars["--tuft-action-hover"] = mix(button, "#000000", 0.12);
    vars["--tuft-on-action"] = on;
  }
  return vars;
}

/**
 * The same for a dark page. The brand's button keeps its own words colour,
 * so it reads the same on either page.
 */
export function brandThemeVarsDark(kit: BrandKitConfig | null): Record<string, string> {
  return brandThemeVars(kit);
}
