/**
 * The fixed reel (docs/reels-plan.md, step 1): a project's photos and clips in
 * the order they were taken, finished photos last, cut to the length asked
 * for, with the project's name over the first shot and the brand at the end.
 * Pure: the worker hands this to the render service with signed links in
 * place of the asset ids. Every word on screen is the project's or the
 * brand's own; nothing is written for them.
 */
import { byTakenAt } from "../month";

export const REEL_LENGTHS = [15, 30] as const;
export type ReelLength = (typeof REEL_LENGTHS)[number];

/** How long each kind of shot stays on screen, before stretching to fit. */
export const PHOTO_SECONDS = 2.5;
export const CLIP_SECONDS = 4;
/** The most a shot may be stretched to, so a short project doesn't crawl. */
const PHOTO_MAX = 4;
const CLIP_MAX = 6;
/** A reel holds at most this many shots. */
export const MAX_SHOTS = 12;

/** The library pieces a reel may use: the render service holds the same list. */
export const REEL_PIECES = ["overlays/title-lockup", "overlays/location-tag"] as const;
export type ReelPiece = (typeof REEL_PIECES)[number];

export type ReelMedia = {
  id: string;
  mimeType: string;
  createdAt: string;
  takenAt?: string | null;
  role?: "process" | "finished" | "artwork" | null;
  hidden: boolean;
  /** 'reel:<render>' for a reel made earlier, which is never material. */
  sourceRef?: string | null;
};

export type ReelShot = { assetId: string; kind: "photo" | "clip"; seconds: number };

/**
 * An overlay, timed from the start of the reel or back from its end: the
 * service knows the real length only once the clips are cut.
 */
export type ReelOverlay = {
  piece: ReelPiece;
  from: "start" | "end";
  /** Seconds after the start, or before the end. */
  at: number;
  seconds: number;
  props: Record<string, string | number>;
};

export type ReelPlan = {
  length: ReelLength;
  shots: ReelShot[];
  overlays: ReelOverlay[];
  /** The draft post's caption. */
  caption: string;
};

const round1 = (n: number) => Math.round(n * 10) / 10;

/** Photos and clips a reel can use, in the order they go in. */
export function reelMaterial<T extends ReelMedia>(media: T[]): T[] {
  const usable = media.filter(
    (m) =>
      !m.hidden &&
      m.role !== "artwork" &&
      !(m.sourceRef ?? "").startsWith("reel:") &&
      (m.mimeType.startsWith("image/") || m.mimeType.startsWith("video/")),
  );
  const sorted = [...usable].sort(byTakenAt);
  // The finished piece is the payoff: it goes last, in its own order.
  return [
    ...sorted.filter((m) => m.role !== "finished"),
    ...sorted.filter((m) => m.role === "finished"),
  ];
}

const baseSeconds = (m: ReelMedia) =>
  m.mimeType.startsWith("video/") ? CLIP_SECONDS : PHOTO_SECONDS;

/**
 * Picks `k` of `n` evenly, always keeping the first and the last (the start
 * of the work and the finished piece).
 */
function evenly<T>(items: T[], k: number): T[] {
  if (k >= items.length) return items;
  if (k <= 1) return items.slice(-1);
  const picked: T[] = [];
  for (let i = 0; i < k; i++) picked.push(items[Math.round((i * (items.length - 1)) / (k - 1))]);
  return picked;
}

/** The shots: as many as fit, then stretched toward the length asked for. */
export function planShots(media: ReelMedia[], length: ReelLength): ReelShot[] {
  const material = reelMaterial(media);
  if (material.length < 2) return [];
  let chosen = material;
  for (let k = Math.min(material.length, MAX_SHOTS); k >= 2; k--) {
    chosen = evenly(material, k);
    if (chosen.reduce((sum, m) => sum + baseSeconds(m), 0) <= length) break;
  }
  const total = chosen.reduce((sum, m) => sum + baseSeconds(m), 0);
  const stretch = total > 0 ? length / total : 1;
  return chosen.map((m) => {
    const clip = m.mimeType.startsWith("video/");
    const seconds = Math.min(baseSeconds(m) * stretch, clip ? CLIP_MAX : PHOTO_MAX);
    return { assetId: m.id, kind: clip ? "clip" : "photo", seconds: round1(seconds) };
  });
}

/** A short line from the project's note, or nothing: its first line, whole words. */
export function shortNote(note: string, max = 48): string {
  const line = (note.split(/\r?\n/).find((l) => l.trim()) ?? "").trim();
  if (line.length <= max) return line;
  const cut = line.slice(0, max + 1);
  const space = cut.lastIndexOf(" ");
  return space > max / 2 ? cut.slice(0, space) : "";
}

/** The brand's site as people read it: "example.com", no scheme or slash. */
export function siteWords(site: string | null | undefined): string {
  return (site ?? "")
    .trim()
    .replace(/^https?:\/\//i, "")
    .replace(/^www\./i, "")
    .replace(/\/+$/, "");
}

const clean = (text: string, max: number) => text.replace(/\s+/g, " ").trim().slice(0, max);

export function planReel(input: {
  project: { name: string; note?: string | null };
  brand: { name: string; site?: string | null };
  media: ReelMedia[];
  length: ReelLength;
}): ReelPlan {
  const name = clean(input.project.name, 60) || "Our latest piece";
  const brand = clean(input.brand.name, 40);
  const site = clean(siteWords(input.brand.site), 40);
  const shots = planShots(input.media, input.length);
  const overlays: ReelOverlay[] = [
    {
      piece: "overlays/title-lockup",
      from: "start",
      at: 0.2,
      seconds: Math.min(3.6, input.length / 4),
      props: { kicker: brand, title: name, subtitle: shortNote(input.project.note ?? ""), y: 520 },
    },
  ];
  if (brand) {
    overlays.push({
      piece: "overlays/location-tag",
      from: "end",
      at: 3,
      seconds: 2.9,
      // Inside the app safe zone: left edge 64, well above the caption area.
      props: { place: brand, caption: site || name, x: 64, y: 300 },
    });
  }
  return { length: input.length, shots, overlays, caption: name };
}
