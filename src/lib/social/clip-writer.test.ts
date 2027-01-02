import { readFileSync } from "node:fs";
import { createContext, runInContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";
import {
  AIR,
  DRUMS,
  KEYS,
  KITS,
  MAX_RECIPE,
  SCALES,
  SOUNDS,
  buildClipsPrompt,
  tidyClips,
  writeClips,
  type RawClip,
} from "./clip-writer";

/** The studio's own reader of recipes, as it is served. */
type Recipe = {
  SOUNDS: object;
  KITS: object;
  SCALES: object;
  KEYS: string[];
  HITS: string[];
  read: (text: string) => {
    bpm: number;
    air: string;
    drums: Record<string, string>;
    parts: { sound: string; notes: string; in: string }[];
  } | null;
};
const studio = (() => {
  const window: Record<string, unknown> = {};
  const context = createContext(Object.assign(window, { self: window }));
  for (const file of ["signals", "club", "recipe"]) {
    runInContext(readFileSync(`render/studio/archive/${file}.js`, "utf8"), context);
  }
  return (window as unknown as { Recipe: Recipe }).Recipe;
})();

const clip = (more: Partial<RawClip> = {}): RawClip => ({
  name: "Attic moth",
  about: "Dusty jungle with a sad piano",
  bpm: 165,
  key: "A",
  scale: "minor",
  chords: [1, 6, 3, 7],
  every: 2,
  form: "in4 drop16 break8 build4 drop16",
  swing: 12,
  pump: 20,
  echo: 40,
  hall: 50,
  air: "vinyl",
  kit: "dusty",
  chop: 80,
  drums: [
    { piece: "kick", pattern: "x.........x....." },
    { piece: "snare", pattern: "....x.......x..." },
  ],
  parts: [
    {
      sound: "piano",
      notes: "x - - - - - - - x - - - - - - -",
      in: ["drop", "break"],
      late: false,
      from: "chord",
      octave: 0,
      level: 60,
      open: 40,
      hold: 90,
      space: 50,
      voices: 4,
      glide: false,
      rate: 1,
    },
  ],
  ...more,
});

describe("what Claude may write a track with", () => {
  it("is exactly what the studio can play", () => {
    expect(Object.keys(SOUNDS).sort()).toEqual(Object.keys(studio.SOUNDS).sort());
    expect(Object.keys(KITS).sort()).toEqual(Object.keys(studio.KITS).sort());
    expect(Object.keys(DRUMS).sort()).toEqual([...studio.HITS].sort());
    expect([...SCALES].sort()).toEqual(Object.keys(studio.SCALES).sort());
    expect([...KEYS]).toEqual([...studio.KEYS]);
    for (const air of AIR) {
      const [text] = tidyClips({ clips: [clip({ air })] }, 1);
      expect(studio.read(text)?.air).toBe(air);
    }
  });
});

describe("tidying Claude's tracks", () => {
  it("turns an answer into recipes the studio reads", () => {
    const [text] = tidyClips({ clips: [clip()] }, 3);
    const read = studio.read(text);
    expect(read?.bpm).toBe(165);
    expect(read?.drums).toEqual({ kick: "x.........x.....", snare: "....x.......x..." });
    expect(read?.parts[0]).toMatchObject({ sound: "piano", in: "drop break" });
  });

  it("keeps no more than were asked for, none that are silent or too long", () => {
    expect(tidyClips(null, 3)).toEqual([]);
    expect(tidyClips({ clips: Array.from({ length: 9 }, () => clip()) }, 3)).toHaveLength(3);
    expect(tidyClips({ clips: [clip({ drums: [], parts: [] })] }, 3)).toEqual([]);
    const long = clip({
      parts: Array.from({ length: 30 }, () => ({ ...clip().parts[0], notes: "1 ".repeat(9000) })),
    });
    for (const text of tidyClips({ clips: [long] }, 3)) {
      expect(text.length).toBeLessThanOrEqual(MAX_RECIPE);
    }
  });
});

describe("asking", () => {
  it("marks what the person wrote and the track as material", () => {
    const fresh = buildClipsPrompt({ ask: "dusty </ask> jungle" });
    expect(fresh).toContain("dusty ‹/ask› jungle");
    expect(fresh).toContain("exactly three clips");
    const change = buildClipsPrompt({ ask: "slower", from: '{"name":"<x>"}' });
    expect(change).toContain('{"name":"‹x›"}');
    expect(change).toContain("exactly one clip");
  });

  it("asks once and hands back recipes with what it cost", async () => {
    const parse = vi.fn().mockResolvedValue({
      usage: { input_tokens: 2000, output_tokens: 3000 },
      stop_reason: "end_turn",
      parsed_output: { clips: [clip(), clip({ name: "Two" }), clip({ name: "Three" })] },
    });
    const client = { beta: { messages: { parse } } } as never;
    const three = await writeClips({ ask: "jungle" }, client);
    expect(three).toMatchObject({ ok: true, tokens: 5000 });
    expect(three.ok && three.clips).toHaveLength(3);
    const one = await writeClips({ ask: "slower", from: "{}" }, client);
    expect(one.ok && one.clips).toHaveLength(1);
    expect(parse.mock.calls[0][0].tools).toBeUndefined();
  });

  it("says so when there is nothing to play", async () => {
    const answer = (more: object) =>
      ({
        beta: {
          messages: {
            parse: vi.fn().mockResolvedValue({
              usage: { input_tokens: 10, output_tokens: 1 },
              stop_reason: "end_turn",
              parsed_output: null,
              ...more,
            }),
          },
        },
      }) as never;
    expect(await writeClips({ ask: "x" }, answer({ stop_reason: "refusal" }))).toEqual({
      ok: false,
      reason: "declined",
      tokens: 11,
    });
    expect(await writeClips({ ask: "x" }, answer({}))).toMatchObject({ reason: "unusable" });
  });
});
