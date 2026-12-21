import type { SupabaseClient } from "@supabase/supabase-js";
import { pageTokenOf } from "../connections/meta-token";
import { requestJson, ProviderHttpError } from "../connections/http";
import { graphUrl, isMetaAuthError } from "../connections/providers/meta";
import type { StoredToken } from "../connections/tokens";
import type { Fetch } from "../connections/types";
import { ReconnectRequiredError } from "../connections/types";

/**
 * Post results: how each published Facebook and Instagram post did. The
 * worker asks `social_stats_due` which targets are due a read, asks Meta for
 * each one's numbers and files them through `file_social_post_stats`. Only
 * figures are read, never who liked or commented. Likes and comments come
 * with the posting permissions; reach, views, saves, shares and clicks need
 * the optional insights permissions (`insights` in meta-access.ts), and are
 * asked for one metric at a time so one Meta has retired doesn't lose the
 * rest.
 */

export type StatsPlace = "facebook" | "instagram" | "instagram_story";

export type Figures = {
  reach?: number;
  views?: number;
  likes?: number;
  comments?: number;
  shares?: number;
  saves?: number;
  clicks?: number;
};

export type DueTarget = {
  tenant_id: string;
  post_id: string;
  target: string;
  place: string;
  account_id: string | null;
  media_id: string;
};

/** Each figure we keep and the metric(s) Meta gives it under, tried in order. */
const INSTAGRAM_METRICS: Record<"feed" | "story", [keyof Figures, string][]> = {
  feed: [
    ["reach", "reach"],
    ["views", "views"],
    ["saves", "saved"],
    ["shares", "shares"],
  ],
  story: [
    ["reach", "reach"],
    ["views", "views"],
    ["shares", "shares"],
    ["comments", "replies"],
  ],
};
const FACEBOOK_METRICS: [keyof Figures, string][] = [
  ["reach", "post_total_media_view_unique"],
  ["views", "post_media_view"],
  ["clicks", "post_clicks"],
];

const count = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isFinite(value) && value >= 0 && value < 1e9
    ? Math.round(value)
    : undefined;

/** The one number in an insights answer: `data[0].values[0].value`, or `total_value.value`. */
export function metricValue(answer: unknown): number | undefined {
  const first = (answer as { data?: unknown[] } | null)?.data?.[0] as
    { values?: { value?: unknown }[]; total_value?: { value?: unknown } } | undefined;
  if (!first) return undefined;
  return count(first.values?.[0]?.value) ?? count(first.total_value?.value);
}

/** Why a read failed, in our words. */
export function statsError(err: unknown): string {
  if (isMetaAuthError(err)) return "Facebook needs connecting again on the Connections page";
  if (err instanceof ProviderHttpError) {
    if (/"code":\s*10\b/.test(err.body)) return "Too few people have seen it for numbers yet";
    if (/"code":\s*100\b/.test(err.body) || err.status === 404) {
      return "Meta no longer has this post (it may have been deleted)";
    }
    return `Meta answered ${err.status}`;
  }
  return "Couldn't reach Meta";
}

/**
 * Reads one target's numbers. Likes and comments always; insights only with
 * `withInsights`. A metric Meta refuses is left out; the read as a whole
 * fails only when the post itself can't be read.
 */
export async function readTargetFigures(
  input: { place: StatsPlace; mediaId: string; token: string; withInsights: boolean },
  fetchImpl: Fetch = fetch,
): Promise<Figures> {
  const get = <T>(path: string, params: Record<string, string>) =>
    requestJson<T>(fetchImpl, "Meta", `${graphUrl(path)}?${new URLSearchParams(params)}`, {
      headers: { Authorization: `Bearer ${input.token}` },
    });
  const id = encodeURIComponent(input.mediaId);
  const figures: Figures = {};

  if (input.place === "facebook") {
    const post = await get<{
      shares?: { count?: number };
      reactions?: { summary?: { total_count?: number } };
      comments?: { summary?: { total_count?: number } };
    }>(`/${id}`, {
      fields: "shares,reactions.limit(0).summary(true),comments.limit(0).summary(true)",
    });
    figures.likes = count(post.reactions?.summary?.total_count);
    figures.comments = count(post.comments?.summary?.total_count);
    figures.shares = count(post.shares?.count) ?? 0;
  } else if (input.place === "instagram") {
    const media = await get<{ like_count?: number; comments_count?: number }>(`/${id}`, {
      fields: "like_count,comments_count",
    });
    figures.likes = count(media.like_count);
    figures.comments = count(media.comments_count);
  }

  if (input.withInsights) {
    const metrics =
      input.place === "facebook"
        ? FACEBOOK_METRICS
        : INSTAGRAM_METRICS[input.place === "instagram_story" ? "story" : "feed"];
    let firstError: unknown = null;
    for (const [field, metric] of metrics) {
      try {
        const value = metricValue(await get(`/${id}/insights`, { metric }));
        if (value !== undefined) figures[field] = value;
      } catch (err) {
        if (isMetaAuthError(err)) throw err;
        firstError ??= err;
      }
    }
    // A Story has nothing but insights: if none came back, say why.
    if (input.place === "instagram_story" && Object.keys(figures).length === 0 && firstError) {
      throw firstError;
    }
  }
  return figures;
}

export type PostStatsDeps = {
  admin: SupabaseClient;
  moduleOpen(tenantId: string): Promise<boolean>;
  getToken(tenantId: string): Promise<StoredToken>;
  /** The connection's granted permissions and each account's Page, read as the server. */
  loadAccess(tenantId: string): Promise<{ scopes: string[]; pages: Map<string, string> }>;
  read?: typeof readTargetFigures;
};

/** True when the granted permissions let us read a place's insights. */
export function insightsAllowed(place: StatsPlace, scopes: readonly string[]): boolean {
  return place === "facebook"
    ? scopes.includes("read_insights")
    : scopes.includes("instagram_manage_insights");
}

/**
 * Reads the numbers of every target that is due, a workspace at a time, and
 * files them. A workspace without Social, or whose connection needs renewing,
 * is passed over this round (its targets stay due). Returns how many were filed.
 */
export async function readDuePostStats(deps: PostStatsDeps, limit = 40): Promise<number> {
  const { data, error } = await deps.admin.rpc("social_stats_due", { p_limit: limit });
  if (error) throw new Error(`could not list post results due: ${error.message}`);
  const due = (data ?? []) as DueTarget[];
  const byTenant = new Map<string, DueTarget[]>();
  for (const row of due) byTenant.set(row.tenant_id, [...(byTenant.get(row.tenant_id) ?? []), row]);

  const read = deps.read ?? readTargetFigures;
  let filed = 0;
  for (const [tenantId, targets] of byTenant) {
    if (!(await deps.moduleOpen(tenantId))) continue;
    let stored: StoredToken;
    let access: Awaited<ReturnType<PostStatsDeps["loadAccess"]>>;
    try {
      stored = await deps.getToken(tenantId);
      access = await deps.loadAccess(tenantId);
    } catch (err) {
      if (err instanceof ReconnectRequiredError) continue;
      throw err;
    }
    const rows: Record<string, unknown>[] = [];
    for (const target of targets) {
      const place = target.place as StatsPlace;
      // The Page whose token reads this target: its account's, else the connection's own
      // (a post from before accounts went out through that one Page and its Instagram).
      const pageId =
        (target.account_id ? access.pages.get(target.account_id) : undefined) ??
        stored.externalAccountId;
      const token = pageTokenOf(stored, pageId);
      const base = { post_id: target.post_id, target: target.target, media_id: target.media_id };
      if (!token) {
        rows.push({ ...base, error: "This Page needs connecting again on the Connections page" });
        continue;
      }
      try {
        const figures = await read({
          place,
          mediaId: target.media_id,
          token,
          withInsights: insightsAllowed(place, access.scopes),
        });
        rows.push({ ...base, ...figures });
      } catch (err) {
        rows.push({ ...base, error: statsError(err) });
      }
    }
    const { data: n, error: fileError } = await deps.admin.rpc("file_social_post_stats", {
      p_tenant_id: tenantId,
      p_rows: rows,
    });
    if (fileError) throw new Error(`could not file post results: ${fileError.message}`);
    filed += Number(n ?? 0);
  }
  return filed;
}
