import { describe, expect, it } from "vitest";
import { CONFIG_REGISTRY } from "../../assistant/registry";
import {
  AUTOPILOT_KEY,
  autopilotFor,
  isPaused,
  nextMove,
  parseAutopilot,
  pickRecipe,
  type Made,
} from "./autopilot";
import type { Leanings } from "./learn";
import type { VideoSource } from "./sources";

const BRAND = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const now = new Date("2027-04-20T12:00:00Z");
const ago = (days: number) => new Date(now.getTime() - days * 86_400_000).toISOString();
const choice = (id: string) => ({ id, name: id });
const source = (id: string, more: Partial<VideoSource> = {}): VideoSource => ({
  id,
  name: id,
  about: "",
  looks: "x",
  presets: ["p1", "p2"].map(choice),
  scenes: ["s1", "s2"].map(choice),
  lengths: [15, 30],
  ...more,
});
const made = (src: string, preset: string, scene: string, days: number): Made => ({
  source: src,
  preset,
  scene,
  at: ago(days),
});

describe("the setting", () => {
  it("is off until someone switches it on, and suggests three a week", () => {
    expect(autopilotFor(parseAutopilot(null), BRAND)).toMatchObject({
      on: false,
      days: [1, 3, 5],
      sources: [],
    });
  });

  it("reads as off when it doesn't make sense", () => {
    const one = { brand_id: BRAND, on: true };
    for (const brands of [[one, one], [{ ...one, time: "25:00" }], [{ ...one, days: [7] }]]) {
      expect(parseAutopilot({ version: 1, brands }).brands).toEqual([]);
    }
  });

  it("isn't anything the assistant knows of", () => {
    expect(CONFIG_REGISTRY.some((e) => e.module === "social" && e.key === AUTOPILOT_KEY)).toBe(
      false,
    );
  });
});

describe("what to film next", () => {
  const pick = (sources: VideoSource[], past: Made[], random = () => 0, length = 15) =>
    pickRecipe(sources, past, length, now, random);

  it("gives each app its turn", () => {
    const all = [source("a"), source("b"), source("c")];
    const past = [made("a", "p1", "s1", 6), made("c", "p1", "s1", 4)];
    expect(pick(all, past)?.source).toBe("b");
    expect(pick(all, [...past, made("b", "p1", "s1", 2)])?.source).toBe("a");
  });

  it("never repeats a sound and scene from the last two weeks while there's another", () => {
    const past = [
      made("a", "p1", "s1", 1),
      made("a", "p1", "s2", 14),
      made("a", "p2", "s1", 16),
      made("a", "p2", "s2", 40),
    ];
    for (const r of [0, 0.3, 0.6, 0.999999]) {
      expect(pick([source("a")], past, () => r)).toMatchObject({ preset: "p2", scene: "s2" });
    }
    // All of them recent: the one made longest ago.
    past[3] = made("a", "p2", "s2", 3);
    expect(pick([source("a")], past)).toMatchObject({ preset: "p2", scene: "s1" });
  });

  it("prefers the sound that hasn't been heard for longest", () => {
    expect(pick([source("a")], [made("a", "p1", "s1", 1)])).toMatchObject({ preset: "p2" });
  });

  it("keeps to what the app offers, with a seed the maker takes", () => {
    const only30 = source("a", { lengths: [30] });
    expect(pick([only30], [])?.length).toBe(30);
    for (const r of [0, 0.5, 0.9999999999]) {
      const seed = pick([only30], [], () => r)!.seed;
      expect(Number.isInteger(seed) && seed >= 1 && seed <= 2147483646).toBe(true);
    }
    expect(pick([], [])).toBeNull();
  });
});

describe("leaning toward what works", () => {
  const all = [source("a"), source("b")];
  const learned = (more: Partial<Leanings> = {}): Leanings => ({
    sources: new Map(),
    sounds: new Map(),
    scenes: new Map(),
    openings: new Map(),
    ...more,
  });
  /** The first draw decides whether to follow; the rest settle ties. */
  const draws =
    (...values: number[]) =>
    () =>
      values.shift() ?? 0;
  const pick = (past: Made[], random: () => number, steer: Parameters<typeof pickRecipe>[5]) =>
    pickRecipe(all, past, 15, now, random, steer);

  it("follows 7 in 10 times, and takes turns the rest", () => {
    const steer = { learned: learned({ sounds: new Map([["b/p2", 0.5]]) }) };
    // It would be a's turn.
    const past = [made("b", "p1", "s1", 2)];
    expect(pick(past, draws(0.69), steer)).toMatchObject({ source: "b", preset: "p2" });
    expect(pick(past, draws(0.7), steer)?.source).toBe("a");
  });

  it("keeps off what did badly, but never repeats what did well too soon", () => {
    const bad = { learned: learned({ sources: new Map([["a", -0.5]]) }) };
    expect(pick([], draws(0), bad)?.source).toBe("b");
    const good = { learned: learned({ sounds: new Map([["b/p2", 0.5]]) }) };
    const past = [made("b", "p2", "s1", 3), made("b", "p2", "s2", 5)];
    const next = pick(past, draws(0), good)!;
    expect(`${next.source}/${next.preset}`).not.toBe("b/p2");
  });

  it("never films the same app three times running", () => {
    const steer = { learned: learned({ sources: new Map([["b", 1]]) }) };
    expect(pick([made("b", "p1", "s1", 2)], draws(0), steer)?.source).toBe("b");
    const past = [made("b", "p1", "s1", 2), made("b", "p2", "s1", 4)];
    expect(pick(past, draws(0), steer)?.source).toBe("a");
  });

  it("uses a pinned sound often and a banned one never", () => {
    const pinned = { often: ["b/p2"] };
    expect(pick([], draws(0.49), pinned)).toMatchObject({ source: "b", preset: "p2" });
    const never = ["a/p1", "a/p2", "b/p1"];
    for (const r of [0, 0.3, 0.6, 0.99]) {
      expect(pick([], () => r, { never, often: ["a/p1"] })).toMatchObject({
        source: "b",
        preset: "p2",
      });
    }
    expect(pick([], () => 0, { never: [...never, "b/p2"] })).toBeNull();
  });
});

describe("what to do about the checks", () => {
  const look = (
    state: "passed" | "failed" | "broken" | "none" | "waiting" | "changed",
    findings: { kind: "spelling" | "health_claim" | "broken_picture"; where: string }[] = [],
    problem = "",
  ) => ({ state, problem, findings: findings.map((f) => ({ ...f, what: `${f.kind}.` })) });
  const move = (
    review: ReturnType<typeof look>,
    tries = 1,
    repeat: { fix: "video" | "words" | "person"; text: string }[] = [],
    technical = true,
  ) => nextMove({ technical, review, repeat }, tries);

  it("is ready only when a look passed and nothing else stands against it", () => {
    expect(move(look("passed"))).toEqual({ do: "ready" });
    expect(move(look("passed"), 3)).toEqual({ do: "ready" });
    for (const state of ["failed", "broken", "none", "waiting", "changed"] as const) {
      expect(move(look(state)).do).not.toBe("ready");
      expect(move(look(state), 3).do).toBe("stop");
    }
    expect(move(look("passed"), 1, [], false).do).toBe("video");
  });

  it("writes again for the words, films again for the picture", () => {
    expect(move(look("failed", [{ kind: "spelling", where: "words" }]))).toEqual({
      do: "words",
      reason: "spelling.",
    });
    expect(move(look("failed", [{ kind: "health_claim", where: "words" }])).do).toBe("words");
    expect(move(look("failed", [{ kind: "health_claim", where: "S3" }])).do).toBe("video");
    const both = [
      { kind: "spelling" as const, where: "words" },
      { kind: "broken_picture" as const, where: "S1" },
    ];
    expect(move(look("failed", both))).toEqual({
      do: "video",
      reason: "spelling. broken_picture.",
    });
    expect(move(look("passed"), 1, [{ fix: "words", text: "Alike." }]).do).toBe("words");
    expect(move(look("passed"), 1, [{ fix: "video", text: "Same." }]).do).toBe("video");
  });

  it("asks once more when the look broke, and stops for what only a person can fix", () => {
    expect(move(look("broken", [], "Timed out."))).toEqual({ do: "look", reason: "Timed out." });
    expect(move(look("passed"), 1, [{ fix: "person", text: "No place." }])).toEqual({
      do: "stop",
      reason: "No place.",
    });
    expect(move(look("failed", [{ kind: "spelling", where: "words" }]), 3).do).toBe("stop");
  });
});

describe("pausing", () => {
  const run = (status: "ready" | "stuck" | "skipped", days: number, brand_id = BRAND) => ({
    brand_id,
    status,
    finished_at: ago(days),
  });
  it("is after two in a row that needed a person, until the setting is saved again", () => {
    expect(isPaused([run("stuck", 2)], BRAND, null)).toBe(false);
    expect(isPaused([run("stuck", 2), run("skipped", 3), run("stuck", 4)], BRAND, null)).toBe(true);
    expect(isPaused([run("stuck", 2), run("stuck", 4)], BRAND, ago(3))).toBe(false);
    expect(isPaused([run("ready", 1), run("stuck", 2), run("stuck", 4)], BRAND, null)).toBe(false);
    expect(isPaused([run("stuck", 2, "other"), run("stuck", 4)], BRAND, null)).toBe(false);
  });
});
