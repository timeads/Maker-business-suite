import { describe, expect, it } from "vitest";
import {
  GRID,
  clippedShare,
  countFlashes,
  gainFor,
  loudnessArgs,
  measureArgs,
  overBy,
  problemsIn,
  readLoudness,
  readMeasures,
  readProbe,
} from "./check.mjs";

const CELLS = GRID.w * GRID.h;
/** Frames of one flat colour each, over the first `share` of the picture (the rest black). */
const frames = (colours, share = 1) => {
  const out = new Uint8Array(colours.length * CELLS * 3);
  colours.forEach((rgb, f) => {
    for (let c = 0; c < CELLS * share; c++) out.set(rgb, (f * CELLS + c) * 3);
  });
  return out;
};
const DARK = [0, 0, 0];
const LIGHT = [200, 200, 200];
/** `times` flashes in one second at 30 frames a second. */
const flashing = (times, a = DARK, b = LIGHT) =>
  Array.from({ length: 30 }, (_, f) => (Math.floor((f * times * 2) / 30) % 2 ? b : a));

describe("what ffmpeg is asked", () => {
  it("uses nothing newer than the service's own ffmpeg, 5.1", () => {
    const asked = [...measureArgs("v.mp4"), ...loudnessArgs("s.pcm", 44100)].join(" ");
    expect(asked).toContain("framelog=verbose");
    expect(asked).not.toContain("framelog=quiet");
  });
});

describe("flashing", () => {
  it("counts pairs of opposing changes in any one second", () => {
    expect(countFlashes(frames(flashing(3)), 30)).toBeLessThanOrEqual(3);
    expect(countFlashes(frames(flashing(6)), 30)).toBeGreaterThan(3);
    expect(countFlashes(frames(Array(30).fill(LIGHT)), 30)).toBe(0);
  });

  it("finds a burst anywhere, not only at a whole second", () => {
    const calm = Array(17).fill(DARK);
    expect(countFlashes(frames([...calm, ...flashing(6), ...calm]), 30)).toBeGreaterThan(3);
  });

  it("leaves small patches, faint changes and slow ones alone", () => {
    expect(countFlashes(frames(flashing(6), 0.2), 30)).toBe(0);
    expect(countFlashes(frames(flashing(6, [100, 100, 100], [115, 115, 115])), 30)).toBe(0);
    const slow = Array.from({ length: 90 }, (_, f) => (Math.floor(f / 30) % 2 ? LIGHT : DARK));
    expect(countFlashes(frames(slow), 30)).toBeLessThanOrEqual(1);
  });

  it("counts flashing to saturated red that hardly changes in brightness", () => {
    expect(countFlashes(frames(flashing(6, [60, 0, 0], [140, 0, 0])), 30)).toBeGreaterThan(3);
  });
});

describe("the sound", () => {
  const summary = (i, peak) =>
    `[Parsed_ebur128_0 @ 0x1] Summary:\n\n  Integrated loudness:\n    I:         ${i} LUFS\n    Threshold: -30.0 LUFS\n\n  True peak:\n    Peak:       ${peak} dBFS\n`;

  it("reads loudness and peak, and silence as neither", () => {
    expect(readLoudness(summary("-9.4", "0.3"))).toEqual({ loudness: -9.4, peak: 0.3 });
    expect(readLoudness(summary("-70.0", "-inf"))).toEqual({ loudness: -70, peak: -Infinity });
    expect(readLoudness("nothing").loudness).toBeNaN();
  });

  it("evens it out without going over the peak or shouting up silence", () => {
    expect(gainFor({ loudness: -9.4, peak: 0.3 })).toBe(-4.6);
    expect(gainFor({ loudness: -20, peak: -3 })).toBe(1.5);
    expect(gainFor({ loudness: -70, peak: -Infinity })).toBe(0);
  });

  it("turns down what encoding pushed past full scale, and only that", () => {
    expect(overBy(1.7)).toBe(3.2);
    expect(overBy(-0.7)).toBe(0);
    expect(overBy(NaN)).toBe(0);
  });

  it("finds samples stuck at full scale, per side", () => {
    expect(clippedShare(new Int16Array(100))).toBe(0);
    const loud = new Int16Array(100);
    for (let i = 0; i < 20; i += 2) loud[i] = 32767;
    expect(clippedShare(loud)).toBe(0.1);
    const single = new Int16Array(100);
    single[4] = 32767;
    expect(clippedShare(single)).toBe(0);
  });
});

describe("the verdict", () => {
  const want = { seconds: 15, fps: 30, width: 1080, height: 1920 };
  const good = {
    frames: 450,
    width: 1080,
    height: 1920,
    videoSeconds: 15,
    audioSeconds: 15.02,
    bytes: 9e6,
    black: 0,
    frozen: 0,
    silent: 0,
    loudness: -14,
    peak: -1.2,
    clipped: 0,
    flashes: 2,
    pageErrors: 0,
  };

  it("passes a good video", () => {
    expect(problemsIn(good, want)).toEqual([]);
  });

  it("names each fault", () => {
    const fault = (change) => problemsIn({ ...good, ...change }, want);
    expect(fault({ frames: 449 })).toEqual(["unfinished"]);
    expect(fault({ width: 1920 })).toEqual(["shape"]);
    expect(fault({ videoSeconds: 14, audioSeconds: 14 })).toEqual(["length"]);
    expect(fault({ bytes: 60 * 1024 * 1024 })).toEqual(["weight"]);
    expect(fault({ audioSeconds: 12 })).toEqual(["out_of_step"]);
    expect(fault({ black: 1 })).toEqual(["black"]);
    expect(fault({ frozen: 1 })).toEqual(["frozen"]);
    expect(fault({ silent: 1 })).toEqual(["silent"]);
    expect(fault({ loudness: -34 })).toEqual(["quiet"]);
    expect(fault({ peak: 0.4 })).toEqual(["clipped"]);
    expect(fault({ clipped: 0.02 })).toEqual(["clipped"]);
    expect(fault({ flashes: 4 })).toEqual(["flashing"]);
    expect(fault({ pageErrors: 1 })).toEqual(["app_error"]);
  });

  it("fails whatever couldn't be measured", () => {
    for (const key of Object.keys(good)) {
      expect(problemsIn({ ...good, [key]: NaN }, want), key).not.toEqual([]);
      expect(problemsIn({ ...good, [key]: undefined }, want), key).not.toEqual([]);
    }
    expect(problemsIn(readProbe({}), want)).toContain("shape");
  });

  it("reads the filters' findings", () => {
    const said =
      "[blackdetect @ 0x1] black_start:0 black_end:2 black_duration:2\nlavfi.freezedetect.freeze_start: 3\n[silencedetect @ 0x2] silence_start: 1.5\nSummary:\n I: -20.0 LUFS\n Peak: -3.0 dBFS";
    const read = readMeasures(said, frames([DARK, DARK]), 30);
    expect(read).toEqual({
      frames: 2,
      black: 1,
      frozen: 1,
      silent: 1,
      loudness: -20,
      peak: -3,
      flashes: 0,
    });
  });
});
