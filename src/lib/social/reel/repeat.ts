import { checkPlace, isPlace, problemWords } from "../networks";
import type { VideoRecipe } from "./sources";

/**
 * The repeat and rules check (docs/social-autopilot.md, step 2): plain code,
 * no model. Whether a video, its caption or its opening line is too like one
 * that went out lately or is on its way, whether it is on the brand it was
 * made for, and each place's own rules. Worked out when it is read, so it is
 * always about what has gone out by now.
 */

const DAY = 24 * 60 * 60 * 1000;
/** The same sound and scene again within this long, either side. */
export const SAME_VIDEO_DAYS = 14;
/** The same words again within this long. */
export const SAME_WORDS_DAYS = 60;
/** How much two captions' words may have in common. */
const TOO_ALIKE = 0.8;

export type CheckedPost = {
  id: string;
  caption: string;
  captions: Record<string, string>;
  channels: string[];
  brandId: string | null;
  /** When it goes or went out; null for a draft with no time yet. */
  when: string | null;
  source: string | null;
  recipe: Pick<VideoRecipe, "preset" | "scene"> | null;
};

const plain = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}#\s]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
const opening = (text: string) => plain(text.trim().split("\n")[0] ?? "");

/** The share of words two captions have in common, 0 to 1. */
export function likeness(a: string, b: string): number {
  const [x, y] = [a, b].map((t) => new Set(plain(t).split(" ").filter(Boolean)));
  if (x.size === 0 || y.size === 0) return 0;
  const shared = [...x].filter((w) => y.has(w)).length;
  return shared / (x.size + y.size - shared);
}

/** One thing against a post, and what would put it right: another video, other words, or a person. */
export type RepeatFinding = { fix: "video" | "words" | "person"; text: string };

/**
 * What stands against this post, in plain words; empty when nothing does.
 * `others` are the same workspace's posts that went out or are scheduled.
 */
export function repeatFindings(
  post: CheckedPost & { madeForBrand: string | null; startingCaption: string | null },
  others: CheckedPost[],
  words: { now: Date; day: (iso: string) => string },
): RepeatFinding[] {
  const problems: RepeatFinding[] = [];
  const add = (fix: RepeatFinding["fix"], text: string) => problems.push({ fix, text });
  const at = post.when ? Date.parse(post.when) : words.now.getTime();
  // Nearest first, so the one named is the one people will have just seen.
  const near = others
    .filter((o) => o.id !== post.id && o.when && o.brandId === post.brandId)
    .map((o) => ({ ...o, apart: Math.abs(Date.parse(o.when!) - at) / DAY, on: words.day(o.when!) }))
    .sort((a, b) => a.apart - b.apart);

  const same = near.find(
    (o) =>
      o.apart < SAME_VIDEO_DAYS &&
      o.source !== null &&
      o.source === post.source &&
      o.recipe?.preset === post.recipe?.preset &&
      o.recipe?.scene === post.recipe?.scene,
  );
  if (same) add("video", `It has the same sound and scene as your post on ${same.on}.`);

  if (!plain(post.caption)) add("words", "It has no caption yet.");
  else if (post.startingCaption !== null && plain(post.caption) === plain(post.startingCaption)) {
    add("words", "The caption is still only the app's and the sound's names.");
  } else {
    const lately = near.filter((o) => o.apart < SAME_WORDS_DAYS);
    const alike = lately.find((o) => likeness(o.caption, post.caption) >= TOO_ALIKE);
    const opens = lately.find((o) => opening(o.caption) === opening(post.caption));
    if (alike) add("words", `The caption is nearly the same as your post on ${alike.on}.`);
    else if (opens) add("words", `It opens with the same line as your post on ${opens.on}.`);
  }

  if (post.madeForBrand && post.brandId && post.madeForBrand !== post.brandId) {
    add("person", "It was made for another brand than the one it's set to post as.");
  }
  if (post.channels.length === 0) add("person", "No place to post it is picked yet.");
  for (const place of post.channels.filter(isPlace)) {
    const said = post.captions[place] ?? post.caption;
    for (const p of checkPlace(place, { words: said, photos: 0, video: true })) {
      add(p.kind === "caption_long" || p.kind === "hashtags" ? "words" : "person", problemWords(p));
    }
  }
  return problems;
}

/** The same, in words only. */
export const repeatProblems = (...args: Parameters<typeof repeatFindings>): string[] =>
  repeatFindings(...args).map((f) => f.text);
