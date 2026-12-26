import { afterEach, describe, expect, it, vi } from "vitest";
import { ReconnectRequiredError } from "../connections/types";
import { createTikTokClient, tiktokAuthorizeUrl } from "../tiktok/client";
import { readDueTikTokStats } from "./tiktok-stats";

afterEach(() => vi.unstubAllEnvs());

const due = (n: number, login = "l1") => ({
  tenant_id: "t1",
  post_id: `p${n}`,
  target: `a:tiktok`,
  login_id: login,
  media_id: `70000000000000000${10 + n}`,
});
function fakeAdmin(rows: object[]) {
  const filed: Record<string, unknown>[] = [];
  const admin = {
    rpc: async (name: string, args: { p_rows?: Record<string, unknown>[] }) => {
      if (name === "social_tiktok_stats_due") return { data: rows, error: null };
      filed.push(...args.p_rows!);
      return { data: args.p_rows!.length, error: null };
    },
  };
  return { admin: admin as never, filed };
}

describe("TikTok's numbers", () => {
  it("asks twenty at a time, and says why one has none", async () => {
    const { admin, filed } = fakeAdmin(Array.from({ length: 25 }, (_, n) => due(n)));
    const figures = vi.fn(
      async (_token: string, ids: string[]) =>
        new Map(ids.filter((id) => !id.endsWith("34")).map((id) => [id, { views: 9 }])),
    );
    const n = await readDueTikTokStats({
      admin,
      moduleOpen: async () => true,
      accessToken: async () => "token",
      figures,
    });
    expect(n).toBe(25);
    expect(figures.mock.calls.map(([, ids]) => ids.length)).toEqual([20, 5]);
    expect(filed[0]).toMatchObject({ post_id: "p0", views: 9 });
    expect(filed[24]).toMatchObject({ post_id: "p24", error: expect.stringMatching(/private/) });
  });

  it("notes a login that ran out, and carries on with the next", async () => {
    const { admin, filed } = fakeAdmin([due(1, "gone"), due(2)]);
    await readDueTikTokStats({
      admin,
      moduleOpen: async () => true,
      accessToken: async (_t, login) => {
        if (login === "gone") throw new ReconnectRequiredError("secret-token");
        return "token";
      },
      figures: async (_token, ids) => new Map([[ids[0], { views: 1 }]]),
    });
    expect(filed[0].error).toMatch(/connecting again/);
    expect(JSON.stringify(filed)).not.toContain("secret");
    expect(filed[1]).toMatchObject({ views: 1 });
  });

  it("keeps only whole counts for the videos asked about", async () => {
    const fetchImpl = vi.fn(
      async () =>
        new Response(
          `{"data":{"videos":[{"id":7000000000000000011,"view_count":12,"like_count":-1,"share_count":"3"},{"id":"9","view_count":5}]},"error":{"code":"ok"}}`,
        ),
    );
    const got = await createTikTokClient("t", { fetchImpl: fetchImpl as never }).videoFigures([
      "7000000000000000011",
    ]);
    expect([...got]).toEqual([
      [
        "7000000000000000011",
        { views: 12, likes: undefined, comments: undefined, shares: undefined },
      ],
    ]);
  });

  it("asks for the permission only once the app has it", () => {
    const scope = () =>
      new URL(
        tiktokAuthorizeUrl({
          clientKey: "k",
          redirectUri: "https://x",
          state: "s",
          codeVerifier: "v",
        }),
      ).searchParams.get("scope");
    vi.stubEnv("TIKTOK_VIDEO_STATS", "");
    expect(scope()).toBe("user.info.basic,video.publish");
    vi.stubEnv("TIKTOK_VIDEO_STATS", "true");
    expect(scope()).toBe("user.info.basic,video.publish,video.list");
  });
});
