import { beforeEach, describe, expect, it, vi } from "vitest";
import { VIDEO_SOURCES } from "./sources";
import { drainVideoReviews, runReview, type ClaimedReview, type ReviewDeps } from "./review-worker";
import { inFlight } from "./worker";

const source = VIDEO_SOURCES[0];
const look: ClaimedReview = {
  id: "r1",
  tenant_id: "t1",
  post_id: "p1",
  brand_id: null,
  caption: "Night waves",
  captions: { tiktok: "short words" },
  storage_path: "t1/v.mp4",
  source: source.id,
  recipe: { preset: source.presets[0].id, scene: source.scenes[0].id, seed: 7 },
  length_s: 15,
  checks: { figures: { loudness: -14.1 } },
};

function fakeAdmin(claimed: ClaimedReview[] = []) {
  const calls: { name: string; args: Record<string, unknown> }[] = [];
  const admin = {
    rpc: vi.fn(async (name: string, args: Record<string, unknown>) => {
      calls.push({ name, args });
      return { data: name === "claim_social_video_reviews" ? claimed : null, error: null };
    }),
    storage: {
      from: () => ({
        createSignedUrl: async () => ({ data: { signedUrl: "https://files/x?token=s" } }),
      }),
    },
  };
  const finished = () =>
    calls.filter((c) => c.name === "finish_social_video_review").map((c) => c.args);
  return { admin: admin as never, calls, finished };
}

const answering = (status: number, body: unknown) =>
  vi.fn(async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;
const STILLS = { ok: true, stills: [{ at: 0, jpeg: "AAAA" }] };
const deps = (more: Partial<ReviewDeps> = {}): ReviewDeps => ({
  service: { url: "http://render", token: "t".repeat(24) },
  fetch: answering(200, STILLS),
  review: vi.fn(async () => ({
    verdict: { status: "passed" as const, findings: [] },
    tokens: 1000,
  })),
  context: async () => ({
    open: true,
    allowance: 100,
    brand: { name: "Alice", site: null },
    missed: [],
    accounts: {},
  }),
  ...more,
});

beforeEach(() => {
  inFlight.clear();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("taking a look", () => {
  it("writes down a pass, meters it, and touches nothing else", async () => {
    const { admin, calls, finished } = fakeAdmin();
    const d = deps();
    expect(await runReview(admin, look, d)).toBe("passed");
    expect(finished()).toEqual([
      { p_review_id: "r1", p_status: "passed", p_findings: [], p_problem: "" },
    ]);
    expect(calls.map((c) => c.name)).toEqual(["record_usage", "finish_social_video_review"]);
    expect(d.review).toHaveBeenCalledWith(
      expect.objectContaining({
        words: [
          { place: null, text: "Night waves" },
          { place: expect.any(String), text: "short words" },
        ],
      }),
    );
  });

  it("writes down what was found", async () => {
    const { admin, finished } = fakeAdmin();
    const findings = [{ kind: "spelling" as const, where: "words", what: "x" }];
    const review = async () => ({ verdict: { status: "failed" as const, findings }, tokens: 1 });
    expect(await runReview(admin, look, deps({ review }))).toBe("failed");
    expect(finished()[0]).toMatchObject({ p_status: "failed", p_findings: findings });
  });

  it("is never a pass when anything breaks, and says so without the link", async () => {
    const context = deps().context!;
    const broken: Partial<ReviewDeps>[] = [
      { fetch: answering(422, { ok: false }) },
      { fetch: answering(200, { ok: true, stills: [] }) },
      { review: async () => Promise.reject(new Error("timed out")) },
      { review: async () => ({ verdict: { status: "broken" }, tokens: 5 }) },
      { context: async (l) => ({ ...(await context(l)), allowance: 0 }) },
      { context: async (l) => ({ ...(await context(l)), open: false }) },
    ];
    for (const more of broken) {
      const { admin, finished } = fakeAdmin();
      expect(await runReview(admin, look, deps(more))).toBe("broken");
      expect(finished()).toHaveLength(1);
      expect(finished()[0]).toMatchObject({ p_status: "broken", p_findings: [] });
      expect(String(finished()[0].p_problem)).not.toBe("");
      expect(JSON.stringify(finished())).not.toContain("token=");
    }
    const outside = fakeAdmin();
    expect(await runReview(outside.admin, { ...look, storage_path: "t2/v.mp4" }, deps())).toBe(
      "broken",
    );
  });

  it("never asks Claude without allowance, and waits when the video maker is busy", async () => {
    const context = deps().context!;
    const review = vi.fn();
    const spent = async (l: ClaimedReview) => ({ ...(await context(l)), allowance: 0 });
    await runReview(fakeAdmin().admin, look, deps({ context: spent, review }));
    expect(review).not.toHaveBeenCalled();
    const { admin, finished } = fakeAdmin();
    expect(await runReview(admin, look, deps({ fetch: answering(409, {}) }))).toBe("queued");
    expect(finished()[0]).toMatchObject({ p_status: "queued" });
  });

  it("claims nothing without a video maker, someone to ask, or while one is in hand", async () => {
    const { admin, calls } = fakeAdmin([look]);
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    expect(await drainVideoReviews(admin, { ...deps(), service: null })).toBe(0);
    expect(await drainVideoReviews(admin, deps({ review: undefined }))).toBe(0);
    inFlight.add("a video");
    expect(await drainVideoReviews(admin, deps())).toBe(0);
    expect(calls).toEqual([]);
    inFlight.clear();
    expect(await drainVideoReviews(admin, deps())).toBe(1);
    vi.unstubAllEnvs();
  });
});
