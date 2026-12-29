import { luminance, saturation } from "@/lib/brand/kit";

/**
 * A brand kit's colors as the studio wants them, five in order: the ground
 * (the darkest), three colors (the liveliest first) and the words (the
 * lightest). A kit with fewer uses the ones it has again. Null for a kit with
 * one color or none, which is no set to draw with.
 */
export function studioColors(hexes: readonly string[]): string[] | null {
  const all = [...new Set(hexes.filter((hex) => /^#[0-9a-f]{6}$/i.test(hex)))];
  if (all.length < 2) return null;
  const byLight = [...all].sort((a, b) => luminance(a) - luminance(b));
  const ground = byLight[0];
  const words = byLight[byLight.length - 1];
  const rest = byLight.slice(1, -1).sort((a, b) => saturation(b) - saturation(a));
  const three = rest.length ? rest : [words];
  return [ground, three[0], three[1 % three.length], three[2 % three.length], words];
}
