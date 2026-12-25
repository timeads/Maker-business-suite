import { describe, expect, it } from "vitest";
import {
  leanings,
  loadVideoResults,
  pickOpening,
  promise,
  timesByPost,
  weeklyNote,
  whatWorks,
  type AgedResult,
  type VideoResult,
} from "./learn";
import { VIDEO_SOURCES } from "./sources";

const [one, two] = VIDEO_SOURCES;
const aged = (postId: string, day2: object | null, day7: object | null = null, target = "a") =>
  ({ postId, target, day2, day7 }) as AgedResult;
const video = (n: number, times: number, more: Partial<VideoResult> = {}): VideoResult => ({
  postId: `p${n}`,
  source: one.id,
  preset: one.presets[0].id,
  scene: one.scenes[0].id,
  length: 15,
  opening: "curiosity",
  publishedAt: "2027-04-05T22:00:00Z",
  times,
  ...more,
});
const many = (count: number, times: number, more: Partial<VideoResult> = {}, from = 0) =>
  Array.from({ length: count }, (_, i) => video(from + i, times, more));

describe("against the account's own usual", () => {
  it("compares only at the same age, seven days before two", () => {
    const rows = [
      aged("p1", { views: 100 }, { views: 1000 }),
      aged("p2", { views: 100 }, { views: 1000 }),
      aged("p3", { views: 100 }, { views: 1000 }),
      aged("p4", { views: 100 }, { views: 1000 }),
      aged("p5", { views: 400 }),
      aged("p6", { views: 100 }, { views: 3000 }),
    ];
    const times = timesByPost(rows);
    expect(times.get("p1")).toBeCloseTo(1);
    // A young post isn't held against week-old ones.
    expect(times.get("p5")).toBeCloseTo(405 / 105);
    expect(times.get("p6")).toBeCloseTo(3005 / 1005);
  });

  it("has no usual before four posts, and keeps accounts apart", () => {
    expect(timesByPost([1, 2, 3].map((n) => aged(`p${n}`, { views: n }))).size).toBe(0);
    const big = [1, 2, 3, 4].map((n) => aged(`b${n}`, { views: 10_000 }, null, "big"));
    const small = [1, 2, 3, 4].map((n) => aged(`s${n}`, { views: 20 }, null, "small"));
    for (const times of timesByPost([...big, ...small]).values()) expect(times).toBeCloseTo(1);
  });

  it("counts views, saves and shares for more than likes, and tames one runaway", () => {
    const base = [1, 2, 3, 4, 5].map((n) => aged(`p${n}`, { views: 100, likes: 100 }));
    const times = timesByPost([
      ...base,
      aged("seen", { views: 300, likes: 100 }),
      aged("liked", { views: 100, likes: 300 }),
      aged("viral", { views: 9_000_000, likes: 9_000_000 }),
    ]);
    expect(times.get("seen")!).toBeGreaterThan(times.get("liked")!);
    expect(times.get("viral")!).toBeCloseTo(5);
    // One share against none is hardly a difference.
    const few = [0, 0, 0, 0, 1].map((shares, n) => aged(`p${n}`, { shares }));
    expect(timesByPost(few).get("p4")!).toBeLessThan(1.25);
  });
});

describe("what it leans toward", () => {
  const [a, b] = one.presets.map((p) => p.id);

  it("says nothing before eight videos, or from two of a kind", () => {
    expect(leanings(many(7, 3))).toBeNull();
    const l = leanings([...many(6, 1), ...many(2, 5, { preset: b, opening: "list" }, 6)])!;
    expect(l.sounds.has(`${one.id}/${b}`)).toBe(false);
    expect(l.openings.has("list")).toBe(false);
  });

  it("trusts many more than few, and doesn't credit a sound for its app", () => {
    const three = leanings([...many(3, 2), ...many(5, 1, { source: two.id }, 3)])!;
    const ten = leanings([...many(10, 2), ...many(5, 1, { source: two.id }, 10)])!;
    expect(ten.sources.get(one.id)!).toBeGreaterThan(three.sources.get(one.id)!);
    expect(three.sources.get(one.id)!).toBeGreaterThan(0);
    expect(three.sounds.get(`${one.id}/${a}`)!).toBeLessThan(three.sources.get(one.id)!);
    expect(promise(three, one.id, a, one.scenes[0].id)).toBeGreaterThan(0);
    expect(promise(three, "unknown", "x", "y")).toBe(0);
  });

  it("opens mostly with the best kind, unless none beats the usual", () => {
    const good = leanings([...many(4, 2, { opening: "list" }), ...many(4, 0.5, {}, 4)]);
    expect(pickOpening(1, good, () => 0.69)).toBe("list");
    expect(pickOpening(1, good, () => 0.7)).toBe("story");
    expect(pickOpening(1, leanings(many(8, 0.5)), () => 0)).toBe("story");
    expect(pickOpening(1, null, () => 0)).toBe("story");
  });
});

describe("in words", () => {
  const mixed = [
    ...many(4, 2, { opening: "list" }),
    ...many(4, 0.5, { source: two.id, preset: two.presets[0].id, scene: two.scenes[0].id }, 4),
  ];

  it("names what stands out, and nothing every video shares", () => {
    const works = whatWorks(mixed, "America/New_York");
    expect(works.better.map((f) => f.what)).toContain(one.name);
    expect(works.worse.map((f) => f.what)).toContain(two.name);
    const said = weeklyNote(works, true).join("\n");
    expect(said).toContain(`${one.name}: 2.0× the usual, over 4 videos`);
    expect(said).not.toMatch(/15-second|Monday/);
    expect(said).toContain("about 7 in 10");
  });

  it("doesn't pretend: too few, nothing standing out, or switched off", () => {
    expect(whatWorks(mixed.slice(0, 7), "UTC")).toEqual({ videos: 7, better: [], worse: [] });
    const flat = whatWorks(many(9, 1), "UTC");
    expect(weeklyNote(flat, true)).toContain("Nothing stands out yet.");
    expect(weeklyNote(whatWorks(mixed, "UTC"), false).at(-1)).toContain("switched off");
  });
});

describe("reading them", () => {
  const recipe = { preset: one.presets[0].id, scene: one.scenes[0].id, seed: 1 };
  const tables = {
    social_post_stats: [1, 2, 3, 4, 5].map((n) => ({
      post_id: `p${n}`,
      target: "a:instagram",
      place: "instagram",
      published_at: "2027-04-05T22:00:00Z",
      day2: { views: 100 * n },
      day7: null,
    })),
    social_posts: [1, 2, 3, 4, 5].map((n) => ({
      id: `p${n}`,
      brand_id: n === 5 ? "other" : n === 4 ? null : "main",
      caption: n === 2 ? "My own line" : "Listen",
      ai_draft: "Listen",
    })),
    reel_renders: [
      { post_id: "p1", source: one.id, recipe, length_s: 15, autopilot_run_id: "r1" },
      { post_id: "p2", source: one.id, recipe, length_s: 15, autopilot_run_id: "r2" },
      { post_id: "p3", source: null, recipe: null, length_s: 15, autopilot_run_id: null },
    ],
    social_autopilot_runs: [
      { id: "r1", opening: "list" },
      { id: "r2", opening: "list" },
    ],
  } as Record<string, Record<string, unknown>[]>;
  const select = (broken = "") =>
    ((table: string) => {
      let rows = tables[table];
      const query = {
        gte: () => query,
        order: () => query,
        in: (column: string, ids: unknown[]) => {
          rows = rows.filter((r) => ids.includes(r[column]));
          return query;
        },
        then: (done: (v: unknown) => unknown) =>
          done(table === broken ? { data: null, error: { message: "no" } } : { data: rows }),
      };
      return query;
    }) as never;
  const now = new Date("2027-04-20T12:00:00Z");

  it("joins a brand's videos to what they were made from, with every post as the usual", async () => {
    const videos = await loadVideoResults(select(), { id: "main", isDefault: true }, now);
    // The usual of 100, 200, 300 and 400 is 250; the other brand's 500 isn't in it.
    expect(videos).toMatchObject([
      { postId: "p1", source: one.id, opening: "list", times: expect.closeTo(105 / 255) },
      // Its first line was a person's own.
      { postId: "p2", opening: null, times: expect.closeTo(205 / 255) },
    ]);
    expect(await loadVideoResults(select(), { id: "main", isDefault: false }, now)).toEqual([]);
  });

  it("says so when it can't read", async () => {
    await expect(
      loadVideoResults(select("reel_renders"), { id: "main", isDefault: true }, now),
    ).rejects.toThrow("Could not read");
  });
});
