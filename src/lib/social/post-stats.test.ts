import { describe, expect, it, vi } from "vitest";
import type { StoredToken } from "../connections/tokens";
import { ProviderHttpError } from "../connections/http";
import {
  insightsAllowed,
  metricValue,
  readDuePostStats,
  readTargetFigures,
  statsError,
} from "./post-stats";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

/** A pretend Meta that answers by path and metric, and remembers what was asked. */
function fakeMeta(answers: Record<string, unknown | ((url: URL) => Response)>) {
  const asked: string[] = [];
  const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    const key = `${url.pathname.replace(/^\/v[\d.]+/, "")}${url.searchParams.get("metric") ? `?${url.searchParams.get("metric")}` : ""}`;
    asked.push(key);
    const answer = answers[key];
    if (answer === undefined) return json({ error: { code: 100, message: "bad metric" } }, 400);
    return typeof answer === "function" ? (answer as (u: URL) => Response)(url) : json(answer);
  });
  return { fetchImpl: fetchImpl as unknown as typeof fetch, asked };
}

const insight = (value: number) => ({ data: [{ values: [{ value }] }] });

describe("reading one post's numbers", () => {
  it("reads an Instagram post's likes and comments without insights", async () => {
    const meta = fakeMeta({ "/ig_1": { like_count: 12, comments_count: 3 } });
    const figures = await readTargetFigures(
      { place: "instagram", mediaId: "ig_1", token: "t", withInsights: false },
      meta.fetchImpl,
    );
    expect(figures).toEqual({ likes: 12, comments: 3 });
    expect(meta.asked).toEqual(["/ig_1"]);
  });

  it("asks each insight on its own and keeps the ones Meta gives", async () => {
    const meta = fakeMeta({
      "/ig_1": { like_count: 12, comments_count: 3 },
      "/ig_1/insights?reach": insight(400),
      "/ig_1/insights?saved": { data: [{ total_value: { value: 7 } }] },
      "/ig_1/insights?shares": insight(2),
      // "views" is refused: left out, the rest still kept.
    });
    const figures = await readTargetFigures(
      { place: "instagram", mediaId: "ig_1", token: "t", withInsights: true },
      meta.fetchImpl,
    );
    expect(figures).toEqual({ likes: 12, comments: 3, reach: 400, saves: 7, shares: 2 });
  });

  it("reads a Facebook post's reactions, comments, shares and insights", async () => {
    const meta = fakeMeta({
      "/fb_1": {
        shares: { count: 4 },
        reactions: { summary: { total_count: 30 } },
        comments: { summary: { total_count: 5 } },
      },
      "/fb_1/insights?post_total_media_view_unique": insight(900),
      "/fb_1/insights?post_clicks": insight(21),
    });
    const figures = await readTargetFigures(
      { place: "facebook", mediaId: "fb_1", token: "t", withInsights: true },
      meta.fetchImpl,
    );
    expect(figures).toEqual({ likes: 30, comments: 5, shares: 4, reach: 900, clicks: 21 });
  });

  it("fails a Story read only when no number came back", async () => {
    const meta = fakeMeta({
      "/st_1/insights?reach": () => json({ error: { code: 10, message: "few viewers" } }, 400),
    });
    await expect(
      readTargetFigures(
        { place: "instagram_story", mediaId: "st_1", token: "t", withInsights: true },
        meta.fetchImpl,
      ),
    ).rejects.toThrow();
  });

  it("stops at once when Facebook no longer accepts the token", async () => {
    const meta = fakeMeta({
      "/ig_1": { like_count: 1 },
      "/ig_1/insights?reach": () => json({ error: { code: 190, type: "OAuthException" } }, 400),
    });
    await expect(
      readTargetFigures(
        { place: "instagram", mediaId: "ig_1", token: "t", withInsights: true },
        meta.fetchImpl,
      ),
    ).rejects.toThrow();
  });
});

describe("helpers", () => {
  it("reads a metric's one number and ignores anything else", () => {
    expect(metricValue(insight(5))).toBe(5);
    expect(metricValue({ data: [] })).toBeUndefined();
    expect(metricValue({ data: [{ values: [{ value: -1 }] }] })).toBeUndefined();
    expect(metricValue({ data: [{ values: [{ value: "9" }] }] })).toBeUndefined();
  });

  it("explains failures in plain words", () => {
    expect(statsError(new ProviderHttpError("Meta", 400, '{"error":{"code":10}}'))).toMatch(
      /Too few people/,
    );
    expect(statsError(new ProviderHttpError("Meta", 400, '{"error":{"code":100}}'))).toMatch(
      /no longer has this post/,
    );
    expect(statsError(new ProviderHttpError("Meta", 401, "{}"))).toMatch(/connecting again/);
  });

  it("asks for insights only with the matching permission", () => {
    expect(insightsAllowed("facebook", ["read_insights"])).toBe(true);
    expect(insightsAllowed("instagram", ["read_insights"])).toBe(false);
    expect(insightsAllowed("instagram_story", ["instagram_manage_insights"])).toBe(true);
  });
});

describe("the worker's round", () => {
  const stored: StoredToken = {
    externalAccountId: "page-main",
    token: { access_token: "main-token", secrets: { "page:page-2": "second-token" } },
  } as unknown as StoredToken;

  it("reads each due target with its own Page's token and files the answers", async () => {
    const rpc = vi.fn(async (name: string, args: Record<string, unknown>) => {
      if (name === "social_stats_due") {
        return {
          data: [
            {
              tenant_id: "t1",
              post_id: "p1",
              target: "acc-2:instagram",
              place: "instagram",
              account_id: "acc-2",
              media_id: "ig_9",
            },
            {
              tenant_id: "t1",
              post_id: "p2",
              target: "facebook",
              place: "facebook",
              account_id: null,
              media_id: "fb_9",
            },
            {
              tenant_id: "t2",
              post_id: "p3",
              target: "facebook",
              place: "facebook",
              account_id: null,
              media_id: "fb_x",
            },
          ],
          error: null,
        };
      }
      return { data: (args.p_rows as unknown[]).length, error: null };
    });
    const read = vi.fn(async (input: { mediaId: string; token: string; withInsights: boolean }) => {
      if (input.mediaId === "fb_9") throw new ProviderHttpError("Meta", 404, "{}");
      return { likes: 3 };
    });
    const filed = await readDuePostStats({
      admin: { rpc } as never,
      moduleOpen: async (tenant) => tenant === "t1",
      getToken: async () => stored,
      loadAccess: async () => ({
        scopes: ["instagram_manage_insights"],
        pages: new Map([["acc-2", "page-2"]]),
      }),
      read: read as never,
    });
    expect(filed).toBe(2);
    expect(read).toHaveBeenCalledWith({
      place: "instagram",
      mediaId: "ig_9",
      token: "second-token",
      withInsights: true,
    });
    expect(read).toHaveBeenCalledWith({
      place: "facebook",
      mediaId: "fb_9",
      token: "main-token",
      withInsights: false,
    });
    const fileCall = rpc.mock.calls.find(([name]) => name === "file_social_post_stats")!;
    expect(fileCall[1]).toEqual({
      p_tenant_id: "t1",
      p_rows: [
        { post_id: "p1", target: "acc-2:instagram", media_id: "ig_9", likes: 3 },
        {
          post_id: "p2",
          target: "facebook",
          media_id: "fb_9",
          error: "Meta no longer has this post (it may have been deleted)",
        },
      ],
    });
    // A workspace without Social is passed over.
    expect(rpc.mock.calls.filter(([name]) => name === "file_social_post_stats")).toHaveLength(1);
  });
});
