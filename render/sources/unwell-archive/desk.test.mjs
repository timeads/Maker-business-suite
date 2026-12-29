import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const here = import.meta.dirname;
const root = join(here, "../..");
const read = (file) => readFileSync(join(root, file), "utf8");
const run = (code, back) => new Function("self", "document", `${code}\n;return ${back}`);

/* enough of a page for a file that only adds its styles as it loads */
const page = { createElement: () => ({}), head: { append() {} } };
const Dyes = run(read("sources/unwell-archive/dyes.js"), "self.Dyes")({}, page);
const NEW = ["Persimmon", "Afterglow", "Glacier", "Rust", "Candy"];

/* the sets an engine writes down, read off its own file */
function setsIn(file, name) {
  const code = read(file);
  const from = code.indexOf(`const ${name} = {`);
  const text = code.slice(code.indexOf("{", from), code.indexOf("\n};", from) + 2);
  return new Function(`return ${text}`)();
}
const engines = {
  archive: ["sources/unwell-archive/archive.js", "PALETTES"],
  words: ["sources/unwell-words/engine.js", "PALETTES"],
  systems: ["sources/unwell-systems/engine.js", "PALETTES"],
  blooms: ["sources/unwell-blooms/engine.js", "PALETTES"],
  scenes: ["sources/unwell-scenes/engine.js", "PALETTES"],
  inks: ["sources/unwell-archive/guests.js", "INKS"],
  loud: ["sources/unwell-archive/guests.js", "LOUD"],
  cloth: ["sources/unwell-archive/guests.js", "CLOTH"],
};

describe("the stage's controls for a sound machine", () => {
  const pages = {
    equations: "studio/apps/equations.html",
    frequencies: "studio/apps/frequencies.html",
    critical: "studio/apps/critical.html",
    loom: "studio/loom/index.html",
  };
  const plans = run(read("sources/unwell-archive/desk.js"), "self.Desk.PLANS")({}, page);

  it("has a plan for each of the four, and nothing else", () => {
    expect(Object.keys(plans).sort()).toEqual(Object.keys(pages).sort());
  });

  it("names only parts its page really has", () => {
    for (const [id, file] of Object.entries(pages)) {
      const code = read(file);
      const asked = plans[id].flatMap((p) => [...(p.of ?? []), p.pad, p.slide, p.shown]);
      const ids = asked.filter(Boolean).flatMap((q) => q.match(/#[\w-]+/g));
      if (plans[id].some((p) => p.cloth)) ids.push("#rule", "#clock", "#lanes");
      expect(ids.length).toBeGreaterThan(4);
      for (const one of ids)
        expect(code, `${id} ${one}`).toMatch(new RegExp(`id="?${one.slice(1)}\\b`));
    }
  });

  it("can keep each one's settings with a scene and bring them back", () => {
    for (const file of Object.values(pages)) expect(read(file)).toMatch(/self\.kept ?= ?\{ ?get:/);
  });
});

describe("colors a person makes", () => {
  it("adds the same new sets to every engine, each with as many colors as it paints with", () => {
    for (const [kind, [file, name]] of Object.entries(engines)) {
      const sets = setsIn(file, name);
      expect(Object.keys(sets)).toEqual(expect.arrayContaining(NEW));
      const many = Dyes.KINDS[kind].names.length;
      for (const colors of Object.values(sets)) expect(colors).toHaveLength(many);
    }
  });

  it("carries a set made in one engine into every other", () => {
    for (const [kind, [file, name]] of Object.entries(engines)) {
      const pal = Dyes.write(kind, setsIn(file, name).Candy);
      for (const [other, [file2, name2]] of Object.entries(engines)) {
        const sets = setsIn(file2, name2);
        const listed = Object.keys(sets);
        const slots = Dyes.slots(sets, other, pal);
        expect(slots).toHaveLength(Dyes.KINDS[other].names.length);
        for (const color of slots) expect(color).toMatch(/^#[0-9a-f]{6}$/);
        if (other === kind) expect(slots).toEqual(setsIn(file, name).Candy);
        /* it can be looked up, but nothing that picks a set by chance finds it */
        expect(sets[pal]).toEqual(slots);
        expect(Object.keys(sets)).toEqual(listed);
      }
    }
  });

  it("refuses anything that isn't a set of colors", () => {
    for (const bad of [
      "own:archive:0b0a1c",
      "own:nowhere:0b0a1c.0b0a1c.0b0a1c.0b0a1c.0b0a1c",
      "own:archive:0b0a1c.0b0a1c.0b0a1c.0b0a1c.red",
      "own:constructor:0b0a1c",
      "own:inks:0b0a1c.0b0a1c.0b0a1c.0b0a1c:x",
      "constructor",
      "",
      null,
      7,
    ])
      expect(Dyes.known({}, "archive", bad)).toBe(false);
  });

  it("makes up colors that can be told apart from the ground", () => {
    let n = 7;
    const dice = () => (n = (n * 16807) % 2147483647) / 2147483647;
    for (const kind of Object.keys(engines))
      for (let i = 0; i < 60; i++) {
        const slots = Dyes.invent(kind, dice);
        expect(Dyes.read(Dyes.write(kind, slots))).toEqual({ kind, slots });
        const five = Dyes.KINDS[kind].five(slots);
        expect(Dyes.apart(five[0], five[4])).toBeGreaterThan(9);
        expect(Dyes.apart(five[0], five[1])).toBeGreaterThan(2);
      }
  });
});
