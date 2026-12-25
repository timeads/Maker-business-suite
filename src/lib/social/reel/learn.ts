import type { TenantSelect } from "../business-facts";
import { HOOK_KINDS, hookForTurn } from "../hooks";
import { median, openingLine, timesWords, weekdayOf } from "../results";
import { VIDEO_SOURCES, videoRecipeSchema, type VideoSource } from "./sources";

/**
 * What works for the videos made from apps (docs/social-autopilot.md, step
 * 5), as plain code: how each did against its account's own usual at the same
 * age, what the better ones share, and what that means for the next one. No
 * model decides or writes any of it. It can lean what is filmed and how it
 * opens. It can't reach the checks, the limits, the days or the accounts.
 */

/** Nothing is concluded before this many videos have results... */
export const MIN_VIDEOS = 8;
/** ...nor from fewer than this many of a kind. */
export const MIN_ALIKE = 3;
/** An account needs this many posts at an age before it has a usual. */
const MIN_USUAL = 4;
/** How often a choice follows what did well; the rest try something else. */
export const FOLLOW = 0.7;
export const VIDEO_LEARN_DAYS = 180;

/** Views, saves and shares count for more than likes. */
const WEIGHTS = { views: 3, saves: 3, shares: 3, comments: 2, likes: 1 } as const;
type Figure = keyof typeof WEIGHTS;
const FIGURES = Object.keys(WEIGHTS) as Figure[];
export type AgeFigures = Partial<Record<string, number>>;

/** One post on one account, as it was at two and at seven days. */
export type AgedResult = {
  postId: string;
  target: string;
  day2: AgeFigures | null;
  day7: AgeFigures | null;
};

const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;
/** Steadies small counts: 2 shares against 1 is hardly a difference. */
const DAMP = 5;
/** No single figure counts for more than 5 times, or a fifth, of the usual. */
const CAP = Math.log(5);

/**
 * Each post as a multiple of its accounts' usual (1 = usual). Compared at
 * seven days where it has them, otherwise at two; on two accounts, the
 * middle of both. Posts with nothing fair to compare with are left out.
 */
export function timesByPost(rows: readonly AgedResult[]): Map<string, number> {
  const usual = new Map<string, number>();
  const accounts = new Map<string, AgedResult[]>();
  for (const r of rows) accounts.set(r.target, [...(accounts.get(r.target) ?? []), r]);
  for (const [target, all] of accounts) {
    for (const age of ["day2", "day7"] as const) {
      for (const figure of FIGURES) {
        const values = all.flatMap((r) => {
          const n = r[age]?.[figure];
          return typeof n === "number" ? [n] : [];
        });
        if (values.length >= MIN_USUAL) usual.set(`${target}|${age}|${figure}`, median(values)!);
      }
    }
  }
  const score = (r: AgedResult, age: "day2" | "day7"): number | null => {
    let sum = 0;
    let weight = 0;
    for (const figure of FIGURES) {
      const n = r[age]?.[figure];
      const base = usual.get(`${r.target}|${age}|${figure}`);
      if (typeof n !== "number" || base === undefined) continue;
      const log = Math.log((n + DAMP) / (base + DAMP));
      sum += WEIGHTS[figure] * Math.max(-CAP, Math.min(CAP, log));
      weight += WEIGHTS[figure];
    }
    return weight === 0 ? null : sum / weight;
  };
  const byPost = new Map<string, number[]>();
  for (const r of rows) {
    const log = score(r, "day7") ?? score(r, "day2");
    if (log !== null) byPost.set(r.postId, [...(byPost.get(r.postId) ?? []), log]);
  }
  return new Map([...byPost].map(([id, logs]) => [id, Math.exp(mean(logs))]));
}

/** A video that went out, what it was made from, and how it did. */
export type VideoResult = {
  postId: string;
  source: string;
  preset: string;
  scene: string;
  length: number;
  /** The kind of opening line it was written with, or null when that isn't known. */
  opening: string | null;
  publishedAt: string;
  times: number;
};

export const soundKey = (source: string, preset: string) => `${source}/${preset}`;

export type Leanings = {
  sources: Map<string, number>;
  /** By `soundKey`, over and above the app's own. */
  sounds: Map<string, number>;
  scenes: Map<string, number>;
  openings: Map<string, number>;
};

/**
 * How much each choice helped or hurt, as a log of times the usual, pulled
 * toward nothing while there are few. Null until there are enough videos.
 */
export function leanings(videos: readonly VideoResult[]): Leanings | null {
  if (videos.length < MIN_VIDEOS) return null;
  const lean = (keyOf: (v: VideoResult) => string | null, valueOf: (v: VideoResult) => number) => {
    const by = new Map<string, number[]>();
    for (const v of videos) {
      const key = keyOf(v);
      if (key) by.set(key, [...(by.get(key) ?? []), valueOf(v)]);
    }
    return new Map(
      [...by]
        .filter(([, all]) => all.length >= MIN_ALIKE)
        .map(([key, all]) => [key, (mean(all) * all.length) / (all.length + 2)]),
    );
  };
  const log = (v: VideoResult) => Math.log(v.times);
  const sources = lean((v) => v.source, log);
  const beyondApp = (v: VideoResult) => log(v) - (sources.get(v.source) ?? 0);
  return {
    sources,
    sounds: lean((v) => soundKey(v.source, v.preset), beyondApp),
    scenes: lean((v) => soundKey(v.source, v.scene), beyondApp),
    openings: lean((v) => v.opening, log),
  };
}

/** How good a sound and scene look, going by what has been learned. 0 is unknown or usual. */
export const promise = (l: Leanings, source: string, preset: string, scene: string) =>
  (l.sources.get(source) ?? 0) +
  (l.sounds.get(soundKey(source, preset)) ?? 0) +
  (l.scenes.get(soundKey(source, scene)) ?? 0);

/** The kind of opening line for the next video: mostly one that did well, else the next in turn. */
export function pickOpening(
  turn: number,
  learned: Leanings | null,
  random: () => number = Math.random,
): string {
  const [best] = [...(learned?.openings ?? [])].sort((a, b) => b[1] - a[1]);
  return best && best[1] > 0 && random() < FOLLOW ? best[0] : hookForTurn(turn).id;
}

export type Finding = { what: string; videos: number; times: number };
export type WhatWorks = {
  /** Videos with something fair to compare. */
  videos: number;
  better: Finding[];
  worse: Finding[];
};

/** What the videos that did well, and less well, have in common, for people. */
export function whatWorks(
  videos: readonly VideoResult[],
  timeZone: string,
  sources: readonly VideoSource[] = VIDEO_SOURCES,
): WhatWorks {
  if (videos.length < MIN_VIDEOS) return { videos: videos.length, better: [], worse: [] };
  const app = (v: VideoResult) => sources.find((s) => s.id === v.source);
  const kinds: ((v: VideoResult) => string | null)[] = [
    (v) => app(v)?.name ?? null,
    (v) => {
      const sound = app(v)?.presets.find((p) => p.id === v.preset);
      return sound ? `“${sound.name}” (${app(v)!.name})` : null;
    },
    (v) => {
      const scene = app(v)?.scenes.find((s) => s.id === v.scene);
      return scene ? `the scene “${scene.name}” (${app(v)!.name})` : null;
    },
    (v) => {
      const kind = HOOK_KINDS.find((k) => k.id === v.opening);
      return kind ? `opening with “${kind.name}”` : null;
    },
    (v) => `${v.length}-second videos`,
    (v) => `posting on a ${weekdayOf(v.publishedAt, timeZone)}`,
  ];
  const found = kinds.flatMap((keyOf) => {
    const by = new Map<string, number[]>();
    for (const v of videos) {
      const key = keyOf(v);
      if (key) by.set(key, [...(by.get(key) ?? []), Math.log(v.times)]);
    }
    // One of a kind has nothing to be better than.
    if (by.size < 2) return [];
    return [...by]
      .filter(([, all]) => all.length >= MIN_ALIKE)
      .map(([what, all]) => ({ what, videos: all.length, times: Math.exp(mean(all)) }));
  });
  return {
    videos: videos.length,
    better: found
      .filter((f) => f.times >= 1.25)
      .sort((a, b) => b.times - a.times)
      .slice(0, 5),
    worse: found
      .filter((f) => f.times <= 0.75)
      .sort((a, b) => a.times - b.times)
      .slice(0, 5),
  };
}

const said = (f: Finding) => `${f.what}: ${timesWords(f.times)}, over ${f.videos} videos`;

/** The week's note, in plain words. */
export function weeklyNote(works: WhatWorks, learning: boolean): string[] {
  const any = works.better.length + works.worse.length > 0;
  return [
    `${works.videos} videos have results to compare.`,
    ...(works.better.length ? [`Did well: ${works.better.map(said).join("; ")}.`] : []),
    ...(works.worse.length ? [`Did less well: ${works.worse.map(said).join("; ")}.`] : []),
    ...(any ? ["These are small numbers, so take them as a hint."] : ["Nothing stands out yet."]),
    !learning
      ? "Next: everything keeps taking turns, because learning from results is switched off."
      : any
        ? "Next: about 7 in 10 videos lean toward the apps, sounds, scenes and openings that did well, and the rest try something else. The days, time and length stay as you set them."
        : "Next: everything keeps getting a turn.",
  ];
}

type StatsRow = {
  post_id: string;
  target: string;
  place: string;
  published_at: string | null;
  day2: AgeFigures | null;
  day7: AgeFigures | null;
};
type PostRow = {
  id: string;
  brand_id: string | null;
  caption: string | null;
  ai_draft: string | null;
};
type RenderRow = {
  post_id: string;
  source: string | null;
  recipe: unknown;
  length_s: number;
  autopilot_run_id: string | null;
};

/**
 * A brand's videos from apps that have results, read through the caller's own
 * access. Every feed post of the brand counts toward an account's usual; only
 * the videos come back. Throws when it can't be read.
 */
export async function loadVideoResults(
  select: TenantSelect,
  brand: { id: string; isDefault: boolean },
  now: Date,
): Promise<VideoResult[]> {
  const rows = async <T>(query: unknown): Promise<T[]> => {
    const { data, error } = await (query as Promise<{
      data: unknown;
      error: { message: string } | null;
    }>);
    if (error) throw new Error(`Could not read how videos did: ${error.message}`);
    return Array.isArray(data) ? (data as T[]) : [];
  };
  const among = async <T>(table: string, columns: string, column: string, ids: string[]) => {
    const all: T[] = [];
    for (let i = 0; i < ids.length; i += 200) {
      all.push(...(await rows<T>(select(table, columns).in(column, ids.slice(i, i + 200)))));
    }
    return all;
  };

  const since = new Date(now.getTime() - VIDEO_LEARN_DAYS * 86_400_000).toISOString();
  const stats = (
    await rows<StatsRow>(
      select("social_post_stats", "post_id, target, place, published_at, day2, day7")
        .gte("published_at", since)
        // Newest first, so a very busy workspace loses only its oldest.
        .order("published_at", { ascending: false }),
    )
  ).filter((s) => s.place !== "instagram_story" && (s.day2 || s.day7));
  if (stats.length === 0) return [];
  const posts = new Map(
    (
      await among<PostRow>("social_posts", "id, brand_id, caption, ai_draft", "id", [
        ...new Set(stats.map((s) => s.post_id)),
      ])
    )
      .filter((p) => p.brand_id === brand.id || (brand.isDefault && p.brand_id === null))
      .map((p) => [p.id, p]),
  );
  const renders = (
    await among<RenderRow>(
      "reel_renders",
      "post_id, source, recipe, length_s, autopilot_run_id",
      "post_id",
      [...posts.keys()],
    )
  ).filter((r) => r.source);
  const runs = new Map(
    (
      await among<{ id: string; opening: string }>("social_autopilot_runs", "id, opening", "id", [
        ...new Set(renders.flatMap((r) => (r.autopilot_run_id ? [r.autopilot_run_id] : []))),
      ])
    ).map((r) => [r.id, r.opening]),
  );
  const times = timesByPost(
    stats
      .filter((s) => posts.has(s.post_id))
      .map((s) => ({ postId: s.post_id, target: s.target, day2: s.day2, day7: s.day7 })),
  );
  const published = new Map(stats.map((s) => [s.post_id, s.published_at ?? ""]));
  return renders.flatMap((r): VideoResult[] => {
    const recipe = videoRecipeSchema.safeParse(r.recipe);
    const post = posts.get(r.post_id);
    const did = times.get(r.post_id);
    if (!recipe.success || !post || did === undefined) return [];
    // A person's own first line says nothing about the kind that was asked for.
    const kept = openingLine(post.caption ?? "") === openingLine(post.ai_draft ?? "");
    return [
      {
        postId: r.post_id,
        source: r.source!,
        preset: recipe.data.preset,
        scene: recipe.data.scene,
        length: r.length_s,
        opening: (kept && r.autopilot_run_id && runs.get(r.autopilot_run_id)) || null,
        publishedAt: published.get(r.post_id)!,
        times: did,
      },
    ];
  });
}
