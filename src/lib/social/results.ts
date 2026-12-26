import type { TenantSelect } from "./business-facts";
import { inert } from "./style-notes";

/**
 * How posts did, read back for people and for Claude. The numbers are what
 * the worker filed in `social_post_stats`; everything here is worked out on
 * read. "Interactions" are likes, comments, shares and saves added up; a
 * post is compared with the business's own usual (the median) on the same
 * place, so a quiet account and a busy one are read the same way.
 */

export type ResultPlace = "facebook" | "instagram" | "instagram_story" | "tiktok";
export type PostKind = "photo" | "carousel" | "video" | "words" | "story";

export type PostResult = {
  postId: string;
  target: string;
  place: ResultPlace;
  publishedAt: string;
  caption: string;
  topic: string | null;
  kind: PostKind;
  reach: number | null;
  views: number | null;
  likes: number | null;
  comments: number | null;
  shares: number | null;
  saves: number | null;
  clicks: number | null;
  error: string | null;
  readAt: string;
};

export const PLACE_WORDS: Record<ResultPlace, string> = {
  facebook: "Facebook",
  instagram: "Instagram",
  instagram_story: "Instagram Story",
  tiktok: "TikTok",
};

export const KIND_WORDS: Record<PostKind, string> = {
  photo: "Photo",
  carousel: "Carousel",
  video: "Video",
  words: "Words only",
  story: "Story",
};

/** Likes, comments, shares and saves added up; null when none was read. */
export function interactions(r: Pick<PostResult, "likes" | "comments" | "shares" | "saves">) {
  const parts = [r.likes, r.comments, r.shares, r.saves].filter(
    (n): n is number => typeof n === "number",
  );
  return parts.length === 0 ? null : parts.reduce((a, b) => a + b, 0);
}

export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** Each place's usual interactions, over the posts given. */
export function usualByPlace(rows: readonly PostResult[]): Map<ResultPlace, number> {
  const by = new Map<ResultPlace, number[]>();
  for (const r of rows) {
    const n = interactions(r);
    if (n === null) continue;
    by.set(r.place, [...(by.get(r.place) ?? []), n]);
  }
  const usual = new Map<ResultPlace, number>();
  for (const [place, values] of by) {
    const m = median(values);
    if (m !== null) usual.set(place, m);
  }
  return usual;
}

/**
 * How a post did against its place's usual, as a multiple (1 = usual), or
 * null without a usual to compare with. A usual of 0 counts as 1 so a post
 * with some interactions still stands out.
 */
export function againstUsual(r: PostResult, usual: Map<ResultPlace, number>): number | null {
  const n = interactions(r);
  const base = usual.get(r.place);
  if (n === null || base === undefined) return null;
  return n / Math.max(base, 1);
}

export type GroupSummary = { label: string; posts: number; usualTimes: number | null };

/**
 * Averages of "against usual" by a grouping (topic, kind, weekday), only
 * for groups with at least `min` posts, best first.
 */
export function groupResults(
  rows: readonly PostResult[],
  keyOf: (r: PostResult) => string | null,
  min = 2,
): GroupSummary[] {
  const usual = usualByPlace(rows);
  const by = new Map<string, number[]>();
  for (const r of rows) {
    const key = keyOf(r);
    const times = againstUsual(r, usual);
    if (!key || times === null) continue;
    by.set(key, [...(by.get(key) ?? []), times]);
  }
  return [...by.entries()]
    .filter(([, values]) => values.length >= min)
    .map(([label, values]) => ({
      label,
      posts: values.length,
      usualTimes: values.reduce((a, b) => a + b, 0) / values.length,
    }))
    .sort((a, b) => (b.usualTimes ?? 0) - (a.usualTimes ?? 0));
}

/** The weekday a post went out, in the workspace's clock. */
export function weekdayOf(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat("en-US", { weekday: "long", timeZone }).format(new Date(iso));
}

/** "2.1×", "about the same", "half": a multiple in words for people and for Claude. */
export function timesWords(times: number | null): string {
  if (times === null) return "";
  if (times >= 1.25) return `${times.toFixed(1)}× the usual`;
  if (times <= 0.75) return `${times.toFixed(1)}× the usual`;
  return "about the usual";
}

/** A caption's first line, trimmed for showing or for a prompt. */
export function openingLine(caption: string, max = 110): string {
  const first =
    caption
      .split(/\n/)
      .map((l) => l.trim())
      .find(Boolean) ?? "";
  return first.length > max ? `${first.slice(0, max - 1).trimEnd()}…` : first;
}

/** A post is offered to post again once it is this many days old... */
export const AGAIN_AFTER_DAYS = 60;
/** ...and did at least this many times its place's usual. */
export const AGAIN_TIMES = 1.5;

export type AgainCandidate = {
  postId: string;
  caption: string;
  publishedAt: string;
  kind: PostKind;
  times: number;
};

/**
 * Posts worth posting again: feed posts (never a Story) that went out at
 * least `AGAIN_AFTER_DAYS` ago and did at least `AGAIN_TIMES` their place's
 * usual (a post on two places counts its better one), best first.
 */
export function againCandidates(
  rows: readonly PostResult[],
  now: Date,
  limit = 5,
): AgainCandidate[] {
  const usual = usualByPlace(rows);
  const best = new Map<string, AgainCandidate>();
  const cutoff = now.getTime() - AGAIN_AFTER_DAYS * 86_400_000;
  for (const r of rows) {
    if (r.place === "instagram_story" || r.kind === "story") continue;
    if (!(Date.parse(r.publishedAt) <= cutoff)) continue;
    const times = againstUsual(r, usual);
    if (times === null || times < AGAIN_TIMES) continue;
    const held = best.get(r.postId);
    if (!held || times > held.times) {
      best.set(r.postId, {
        postId: r.postId,
        caption: r.caption,
        publishedAt: r.publishedAt,
        kind: r.kind,
        times,
      });
    }
  }
  return [...best.values()]
    .sort((a, b) => b.times - a.times || Date.parse(b.publishedAt) - Date.parse(a.publishedAt))
    .slice(0, limit);
}

/** At least this many read posts before anything is said to Claude. */
export const LEARN_MIN_POSTS = 6;
/** How far back the learning looks. */
export const LEARN_DAYS = 90;

/**
 * What Claude is told about how the business's posts did: the posts that
 * did best and least well against their place's usual, by their opening
 * line, topic and kind, with how they did in words. No raw numbers, so it
 * reads the same for a small account and a big one. "" until enough posts
 * have numbers.
 */
export function resultsLearning(rows: readonly PostResult[], now: Date = new Date()): string {
  const since = now.getTime() - LEARN_DAYS * 86_400_000;
  const recent = rows.filter(
    (r) => Date.parse(r.publishedAt) >= since && r.place !== "instagram_story" && r.caption.trim(),
  );
  const usual = usualByPlace(recent);
  const scored = recent
    .map((r) => ({ r, times: againstUsual(r, usual) }))
    .filter((s): s is { r: PostResult; times: number } => s.times !== null);
  if (scored.length < LEARN_MIN_POSTS) return "";
  // One line per post (its best place), so a post on two places isn't counted twice.
  const best = new Map<string, { r: PostResult; times: number }>();
  for (const s of scored) {
    const had = best.get(s.r.postId);
    if (!had || s.times > had.times) best.set(s.r.postId, s);
  }
  const ranked = [...best.values()].sort((a, b) => b.times - a.times);
  const line = (s: { r: PostResult; times: number }) =>
    `- "${inert(openingLine(s.r.caption))}" (${KIND_WORDS[s.r.kind].toLowerCase()}${s.r.topic ? `, ${inert(s.r.topic)}` : ""}, ${PLACE_WORDS[s.r.place]}): ${timesWords(s.times)}`;
  const top = ranked.slice(0, 3).filter((s) => s.times >= 1.25);
  const low = ranked
    .slice(-2)
    .reverse()
    .filter((s) => s.times <= 0.75 && !top.includes(s));
  if (top.length === 0 && low.length === 0) return "";
  const kinds = groupResults(recent, (r) => KIND_WORDS[r.kind].toLowerCase(), 3)
    .filter((g) => g.usualTimes !== null)
    .map((g) => `${g.label} ${timesWords(g.usualTimes)}`);
  return [
    "<how_posts_did>",
    `How the business's own posts did over the last ${LEARN_DAYS} days, by likes, comments, shares and saves against its usual:`,
    top.length ? `People engaged most with:\n${top.map(line).join("\n")}` : "",
    low.length ? `People engaged least with:\n${low.map(line).join("\n")}` : "",
    kinds.length ? `By kind of post: ${kinds.join("; ")}.` : "",
    "</how_posts_did>",
  ]
    .filter(Boolean)
    .join("\n");
}

export const RESULTS_RULE = `If <how_posts_did> is provided, it says which of the business's own recent posts people engaged with most and least. Lean toward what the stronger ones have in common (the kind of opening, the subject, the length) where it suits this post, and away from what the weaker ones share. Never copy an earlier caption or its opening line, never mention these results or any numbers, and never let them override the topic, the photos or the business's notes.`;

type StatsRow = {
  post_id: string;
  target: string;
  place: string;
  published_at: string | null;
  reach: number | null;
  views: number | null;
  likes: number | null;
  comments: number | null;
  shares: number | null;
  saves: number | null;
  clicks: number | null;
  error: string | null;
  read_at: string;
};
type PostRow = {
  id: string;
  caption: string | null;
  captions: Record<string, string> | null;
  topic: string | null;
  asset_ids: string[] | null;
  slide_asset_ids: string[] | null;
  brand_id: string | null;
};

const asRows = <T>(data: unknown) => (Array.isArray(data) ? (data as T[]) : []);
const PLACES: readonly string[] = ["facebook", "instagram", "instagram_story", "tiktok"];

/**
 * Reads the results of posts published since `since`, joined with what each
 * post was: its caption on that place, its topic and its kind. With
 * `brand`, only that brand's posts (the main brand also takes posts from
 * before brands). Read through the caller's own access, so it is empty for
 * anyone without Social.
 */
export async function loadPostResults(
  select: TenantSelect,
  since: Date,
  brand?: { id: string; isDefault: boolean } | null,
): Promise<PostResult[]> {
  const { data: statsData } = await (select(
    "social_post_stats",
    "post_id, target, place, published_at, reach, views, likes, comments, shares, saves, clicks, error, read_at",
  ).gte("published_at", since.toISOString()) as unknown as Promise<{ data: unknown }>);
  const stats = asRows<StatsRow>(statsData).filter((s) => PLACES.includes(s.place));
  if (stats.length === 0) return [];
  const postIds = [...new Set(stats.map((s) => s.post_id))];
  const posts: PostRow[] = [];
  for (let i = 0; i < postIds.length; i += 200) {
    const { data } = await (select(
      "social_posts",
      "id, caption, captions, topic, asset_ids, slide_asset_ids, brand_id",
    ).in("id", postIds.slice(i, i + 200)) as unknown as Promise<{ data: unknown }>);
    posts.push(...asRows<PostRow>(data));
  }
  const firstAssets = [
    ...new Set(posts.flatMap((p) => (p.asset_ids?.length ? [p.asset_ids[0]] : []))),
  ];
  const videos = new Set<string>();
  for (let i = 0; i < firstAssets.length; i += 200) {
    const { data } = await (select("social_assets", "id, mime_type").in(
      "id",
      firstAssets.slice(i, i + 200),
    ) as unknown as Promise<{ data: unknown }>);
    for (const a of asRows<{ id: string; mime_type: string }>(data)) {
      if (a.mime_type.startsWith("video/")) videos.add(a.id);
    }
  }
  const byId = new Map(posts.map((p) => [p.id, p]));
  return stats.flatMap((s): PostResult[] => {
    const post = byId.get(s.post_id);
    if (!post) return [];
    if (brand && post.brand_id !== brand.id && !(brand.isDefault && post.brand_id === null)) {
      return [];
    }
    const place = s.place as ResultPlace;
    const account = s.target.includes(":") ? s.target.split(":")[0] : null;
    const photos = (post.slide_asset_ids?.length ?? 0) || (post.asset_ids?.length ?? 0);
    const kind: PostKind =
      place === "instagram_story"
        ? "story"
        : post.asset_ids?.[0] && videos.has(post.asset_ids[0])
          ? "video"
          : photos > 1
            ? "carousel"
            : photos === 1
              ? "photo"
              : "words";
    const caption =
      (account ? post.captions?.[account] : undefined) ??
      post.captions?.[place === "instagram_story" ? "instagram" : place] ??
      post.caption ??
      "";
    return [
      {
        postId: s.post_id,
        target: s.target,
        place,
        publishedAt: s.published_at ?? s.read_at,
        caption,
        topic: post.topic,
        kind,
        reach: s.reach,
        views: s.views,
        likes: s.likes,
        comments: s.comments,
        shares: s.shares,
        saves: s.saves,
        clicks: s.clicks,
        error: s.error,
        readAt: s.read_at,
      },
    ];
  });
}
