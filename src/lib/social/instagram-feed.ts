import { metaFileUrl } from "../helpdesk/social/media";
import type { FeedTile } from "./post-pictures";

/**
 * The Instagram grid's real posts: an account's latest posts as Instagram has them,
 * read live when the page opens (`readInstagramGrid`, a person's look, nothing stored),
 * then laid in among ours (`mergeFeed`). Only what draws a square is read: the kind,
 * the picture's address on Meta's own servers, the post's address on Instagram and when
 * it went up. Never captions, likes or who commented. Pure but for the one read.
 */

export type InstagramMedia = {
  id: string;
  when: string;
  kind: "photo" | "carousel" | "video";
  /** A picture on Meta's own file servers (checked), or null when it gave none. */
  picture: string | null;
  /** The post on instagram.com (checked), or null. */
  link: string | null;
};

/** A square in the grid: one of our posts, or one only Instagram knows. */
export type GridTile =
  | (FeedTile & { from: "here" })
  | {
      from: "instagram";
      id: string;
      when: string;
      state: "posted";
      kind: InstagramMedia["kind"];
      picture: string | null;
      link: string | null;
    };

const KINDS: Record<string, InstagramMedia["kind"]> = {
  IMAGE: "photo",
  CAROUSEL_ALBUM: "carousel",
  VIDEO: "video",
};

/** An address on instagram.com over https, else null. */
export function instagramLink(raw: unknown): string | null {
  if (typeof raw !== "string" || raw.length > 500) return null;
  try {
    const url = new URL(raw);
    const host = url.hostname.toLowerCase();
    return url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      !url.port &&
      (host === "instagram.com" || host === "www.instagram.com")
      ? url.toString()
      : null;
  } catch {
    return null;
  }
}

/** Meta's answer to `/{ig-user}/media`, kept only where every part reads. */
export function readMedia(answer: unknown): InstagramMedia[] {
  const rows = (answer as { data?: unknown } | null)?.data;
  if (!Array.isArray(rows)) return [];
  const out: InstagramMedia[] = [];
  for (const row of rows.slice(0, 100)) {
    const r = row as Record<string, unknown>;
    const id = typeof r.id === "string" && /^\d{1,40}$/.test(r.id) ? r.id : null;
    const when = typeof r.timestamp === "string" ? Date.parse(r.timestamp) : NaN;
    if (!id || !Number.isFinite(when)) continue;
    const kind = KINDS[String(r.media_type)] ?? "photo";
    // A video's square is its cover picture; a photo or carousel's is the picture itself.
    const picture = metaFileUrl(kind === "video" ? r.thumbnail_url : r.media_url);
    out.push({
      id,
      when: new Date(when).toISOString(),
      kind,
      picture: picture ? picture.toString() : null,
      link: instagramLink(r.permalink),
    });
  }
  return out;
}

/**
 * Our squares and Instagram's, newest first. A post that went out from here is shown
 * once, as ours (Instagram's id for it is in `sentIds`).
 */
export function mergeFeed(
  ours: FeedTile[],
  theirs: InstagramMedia[],
  sentIds: ReadonlySet<string>,
): GridTile[] {
  const tiles: GridTile[] = [
    ...ours.map((tile) => ({ ...tile, from: "here" as const })),
    ...theirs
      .filter((media) => !sentIds.has(media.id))
      .map((media) => ({
        from: "instagram" as const,
        id: `ig-${media.id}`,
        when: media.when,
        state: "posted" as const,
        kind: media.kind,
        picture: media.picture,
        link: media.link,
      })),
  ];
  return tiles.sort((a, b) => b.when.localeCompare(a.when) || a.id.localeCompare(b.id));
}

/** Instagram's id for each of our posts that went to this account's feed. */
export function sentMediaIds(
  posts: { results?: Record<string, unknown> | null }[],
  accountId: string,
): Set<string> {
  const ids = new Set<string>();
  for (const post of posts) {
    const target = post.results?.[`${accountId}:instagram`] as { id?: unknown } | undefined;
    if (typeof target?.id === "string") ids.add(target.id);
  }
  return ids;
}
