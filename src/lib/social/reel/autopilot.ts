import { z } from "zod";
import { TIKTOK_PRIVACY } from "../tiktok-options";
import type { ReviewState } from "./checks";
import { FOLLOW, promise, soundKey, type Leanings } from "./learn";
import { SAME_VIDEO_DAYS, type RepeatFinding } from "./repeat";
import type { Finding } from "./reviewer";
import type { VideoRecipe, VideoSource } from "./sources";

/**
 * The autopilot's choices (docs/social-autopilot.md, step 4), as plain code:
 * its setting, what to film next, and what to do about a check that found
 * something. No model decides any of it, and nothing here posts.
 */

export const AUTOPILOT_KEY = "autopilot";
/** Videos or rewrites in all, the first one included. Held by the database too. */
export const MAX_TRIES = 3;

const sound = z.string().regex(/^[a-z0-9-]{1,40}\/[a-z0-9-]{1,40}$/);

const brandAutopilotSchema = z.object({
  brand_id: z.string().uuid(),
  on: z.boolean().default(false),
  /** The weekdays a video is for; 0 is Sunday. One a day, so this is the weekly limit. */
  days: z
    .array(z.number().int().min(0).max(6))
    .max(7)
    .default([1, 3, 5])
    .transform((days) => [...new Set(days)].sort((a, b) => a - b)),
  /** On the workspace's clock. */
  time: z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
    .default("18:00"),
  sources: z
    .array(z.string().regex(/^[a-z0-9-]{1,40}$/))
    .max(20)
    .default([]),
  length: z.union([z.literal(15), z.literal(30)]).default(15),
  /** Lean toward what did well (learn.ts). */
  learn: z.boolean().default(true),
  /** Sounds an owner pinned, and ones never to use, as "app/sound". */
  often: z.array(sound).max(200).default([]),
  never: z.array(sound).max(200).default([]),
  /**
   * "ask": a video that passed its checks waits in Review for a person.
   * "automatic": it is scheduled by itself, at least 12 hours ahead, and can
   * be stopped until it goes (the owner's yes to rule 6's second exception;
   * the database holds every condition: 20270420000100).
   */
  mode: z.enum(["ask", "automatic"]).default("ask"),
  /** Who can see its TikTok posts when it schedules them itself. */
  tiktok_privacy: z.enum(TIKTOK_PRIVACY).default("SELF_ONLY"),
  /** TikTok's "Your brand" mark: the video promotes the business's own brand. */
  tiktok_brand: z.boolean().default(false),
});
export type BrandAutopilot = z.infer<typeof brandAutopilotSchema>;

/** Config `social` / `autopilot`. An owner's alone; the assistant never sees it. */
export const autopilotSchema = z.object({
  version: z.literal(1),
  brands: z
    .array(brandAutopilotSchema)
    .max(50)
    .default([])
    .refine((all) => new Set(all.map((b) => b.brand_id)).size === all.length, "One per brand."),
});
export type AutopilotSettings = z.infer<typeof autopilotSchema>;

export function parseAutopilot(body: unknown): AutopilotSettings {
  const parsed = autopilotSchema.safeParse(body);
  return parsed.success ? parsed.data : { version: 1, brands: [] };
}

/** One brand's setting, or the suggested start (three a week, off). */
export const autopilotFor = (settings: AutopilotSettings, brandId: string): BrandAutopilot =>
  settings.brands.find((b) => b.brand_id === brandId) ??
  brandAutopilotSchema.parse({ brand_id: brandId });

/** A video already made (or being made) for the brand. */
export type Made = { source: string; preset: string; scene: string; at: string };

const pickOne = <T>(from: T[], random: () => number): T =>
  from[Math.min(from.length - 1, Math.floor(random() * from.length))];

/** What steers the pick beyond taking turns. */
export type Steer = { learned?: Leanings | null; often?: string[]; never?: string[] };
/** How often a pinned sound is used while one is free. */
const PINNED = 0.5;

/**
 * What to film next. Left alone: the app whose turn it is (longest without
 * one), then a sound and scene it hasn't had lately, preferring the sound
 * longest unheard; when everything is recent, the pair made longest ago.
 * With results to go by, 7 in 10 take the most promising instead, never from
 * the same app three times running. Pinned sounds come up about every other
 * time, banned ones never. Null with nothing to choose from.
 */
export function pickRecipe(
  sources: VideoSource[],
  made: Made[],
  length: number,
  now: Date,
  random: () => number = Math.random,
  steer: Steer = {},
): (VideoRecipe & { source: string; length: 15 | 30 }) | null {
  const never = new Set(steer.never);
  const open = sources
    .map((s) => ({ ...s, presets: s.presets.filter((p) => !never.has(soundKey(s.id, p.id))) }))
    .filter((s) => s.presets.length > 0);
  if (open.length === 0) return null;
  const last = (match: (m: Made) => boolean) =>
    Math.max(0, ...made.filter(match).map((m) => Date.parse(m.at)));
  const oldest = <T>(from: T[], when: (item: T) => number) => {
    const first = Math.min(...from.map(when));
    return from.filter((item) => when(item) === first);
  };

  // A little longer than the repeat check looks, since a video is for days ahead.
  const since = now.getTime() - (SAME_VIDEO_DAYS + 3) * 24 * 60 * 60 * 1000;
  const pairsOf = (source: VideoSource) =>
    source.presets.flatMap((p) =>
      source.scenes.map((s) => ({
        source,
        preset: p.id,
        scene: s.id,
        at: last((m) => m.source === source.id && m.preset === p.id && m.scene === s.id),
      })),
    );
  type Pair = ReturnType<typeof pairsOf>[number];
  const longestUnheard = (pairs: Pair[]) =>
    pickOne(
      oldest(pairs, (p) => last((m) => m.source === p.source.id && m.preset === p.preset)),
      random,
    );

  const steered = (): Pair | null => {
    const [one, two] = [...made].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
    const tired = open.length > 1 && one && one.source === two?.source ? one.source : null;
    const fresh = open
      .filter((s) => s.id !== tired)
      .flatMap(pairsOf)
      .filter((p) => p.at < since);
    const pinned = fresh.filter((p) => steer.often?.includes(soundKey(p.source.id, p.preset)));
    if (pinned.length > 0 && random() < PINNED) return longestUnheard(pinned);
    const { learned } = steer;
    if (!learned || fresh.length === 0 || random() >= FOLLOW) return null;
    const good = (p: Pair) => promise(learned, p.source.id, p.preset, p.scene);
    const best = Math.max(...fresh.map(good));
    return longestUnheard(fresh.filter((p) => good(p) === best));
  };

  const inTurn = (): Pair => {
    const source = pickOne(
      oldest(open, (s) => last((m) => m.source === s.id)),
      random,
    );
    const pairs = pairsOf(source);
    const fresh = pairs.filter((p) => p.at < since);
    return fresh.length > 0
      ? longestUnheard(fresh)
      : pickOne(
          oldest(pairs, (p) => p.at),
          random,
        );
  };

  const pick = steered() ?? inTurn();
  return {
    source: pick.source.id,
    preset: pick.preset,
    scene: pick.scene,
    seed: 1 + Math.min(2147483645, Math.floor(random() * 2147483646)),
    length: pick.source.lengths.find((l) => l === length) ?? pick.source.lengths[0],
  };
}

export type Move =
  | { do: "ready" }
  /** Film another. */
  | { do: "video"; reason: string }
  /** Same video, other words. */
  | { do: "words"; reason: string }
  /** Same video, same words: the look broke. */
  | { do: "look"; reason: string }
  | { do: "stop"; reason: string };

/** Whether other words would put a finding right. */
const aboutWords = (f: Finding) =>
  f.kind === "caption_mismatch" ||
  f.kind === "spelling" ||
  /^(the )?(words|caption)\b/i.test(f.where.trim());

/** What to do now that a video's three checks have been settled. */
export function nextMove(
  checks: {
    technical: boolean;
    review: Pick<ReviewState, "state" | "findings" | "problem">;
    repeat: RepeatFinding[];
  },
  tries: number,
): Move {
  const { review, repeat, technical } = checks;
  const reason = [
    ...(technical ? [] : ["Its picture and sound weren't checked."]),
    ...review.findings.map((f) => f.what),
    ...repeat.map((f) => f.text),
    ...(review.state === "passed" || review.state === "failed"
      ? []
      : [review.problem || "It couldn't be checked."]),
  ].join(" ");
  // Only a look that passed, with nothing else against it, is ready.
  if (reason === "") {
    return review.state === "passed"
      ? { do: "ready" }
      : { do: "stop", reason: "It couldn't be checked." };
  }
  if (tries >= MAX_TRIES || repeat.some((f) => f.fix === "person")) return { do: "stop", reason };
  if (
    !technical ||
    repeat.some((f) => f.fix === "video") ||
    review.findings.some((f) => !aboutWords(f))
  ) {
    return { do: "video", reason };
  }
  if (review.findings.length > 0 || repeat.length > 0) return { do: "words", reason };
  return { do: "look", reason };
}

export const RUN_STATUSES = [
  "waiting",
  "filming",
  "checking",
  "ready",
  "stuck",
  "skipped",
  "handed",
] as const;
export type RunStatus = (typeof RUN_STATUSES)[number];
export type AutopilotRun = {
  id: string;
  brand_id: string;
  slot_at: string;
  status: RunStatus;
  tries: number;
  post_id: string | null;
  reasons: string[];
  problem: string;
  finished_at: string | null;
};

/** Two in a row that needed a person since the setting was saved (as the database has it). */
export function isPaused(
  runs: Pick<AutopilotRun, "brand_id" | "status" | "finished_at">[],
  brandId: string,
  savedAt: string | null,
): boolean {
  const last = runs
    .filter(
      (r) =>
        r.brand_id === brandId &&
        (r.status === "ready" || r.status === "stuck") &&
        r.finished_at !== null &&
        (savedAt === null || Date.parse(r.finished_at) > Date.parse(savedAt)),
    )
    .sort((a, b) => Date.parse(b.finished_at!) - Date.parse(a.finished_at!))
    .slice(0, 2);
  return last.length === 2 && last.every((r) => r.status === "stuck");
}
