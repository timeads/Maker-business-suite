/**
 * Which pictures a post shows, for previews (the calendar and the Instagram grid). Pure.
 *
 * A post's `asset_ids` are its photos in order, the pictures its slides were drawn into
 * included (they come first). Instagram may have its own copies, cropped to a size it
 * takes (`channel_media.instagram`), which is what the feed will really show.
 */

export type PicturePost = {
  asset_id?: string | null;
  asset_ids: string[] | null;
  channel_media?: Record<string, unknown> | null;
  slides?: { slides?: unknown[] } | null;
  /** The slides' version, and the version last made into pictures. */
  slides_key?: string | null;
  slides_drawn?: string | null;
};

const ids = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((id): id is string => typeof id === "string") : [];

/** The post's pictures in order, as a place shows them (Instagram's own copies where made). */
export function picturesFor(post: PicturePost, place?: string): string[] {
  const own = place ? ids(post.channel_media?.[place]) : [];
  if (own.length > 0) return own;
  const list = ids(post.asset_ids);
  if (list.length > 0) return list;
  return post.asset_id ? [post.asset_id] : [];
}

/** Slides that haven't been made into pictures yet (a draft): how many there will be. */
export function undrawnSlides(post: PicturePost): number {
  const count = Array.isArray(post.slides?.slides) ? post.slides.slides.length : 0;
  if (count === 0) return 0;
  return post.slides_drawn && post.slides_drawn === post.slides_key ? 0 : count;
}

export type FeedPost = PicturePost & {
  id: string;
  status: string;
  review?: string | null;
  scheduled_for: string | null;
  planned_for: string | null;
};

export type FeedTile = {
  id: string;
  /** The time it goes out (or went, or is pencilled in for). */
  when: string;
  state: "posted" | "scheduled" | "draft";
  cover: string | null;
  /** How many pictures in all: more than one is a carousel. */
  count: number;
  slidesToDraw: number;
};

const STATE: Record<string, FeedTile["state"]> = {
  published: "posted",
  publishing: "scheduled",
  scheduled: "scheduled",
  draft: "draft",
};

/**
 * The grid as Instagram will show it: newest first. Posts that went out, those scheduled,
 * and (when asked) drafts pencilled in for a time; nothing that failed or has no time.
 */
export function feedTiles(posts: FeedPost[], options: { drafts: boolean }): FeedTile[] {
  const tiles: FeedTile[] = [];
  for (const post of posts) {
    const state = STATE[post.status];
    if (!state || (state === "draft" && !options.drafts)) continue;
    const when = state === "draft" ? post.planned_for : post.scheduled_for;
    if (!when) continue;
    const pictures = picturesFor(post, "instagram");
    const slidesToDraw = state === "draft" ? undrawnSlides(post) : 0;
    tiles.push({
      id: post.id,
      when,
      state,
      cover: slidesToDraw > 0 ? null : (pictures[0] ?? null),
      count: slidesToDraw > 0 ? slidesToDraw : pictures.length,
      slidesToDraw,
    });
  }
  return tiles.sort((a, b) => b.when.localeCompare(a.when) || a.id.localeCompare(b.id));
}
