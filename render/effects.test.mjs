import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const here = join(dirname(fileURLToPath(import.meta.url)), "sources/unwell-archive");
const page = {};
new Function("self", readFileSync(join(here, "feedback.js"), "utf8"))(page);
for (const name of ["glitch", "redraw", "take"]) {
  new Function("self", "Feedback", readFileSync(join(here, `${name}.js`), "utf8"))(
    page,
    page.Feedback,
  );
}
const { Feedback, Glitch, Redraw, Takes } = page;

describe.each([
  ["feedback", Feedback],
  ["glitch", Glitch],
  ["redraw", Redraw],
])("the %s settings", (_, effect) => {
  it("start switched off, and come back whole from anything", () => {
    for (const junk of [null, undefined, 7, "x", [], { on: "yes", strength: NaN, pf0: "nope" }]) {
      expect(effect.fix(junk)).toEqual(effect.START);
    }
    expect(effect.fix({ on: true, strength: 900, extra: 1 })).toEqual({
      ...effect.START,
      on: true,
      strength: 100,
    });
  });

  it("keep every way to begin, and every surprise, as it was", () => {
    for (const { fx } of Object.values(effect.PRESETS)) expect(effect.fix(fx)).toEqual(fx);
    let n = 5;
    const roll = () => (n = (n * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < 200; i++) {
      const fx = effect.surprise(roll);
      expect(effect.fix(fx)).toEqual(fx);
    }
  });

  it("fit in a film's clip, which holds sixty settings", () => {
    expect(Object.keys(effect.START).length + 1).toBeLessThanOrEqual(60);
  });
});

it("a take remembers an effect switched on and changed in the middle", () => {
  const notes = Takes.notes();
  const shot = (gx, dx) => ({ engine: "systems", picture: { seed: 1 }, over: null, gx, dx });
  const glitch = Glitch.PRESETS.signal.fx;
  const redraw = Redraw.PRESETS.hair.fx;
  notes.tick(0, shot({ ...glitch, on: false }, { ...redraw, on: false }));
  notes.tick(1, shot(glitch, { ...redraw, on: false }));
  notes.tick(2, shot({ ...glitch, slice: 77 }, redraw));
  const film = Takes.fix(JSON.parse(JSON.stringify({ clips: notes.done(3) })));
  const at = (t) => Takes.fold(film.clips[0], t);
  expect([at(0.5).gx.on, at(1.5).gx.on, at(2.5).gx.slice]).toEqual([false, true, 77]);
  expect([at(1.5).dx.on, at(2.5).dx.on]).toEqual([false, true]);
  expect(Glitch.fix(at(1.5).gx)).toEqual(glitch);
});
