/**
 * What people read when a reel can't be asked for or didn't work out: plain
 * words, never the database's or the render service's own.
 */

const REFUSALS: Record<string, string> = {
  not_enough_material: "A reel needs at least two photos or clips in this project.",
  too_many_waiting: "Two reels are already being made. Try again once one is ready.",
  monthly_limit: "You've made all the reels your plan includes this month.",
  bad_length: "Choose 15 or 30 seconds.",
  source_off: "That app isn't switched on for videos in this workspace.",
  brand_off: "Those apps aren't set up for that brand.",
  bad_recipe: "Pick one of the choices offered.",
  "Project not found": "That project isn't here any more.",
  "Brand not found": "That brand isn't here any more.",
};

/** The words for a refused "Make a reel", from the database's message. */
export function reelRefusal(message: string | undefined | null): string {
  const text = message ?? "";
  for (const [key, words] of Object.entries(REFUSALS)) {
    if (text.includes(key)) return words;
  }
  if (/isn't open to you|42501|permission/i.test(text)) {
    return "Social isn't open to you in this workspace.";
  }
  return "That reel couldn't be started. Try again in a moment.";
}

/** Problems the render service can answer with, by its code. */
const RENDER_PROBLEMS: Record<string, string> = {
  busy: "The reel maker was busy. Try making it again in a few minutes.",
  fetch: "One of the project's photos or clips couldn't be read.",
  media: "One of the project's photos or clips couldn't be used in a video.",
  render: "The reel couldn't be put together.",
  upload: "The finished reel couldn't be saved.",
  bad_request: "The reel couldn't be put together.",
};

export function renderProblem(code: string | undefined | null): string {
  return (code && RENDER_PROBLEMS[code]) || "The reel couldn't be made this time.";
}

/** The same problems, for a video from a video source. */
const VIDEO_PROBLEMS: Record<string, string> = {
  busy: "The video maker was busy. Try making it again in a few minutes.",
  render: "The video couldn't be filmed.",
  check: "The finished video couldn't be checked, so it was thrown away.",
  upload: "The finished video couldn't be saved.",
};

export function videoProblem(code: string | undefined | null): string {
  return (code && VIDEO_PROBLEMS[code]) || "The video couldn't be made this time.";
}

/** What the technical check can find, by the render service's codes (render/check.mjs). */
const CHECK_PROBLEMS: Record<string, string> = {
  unfinished: "it stopped before the end",
  shape: "it was the wrong shape",
  length: "it was the wrong length",
  weight: "the file was too large to post",
  out_of_step: "the picture and the sound weren't the same length",
  black: "the picture went black for a while",
  frozen: "the picture froze",
  silent: "the sound went silent",
  quiet: "it was too quiet",
  clipped: "the sound was distorted",
  flashing: "it flashed more than is safe for people with photosensitive epilepsy",
  app_error: "the app hit an error while it was filmed",
};

/** Why a finished video was thrown away, in a sentence. */
export function checkProblem(codes: string[]): string {
  const known = codes.map((c) => CHECK_PROBLEMS[c]).filter(Boolean);
  if (known.length === 0) return VIDEO_PROBLEMS.check;
  const list = known.length > 1 ? `${known.slice(0, -1).join(", ")} and ${known.at(-1)}` : known[0];
  return `Didn't pass its check: ${list}. Try again, and it will come out differently.`;
}

export const REELS_OFF = "Reels aren't switched on for this workspace yet. They will be soon.";

/** The words for a refused "Check again" or "It missed something". */
const REVIEW_REFUSALS: Record<string, string> = {
  review_waiting: "It's already being checked. Look again in a minute or two.",
  already_reviewed: "This video and these words have already been checked.",
  already_out: "This post has already gone out.",
  too_many_reviews: "This video has been checked ten times today. Try again tomorrow.",
  needs_words: "Say what it missed.",
  "Video not found": "That video isn't here any more.",
  "Review not found": "That check isn't here any more.",
};

export function videoReviewRefusal(message: string | undefined | null): string {
  const key = Object.keys(REVIEW_REFUSALS).find((k) => (message ?? "").includes(k));
  return key ? REVIEW_REFUSALS[key] : "That didn't work. Try again in a moment.";
}
