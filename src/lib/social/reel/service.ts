/**
 * The reel render service (render/, docs/reels-plan.md), when this
 * deployment has one: RENDER_URL on the private network and the token it
 * checks. Without both, "Make a reel" explains that reels aren't on yet and
 * the worker leaves every reel waiting.
 */
export type ReelService = { url: string; token: string };

export function reelService(
  env: Record<string, string | undefined> = process.env,
): ReelService | null {
  const url = (env.RENDER_URL ?? "").trim().replace(/\/+$/, "");
  const token = (env.RENDER_TOKEN ?? "").trim();
  if (!/^https?:\/\/[^/\s]+$/.test(url) || token.length < 24) return null;
  return { url, token };
}
