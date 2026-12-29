import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const page = {};
const file = join(dirname(fileURLToPath(import.meta.url)), "sources/unwell-archive/take.js");
new Function("self", readFileSync(file, "utf8"))(page);
const T = page.Takes;

const clip = (secs, more = {}) => ({
  engine: "words",
  picture: { mix: "all", react: 50 },
  secs,
  ...more,
});
const film = (secs, more = {}) => T.fix({ clips: secs.map((s) => clip(s)), ...more });

describe("a film as data", () => {
  it("rebuilds whatever it is handed, field by field", () => {
    expect(T.fix(null).clips).toEqual([]);
    const f = T.fix({
      name: "x".repeat(200),
      shape: "round",
      clips: [
        clip(9999, { pic: "https://elsewhere.test/a.jpg", cut: "explode" }),
        { engine: 4 },
        clip(2, { over: { engine: "blooms", blend: "xor", amount: 400, picture: { a: {} } } }),
      ],
      words: [{ text: "Hello\u0000", ink: "url(x)", place: "sideways" }, { text: 3 }],
      extra: 1,
    });
    expect(f).toMatchObject({ shape: "tall", name: "x".repeat(60) });
    expect(f).not.toHaveProperty("extra");
    expect(f.clips.map((c) => [c.secs, c.pic, c.cut])).toEqual([
      [180, "", "cut"],
      [2, "", "cut"],
    ]);
    expect(f.clips[1].over).toEqual({
      engine: "blooms",
      picture: { auto: false },
      blend: "screen",
      amount: 100,
    });
    expect(f.words).toEqual([
      expect.objectContaining({ text: "Hello ", ink: "#ffffff", place: "low", at: 0, secs: 3 }),
    ]);
    expect(T.fix(JSON.parse(JSON.stringify(f)))).toEqual(f);
  });

  it("knows how long it is, with the end card, and what is up when", () => {
    const f = film([4, 3], { end: { on: true, secs: 2 } });
    expect([T.body(f), T.length(f)]).toEqual([7, 9]);
    expect([0, 3.99, 4, 8.9].map((t) => T.at(f, t))).toEqual([0, 0, 1, 1]);
  });

  it("splits a clip so that it still plays the same", () => {
    const f = T.fix({
      clips: [
        clip(6, {
          moves: [
            { t: 1, k: "p", key: "react", v: 80 },
            { t: 4, k: "p", key: "mix", v: "letters" },
            { t: 5, k: "bump" },
          ],
        }),
      ],
    });
    const s = T.split(f, 3);
    expect(s.clips.map((c) => c.secs)).toEqual([3, 3]);
    expect(T.length(s)).toBe(6);
    for (const t of [0, 0.9, 1, 2.9]) {
      expect(T.fold(s.clips[0], t)).toEqual(T.fold(f.clips[0], t));
    }
    for (const t of [3, 3.9, 4, 5.9]) {
      expect(T.fold(s.clips[1], t - 3)).toEqual(T.fold(f.clips[0], t));
    }
    expect(s.clips[1].moves.at(-1)).toMatchObject({ t: 2, k: "bump" });
    expect(T.split(f, 0.2)).toBe(f);
  });

  it("makes a film exactly as long as asked", () => {
    for (const secs of [[4, 3, 3], [1, 1, 1], [7.13, 0.5, 2.2, 9], [0.5]]) {
      for (const want of [15, 30, 60]) {
        expect(T.length(T.fit(film(secs), want))).toBe(want);
        const ended = film(secs, { end: { on: true, secs: 2.5 } });
        expect(T.length(T.fit(ended, want))).toBe(want);
      }
    }
    const f = film([1, 1, 1]);
    expect(T.fit(f, 1)).toBe(f);
  });

  it("keeps a played take's own time, so its sound still fits", () => {
    const f = film([4, 4, 4], { sound: { tape: "t1" } });
    expect(T.fit(f, 6).clips.map((c) => c.secs)).toEqual([4, 2]);
    expect(T.fit(f, 8.2).clips.map((c) => c.secs)).toEqual([4, 4.2]);
    expect(T.fit(f, 15).clips.map((c) => c.secs)).toEqual([4, 4, 7]);
  });

  it("puts cuts on the strong beats near them and stays as long as it was", () => {
    const f = film([4, 3, 3]);
    const beats = [
      { t: 3.7, power: 0.9 },
      { t: 4.1, power: 0.2 },
      { t: 6.9, power: 0.8 },
      { t: 9.8, power: 1 },
    ];
    const on = T.onBeats(f, beats);
    expect(T.starts(on)).toEqual([0, 3.7, 6.9]);
    expect(T.length(on)).toBe(10);
    expect(T.length(T.onBeats(film([0.5, 0.5, 0.5]), beats))).toBe(1.5);
    expect(T.onBeats(f, []).clips.map((c) => c.secs)).toEqual([4, 3, 3]);
  });

  it("never lets a way in take more than half of either clip", () => {
    const f = T.fix({ clips: [clip(1), clip(0.6, { cut: "fade" }), clip(5, { cut: "push" })] });
    expect([0, 1, 2].map((i) => T.into(f, i))).toEqual([0, 0.3, 0.3]);
  });
});

describe("a film written down while somebody plays", () => {
  const shot = (more = {}, engine = "words") => ({ engine, picture: { react: 50, ...more } });

  it("keeps what was changed and when, and a new clip for each new picture", () => {
    const n = T.notes();
    n.tick(0, shot());
    n.tick(1, shot({ react: 60 }));
    n.tick(1.03, shot({ react: 70 }));
    n.tick(2, shot({ react: 90 }));
    n.did(2.5, { k: "bump" });
    n.tick(3, shot({}, "blooms"));
    n.cut();
    n.tick(5, shot({ react: 20 }, "blooms"));
    const clips = n.done(7);
    expect(clips.map((c) => [c.engine, c.secs, c.cut])).toEqual([
      ["words", 3, "cut"],
      ["blooms", 2, "fade"],
      ["blooms", 2, "fade"],
    ]);
    expect(clips[0].moves).toEqual([
      { t: 1, k: "p", key: "react", v: 70 },
      { t: 2, k: "p", key: "react", v: 90 },
      { t: 2.5, k: "bump" },
    ]);
    const f = T.fix({ clips });
    expect(T.fold(f.clips[0], 1.5).picture.react).toBe(70);
    expect(T.length(f)).toBe(7);
  });

  it("drops a picture that was only up for a moment, without losing its time", () => {
    const n = T.notes();
    n.tick(0, shot());
    n.tick(2, shot({}, "blooms"));
    n.tick(2.2, shot({}, "systems"));
    const clips = n.done(5);
    expect(clips.map((c) => c.engine)).toEqual(["words", "systems"]);
    expect(clips.reduce((s, c) => s + c.secs, 0)).toBe(5);
  });

  it("keeps the recording a clip came from, through a split and a way in", () => {
    const seen = { id: "vabc", from: 1.5 };
    const f = T.fix({ clips: [clip(4, { seen }), clip(3, { cut: "fade" })] });
    expect(T.shown(f.clips[0])).toBe(true);
    const cut = T.split(f, 1.5);
    expect(cut.clips.map((c) => c.seen)).toEqual([seen, { id: "vabc", from: 3 }, undefined]);
    expect(T.runsOn(cut.clips[0], cut.clips[1])).toBe(true);
    // one recording runs straight on, whatever the way in says; anything else keeps it
    const [a, b, c] = cut.clips;
    const joined = { ...cut, clips: [a, { ...b, cut: "fade" }, c] };
    expect(T.into(joined, 1)).toBe(0);
    expect(T.into(joined, 2)).toBeGreaterThan(0);
    const off = T.change(f, f.clips[0].id, { seen: { ...seen, off: true } });
    expect(T.shown(T.fix(off).clips[0])).toBe(false);
    expect(
      T.fix({ clips: [clip(2, { seen: { id: "../x", from: 0 } })] }).clips[0],
    ).not.toHaveProperty("seen");
  });

  it("puts the logo where a person dropped it, never off the picture", () => {
    expect(film([2], { logo: { on: true, place: "free", x: 7, y: "a" } }).logo).toEqual({
      on: true,
      place: "free",
      size: 40,
      x: 1,
      y: 0.5,
    });
    expect(film([2], { logo: { on: true, place: "bl", x: 0.2, y: 0.2 } }).logo).not.toHaveProperty(
      "x",
    );
  });
});
