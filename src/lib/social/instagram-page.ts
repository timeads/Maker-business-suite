import { requestJson } from "../connections/http";
import { graphUrl } from "../connections/providers/meta";
import type { Fetch } from "../connections/types";
import type { FeedTile } from "./post-pictures";

/**
 * An Instagram account's page as Instagram has it now: its photo, counts and
 * latest posts, however they were posted. Read for the grid preview and
 * shown, never stored. Only the account's own page: nobody who follows it.
 */
export type InstagramMedia = {
  id: string;
  at: string;
  picture: string | null;
  kind: "photo" | "carousel" | "reel";
  permalink: string | null;
};

export type InstagramPage = {
  photo: string | null;
  followers: number | null;
  following: number | null;
  posts: number | null;
  media: InstagramMedia[];
};

/** How many of the latest posts are read: twenty rows of the grid. */
export const PAGE_POSTS = 60;

const number = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.round(value) : null;

/** An https address, or null: these go into links and pictures. */
const address = (value: unknown): string | null =>
  typeof value === "string" && value.startsWith("https://") ? value : null;

export function parseMedia(rows: unknown): InstagramMedia[] {
  if (!Array.isArray(rows)) return [];
  return (rows as Record<string, unknown>[]).flatMap((row): InstagramMedia[] => {
    const at = new Date(String(row?.timestamp ?? ""));
    if (!row?.id || Number.isNaN(at.getTime())) return [];
    const video = row.media_type === "VIDEO";
    return [
      {
        id: String(row.id),
        at: at.toISOString(),
        // A video's own address is the video; its cover is the thumbnail.
        picture: address(video ? row.thumbnail_url : row.media_url),
        kind: video ? "reel" : row.media_type === "CAROUSEL_ALBUM" ? "carousel" : "photo",
        permalink: address(row.permalink),
      },
    ];
  });
}

/** Reads the page, or throws when Instagram won't say (the preview goes on without it). */
export async function readInstagramPage(
  input: { instagramId: string; token: string },
  fetchImpl: Fetch = fetch,
): Promise<InstagramPage> {
  const get = <T>(path: string, params: Record<string, string>) =>
    requestJson<T>(fetchImpl, "Meta", `${graphUrl(path)}?${new URLSearchParams(params)}`, {
      headers: { Authorization: `Bearer ${input.token}` },
    });
  const id = encodeURIComponent(input.instagramId);
  const [about, media] = await Promise.all([
    get<Record<string, unknown>>(`/${id}`, {
      fields: "profile_picture_url,followers_count,follows_count,media_count",
    }),
    get<{ data?: unknown }>(`/${id}/media`, {
      fields: "id,media_type,media_url,thumbnail_url,permalink,timestamp",
      limit: String(PAGE_POSTS),
    }),
  ]);
  return {
    photo: address(about?.profile_picture_url),
    followers: number(about?.followers_count),
    following: number(about?.follows_count),
    posts: number(about?.media_count),
    media: parseMedia(media?.data),
  };
}

export type PageTile = {
  key: string;
  when: string;
  state: FeedTile["state"];
  kind: InstagramMedia["kind"];
  /** Instagram's own picture of it, once posted. */
  picture: string | null;
  /** Our picture of it (an asset id). */
  cover: string | null;
  slidesToDraw: number;
  /** The post here, if it was made here. */
  postId: string | null;
  permalink: string | null;
};

/**
 * The page once what's planned is out: what is on Instagram now, with what's
 * still to come on top. What is already up is Instagram's word alone, so a
 * post made elsewhere shows and one deleted there doesn't. Without the live
 * page, it is the posts made here. `sent` is each post's Instagram id.
 */
export function pageTiles(
  tiles: readonly FeedTile[],
  live: InstagramPage | null,
  sent: ReadonlyMap<string, string>,
): PageTile[] {
  const ours = (tile: FeedTile): PageTile => ({
    key: tile.id,
    when: tile.when,
    state: tile.state,
    kind: tile.count > 1 ? "carousel" : "photo",
    picture: null,
    cover: tile.cover,
    slidesToDraw: tile.slidesToDraw,
    postId: tile.id,
    permalink: null,
  });
  if (!live) return tiles.map(ours);
  const byMedia = new Map([...sent].map(([postId, mediaId]) => [mediaId, postId]));
  const up = new Set(live.media.map((media) => media.id));
  const byId = new Map(tiles.map((tile) => [tile.id, tile]));
  const coming = tiles.filter(
    // Up already while another place is still being sent: it is in the live part.
    (tile) => tile.state !== "posted" && !up.has(sent.get(tile.id) ?? ""),
  );
  return [
    ...coming.map(ours),
    ...live.media.map((media): PageTile => {
      const postId = byMedia.get(media.id) ?? null;
      return {
        key: media.id,
        when: media.at,
        state: "posted",
        kind: media.kind,
        picture: media.picture,
        cover: (postId && byId.get(postId)?.cover) || null,
        slidesToDraw: 0,
        postId,
        permalink: media.permalink,
      };
    }),
  ].sort((a, b) => b.when.localeCompare(a.when) || a.key.localeCompare(b.key));
}

/** The Instagram feed's answer in a post's `results`, for one account: the media id, if it went. */
export function instagramMediaId(results: unknown, accountId: string | null): string | null {
  const all = (results ?? {}) as Record<string, { id?: unknown } | null>;
  const id = (accountId ? all[`${accountId}:instagram`]?.id : undefined) ?? all.instagram?.id;
  return typeof id === "string" && id ? id : null;
}

/** "1,234", then "12.3K" and "1.2M", as Instagram writes counts. */
export const shortCount = (n: number) =>
  n < 10_000
    ? n.toLocaleString("en-US")
    : new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(n);
