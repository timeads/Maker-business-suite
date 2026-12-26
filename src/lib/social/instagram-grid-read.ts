import { getMetaPageToken } from "../connections/meta-token";
import { requestJson } from "../connections/http";
import { graphUrl } from "../connections/providers/meta";
import type { Fetch } from "../connections/types";
import { readMedia, type InstagramMedia } from "./instagram-feed";

/** How long the grid waits for Instagram before showing only our own posts. */
const WAIT_MS = 5_000;

export type GridRead = { media: InstagramMedia[]; problem: string | null };

/**
 * An Instagram account's latest posts, read live with its own Page's token (posting's
 * `instagram_basic` permission covers it). Read only and never stored; the token stays
 * here. Anything that goes wrong is a plain note, never an error for the page.
 */
export async function readInstagramGrid(
  tenantId: string,
  account: { platform_id: string; page_id: string | null },
  fetchImpl: Fetch = fetch,
): Promise<GridRead> {
  if (!account.page_id || !/^\d{1,40}$/.test(account.platform_id)) {
    return { media: [], problem: "This account isn't linked to a Facebook Page we can read." };
  }
  try {
    const { token } = await getMetaPageToken(tenantId, account.page_id);
    const quick: Fetch = (url, init) =>
      fetchImpl(url, { ...init, signal: AbortSignal.timeout(WAIT_MS) });
    const params = new URLSearchParams({
      fields: "id,media_type,media_url,thumbnail_url,permalink,timestamp",
      limit: "30",
    });
    const answer = await requestJson<unknown>(
      quick,
      "Meta",
      `${graphUrl(`/${account.platform_id}/media`)}?${params}`,
      { headers: { Authorization: `Bearer ${token}` } },
    );
    return { media: readMedia(answer), problem: null };
  } catch {
    return {
      media: [],
      problem:
        "Instagram didn't answer just now, so only posts made here are showing. Try again in a minute; if it keeps happening, reconnect Facebook on the Connections page.",
    };
  }
}
