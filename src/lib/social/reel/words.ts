/**
 * What people read when a reel can't be asked for or didn't work out: plain
 * words, never the database's or the render service's own.
 */

const REFUSALS: Record<string, string> = {
  not_enough_material: "A reel needs at least two photos or clips in this project.",
  too_many_waiting: "Two reels are already being made. Try again once one is ready.",
  monthly_limit: "You've made all the reels your plan includes this month.",
  bad_length: "Choose 15 or 30 seconds.",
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

export const REELS_OFF = "Reels aren't switched on for this workspace yet. They will be soon.";
