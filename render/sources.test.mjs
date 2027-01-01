import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, posix } from "node:path";
import { describe, expect, it } from "vitest";
import { checkFilm, joinArgs, loadSources } from "./sources.mjs";
import { studioPath } from "./studio-sync.mjs";

const HOST = "files.example.co";
const sources = loadSources();
const request = (more = {}) => ({
  source: "unwell-frequencies",
  preset: "night-bus",
  scene: "drop",
  length: 15,
  seed: 7,
  upload: { url: `https://${HOST}/storage/v1/object/upload/sign/social/t/v.mp4?token=x` },
  ...more,
});

/** The sound machines as the stage knows them. */
function guests() {
  const page = { Pictures: {} };
  new Function(
    "self",
    "Pictures",
    "matchMedia",
    readFileSync(studioPath("archive/guests.js"), "utf8"),
  )(page, page.Pictures, () => ({ matches: false }));
  return page.Pictures.MACHINES;
}

describe("the sources", () => {
  it("each have a page that reaches for nothing, and choices with names", () => {
    for (const [id, source] of Object.entries(sources)) {
      expect(id).toMatch(/^[a-z0-9-]{1,40}$/);
      const page = readFileSync(join(source.dir, "index.html"), "utf8");
      expect(page, id).toContain(source.film.global);
      expect(page, id).not.toMatch(/(?:src|href)\s*=\s*["']?https?:|url\(["']?https?:|@import/i);
      for (const file of page.matchAll(/(?:url\(|<script src=")([\w./-]+)[)"]/g)) {
        // Only there inside the owner's studio, and only asked for there.
        if (file[1] === "../bridge.js") continue;
        expect(existsSync(join(source.dir, file[1])), file[1]).toBe(true);
      }
      for (const choice of [...source.presets, ...source.scenes]) {
        expect(choice.id).toMatch(/^[a-z0-9-]{1,40}$/);
        expect(choice.name.length).toBeGreaterThan(0);
      }
      expect(source.lengths.every((n) => n === 15 || n === 30)).toBe(true);
    }
  });

  it("have a stage whose files are all here, and that asks nobody else for anything", () => {
    const page = readFileSync(studioPath("archive/stage.html"), "utf8");
    expect(page).not.toMatch(/(?:src|href)\s*=\s*["']?https?:|url\(["']?https?:|@import/i);
    const files = [...page.matchAll(/<(?:script src|link rel="stylesheet" href)="([\w./-]+)"/g)];
    expect(files.length).toBeGreaterThan(8);
    for (const [, file] of files)
      expect(studioPath(posix.join("archive", file)), file).toBeTruthy();
  });

  it("starts the stage with scenes the engines and sounds really have", () => {
    const read = (file) => readFileSync(studioPath(file), "utf8");
    const holder = {};
    new Function("self", read("archive/scenes.js"))(holder);
    const lead = {
      archive: "look",
      systems: "system",
      blooms: "shape",
      shaders: "piece",
      gradients: "piece",
      cutout: "family",
      papers: "way",
      dataworld: "world",
      blocks: "shape",
    };
    const signals = read("archive/signals.js");
    const tracks = read("archive/club.js") + read("archive/nights.js");
    const machines = guests();
    const engines = {
      archive: read("archive/archive.js"),
      systems: read("systems/engine.js"),
      blooms: read("blooms/engine.js"),
      shaders: read("shaders/engine.js"),
      gradients: read("shaders/engine.js"),
      cutout: read("cutout/engine.js"),
      papers: read("papers/engine.js"),
      dataworld: read("dataworld/engine.js"),
      blocks: read("blocks/engine.js"),
    };
    const blocks = read("blockwork/engine.js");
    expect(holder.SCENES.length).toBeGreaterThan(5);
    expect(new Set(holder.SCENES.map((s) => s.id)).size).toBe(holder.SCENES.length);
    for (const scene of holder.SCENES) {
      const sound = scene.sound.src.slice(4);
      expect(
        signals.includes(`${sound}: {`) || tracks.includes(`track('${sound}'`),
        `${scene.id}, ${sound}`,
      ).toBe(true);
      expect(scene.pic, scene.id).toMatch(/^data:image\/jpeg;base64,[\w+/=]+$/);
      const machine = machines[scene.engine];
      if (machine) {
        expect(Object.keys(machine.colors), scene.id).toContain(scene.picture.pal);
        for (const [key, [, of]] of Object.entries(machine.picks))
          expect(Object.keys(of), scene.id).toContain(scene.picture[key]);
        continue;
      }
      expect(engines[scene.engine], scene.id).toContain(`${scene.picture[lead[scene.engine]]}:`);
      expect(engines[scene.engine], scene.id).toMatch(new RegExp(`${scene.picture.pal}'?: \\[`));
      /* the blocks over the picture, and what lies on it */
      if (scene.bx) {
        expect(blocks, scene.id).toContain(`${scene.bx.paint}: '`);
        expect(blocks, scene.id).toContain(`${scene.bx.cut}: '`);
      }
      if (scene.over) expect(Object.keys(engines), scene.id).toContain(scene.over.engine);
      /* the shader or gradient over the picture, when a scene has one */
      if (scene.sx) {
        expect(engines.shaders, scene.id).toContain(`${scene.sx.piece}: { name:`);
        expect(engines.shaders, scene.id).toContain(`${scene.sx.how}: '`);
        expect(engines.shaders, scene.id).toMatch(new RegExp(`${scene.sx.pal}'?: \\[`));
      }
    }
  });

  it("borrows the four sound machines by names their own pages really have", () => {
    const stage = readFileSync(studioPath("archive/stage.html"), "utf8");
    const home = {};
    new Function("self", stage.match(/self\.STAGE_MACHINES = \{.*\};/)[0])(home);
    const machines = guests();
    expect(Object.keys(home.STAGE_MACHINES).sort()).toEqual(Object.keys(machines).sort());
    const page = Object.fromEntries(
      Object.entries(home.STAGE_MACHINES).map(([id, at]) => [
        id,
        readFileSync(studioPath(posix.join("archive", at)), "utf8"),
      ]),
    );
    for (const [id, whole] of Object.entries(page)) {
      // Google's fonts are the one thing the studio may ask for (`STUDIO_POLICY`).
      const text = whole.replace(/https:\/\/fonts\.(?:googleapis|gstatic)\.com/g, "");
      expect(text, id).toContain("self.guest=guest".replace("=", id === "loom" ? " = " : "="));
      expect(text, id).not.toMatch(/(?:src|href)\s*=\s*["']?https?:|url\(["']?https?:|@import/i);
      for (const [, file] of text.matchAll(/url\(([\w./-]+)\)/g))
        expect(
          studioPath(posix.join("archive", home.STAGE_MACHINES[id], "..", file)),
          file,
        ).toBeTruthy();
    }
    const names = (id, key) =>
      Object.keys(machines[id].picks[key][1]).filter((name) => name !== "none");
    for (const world of names("equations", "world"))
      expect(page.equations).toContain(`{ id:'${world}',`);
    for (const twist of names("equations", "twist"))
      expect(page.equations).toContain(`['${twist}','`);
    expect(page.frequencies).toContain(
      `const FORMS=[${names("frequencies", "form").map((form) => `'${form}'`)}]`,
    );
    for (const mood of names("frequencies", "mood"))
      expect(page.frequencies).toMatch(new RegExp(`const SCENES=\\{.*\\b${mood}:`));
    for (const world of names("critical", "world"))
      expect(page.critical).toContain(`\n'${world}':\``);
    expect(page.loom).toContain(
      `const SCENES = [${Object.values(machines.loom.picks.a[1])
        .map((name) => `'${name}'`)
        .join(", ")}]`,
    );
    for (const key of ["bx", "fin"])
      for (const name of names("loom", key)) expect(page.loom).toMatch(new RegExp(`\\b${name}: '`));
    const inks = { equations: 4, frequencies: 4, critical: 6, loom: 6 };
    const styles = readFileSync(studioPath("archive/signals.js"), "utf8");
    for (const [id, machine] of Object.entries(machines)) {
      for (const colors of Object.values(machine.colors)) {
        expect(colors).toHaveLength(inks[id]);
        for (const color of colors) expect(color).toMatch(/^#[0-9a-f]{6}$/);
      }
      for (const color of Object.values(machine.goes ?? {}))
        expect(Object.keys(machine.colors)).toContain(color);
      for (const sound of [...Object.values(machine.sound), machine.fits].filter(Boolean))
        expect(styles).toContain(`\n  ${sound}: { name: `);
    }
  });

  it("names presets its page really has", () => {
    const names = {
      "unwell-frequencies": (film) => `'${film.patch}':`,
      "unwell-equations": (film) => `{ id:'${film.world}',`,
      "mega-binaural-loom": (film) => `'${film.piece}': () =>`,
      "unwell-blooms": (film) => `\n  ${film.shape}:`,
      "unwell-archive": (film) => `${film.theme}: '`,
      "unwell-systems": (film) => `\n  ${film.palette}: [`,
      "unwell-words": (film) => `\n  ${film.palette}: [`,
      "unwell-scenes": (film) => `\n  ${film.palette}: [`,
    };
    expect(Object.keys(names).sort()).toEqual(Object.keys(sources).sort());
    for (const [id, name] of Object.entries(names)) {
      const file =
        {
          "unwell-blooms": "engine.js",
          "unwell-archive": "archive.js",
          "unwell-systems": "engine.js",
          "unwell-words": "engine.js",
          "unwell-scenes": "engine.js",
        }[id] ?? "index.html";
      const page = readFileSync(join(sources[id].dir, file), "utf8");
      for (const preset of sources[id].presets) expect(page).toContain(name(preset.film));
    }
  });

  it("names scenes the loom really has", () => {
    const source = sources["mega-binaural-loom"];
    const page = readFileSync(join(source.dir, "index.html"), "utf8");
    for (const scene of source.scenes) expect(page).toContain(`\n    ${scene.film.show}() {`);
  });

  it("names scenes and colors the blooms really have", () => {
    const source = sources["unwell-blooms"];
    const page = readFileSync(join(source.dir, "index.html"), "utf8");
    const engine = readFileSync(join(source.dir, "engine.js"), "utf8");
    for (const scene of source.scenes) expect(page).toContain(`\n    ${scene.film.show}(`);
    for (const preset of source.presets) expect(engine).toContain(`\n  ${preset.film.palette}: [`);
  });

  it("names looks and colors the archive really has", () => {
    const { dir, presets, scenes } = sources["unwell-archive"];
    const engine = readFileSync(join(dir, "archive.js"), "utf8");
    for (const { film } of scenes) {
      expect(engine).toContain(`\n  ${film.look}: { name: `);
      for (const preset of presets) expect(engine).toContain(`\n  ${preset.film[film.look]}: [`);
    }
  });

  it("credits every museum picture, and has a cut-out for every subject", () => {
    const { dir, presets } = sources["unwell-archive"];
    const page = {};
    for (const file of ["pictures.js", "archive.js"])
      new Function("self", readFileSync(join(dir, file), "utf8"))(page);
    const pictures = page.ARCHIVE_PICTURES;
    for (const p of pictures) {
      expect(existsSync(join(dir, "pictures", `${p.id}.webp`)), p.id).toBe(true);
      expect(p.title && p.museum && p.no, p.id).toBeTruthy();
      expect(p.record, p.id).toMatch(/^https?:\/\//);
    }
    expect(readdirSync(join(dir, "pictures"))).toHaveLength(pictures.length);
    expect(presets.map((p) => p.film.theme).sort()).toEqual(
      Object.keys(page.Archive.THEMES).sort(),
    );
    for (const { film } of presets) {
      const deal = (seed) => page.Archive.of(pictures, film.theme, seed).map((p) => p.id);
      const hand = deal(7);
      expect(hand.length).toBeLessThanOrEqual(36);
      expect(new Set(hand).size).toBe(hand.length);
      expect(deal(7)).toEqual(hand);
      expect(deal(8)).not.toEqual(hand);
      const cuts = pictures.filter((p) => hand.includes(p.id) && p.kind === "cut");
      expect(cuts.length, film.theme).toBeGreaterThanOrEqual(8);
      expect(pictures.some((p) => hand.includes(p.id) && p.kind === "pattern")).toBe(true);
    }
  });

  it("offers only what the words really have, and every card belongs to a mix", () => {
    const { dir, presets, scenes } = sources["unwell-words"];
    const page = { Steady: () => ({}), Ear: class {} };
    for (const file of [
      "../unwell-archive/pictures.js",
      "../unwell-archive/archive.js",
      "engine.js",
    ])
      new Function("self", readFileSync(join(dir, file), "utf8"))(page);
    const { Words, Archive } = page;
    const signals = readFileSync(join(dir, "../unwell-archive/signals.js"), "utf8");
    expect(scenes.map((s) => s.film.mix)).toEqual(Object.keys(Words.MIXES));
    for (const { film } of presets) {
      expect(Object.keys(Archive.THEMES)).toContain(film.theme);
      expect(signals).toContain(`\n  ${film.sound}: { name: `);
    }
    for (const [id, card] of Object.entries(Words.CARDS))
      for (const mix of card.of) expect(Object.keys(Words.MIXES), id).toContain(mix);
    for (const mix of ["letters", "pictures", "print"])
      expect(Object.values(Words.CARDS).filter((c) => c.of.includes(mix)).length).toBeGreaterThan(
        5,
      );
  });

  it("has every film loop with its outline, its record and its rights, and scenes it can put together", () => {
    const { dir, presets, scenes } = sources["unwell-scenes"];
    const page = { Ear: class {} };
    for (const file of [
      "../unwell-archive/pictures.js",
      "../unwell-archive/archive.js",
      "clips.js",
      "engine.js",
    ])
      new Function("self", readFileSync(join(dir, file), "utf8"))(page);
    const { Scenes, Archive, SCENE_CLIPS } = page;
    const wanted = [];
    for (const clip of SCENE_CLIPS) {
      wanted.push(`${clip.id}.webp`);
      expect(clip.id).toMatch(/^[\w-]+$/);
      expect(clip.title.length, clip.id).toBeGreaterThan(0);
      expect(clip.record, clip.id).toMatch(/^https:\/\//);
      expect(clip.rights, clip.id).toMatch(/^Public domain/);
      const outlined = clip.kind === "land" || clip.kind === "sea";
      if (outlined) {
        wanted.push(`${clip.id}-land.webp`);
        expect(clip.y, clip.id).toBeGreaterThan(0.05);
        expect(clip.y, clip.id).toBeLessThan(0.95);
      } else {
        expect(["sky", "stuff", "machine"], clip.id).toContain(clip.kind);
        expect(clip.y, clip.id).toBeUndefined();
      }
    }
    expect(readdirSync(join(dir, "clips")).sort()).toEqual(wanted.sort());
    expect(new Set(wanted).size).toBe(wanted.length);

    const signals = readFileSync(join(dir, "../unwell-archive/signals.js"), "utf8");
    expect(scenes.map((s) => s.film.mix)).toEqual(Object.keys(Scenes.MIXES));
    for (const { film } of presets) {
      expect(Object.keys(Archive.THEMES)).toContain(film.theme);
      expect(Object.keys(Scenes.PLACES)).toContain(film.place);
      expect(signals).toContain(`\n  ${film.sound}: { name: `);
    }
    for (const [id, world] of Object.entries(Scenes.WORLDS))
      for (const mix of world.of) expect(Object.keys(Scenes.MIXES), id).toContain(mix);
    for (const place of Object.keys(Scenes.PLACES)) {
      const hand = Scenes.of(SCENE_CLIPS, place, 7);
      expect(hand).toEqual(Scenes.of(SCENE_CLIPS, place, 7));
      expect(hand.filter((c) => c.y !== undefined)).toHaveLength(4);
      expect(hand.filter((c) => c.y === undefined)).toHaveLength(2);
      if (place !== "any")
        expect(hand.every((c) => c.y === undefined || c.kind === place)).toBe(true);
      // At sea too, every kind of scene has something it can be.
      const dry = hand.some((c) => c.kind === "land" && !c.wet);
      for (const mix of ["giants", "skies", "doors"])
        expect(
          Object.values(Scenes.WORLDS).filter((w) => w.of.includes(mix) && (dry || !w.dry)).length,
        ).toBeGreaterThan(2);
    }
  });

  it("takes a word as a person types it, on one line and not too long", () => {
    const page = { Steady: () => ({}), Ear: class {} };
    const dir = sources["unwell-words"].dir;
    new Function("self", readFileSync(join(dir, "engine.js"), "utf8"))(page);
    const { tidy, any, RANDOM } = page.Words;
    expect(tidy("  slow\n\tbloom ")).toBe("slow bloom");
    expect(tidy("é".repeat(40))).toHaveLength(24);
    expect(tidy(" \u0000 ")).toBe("");
    expect(tidy(null)).toBe("");
    expect(RANDOM.every((w) => tidy(w) === w)).toBe(true);
    expect(any(() => 0.9999)).toBe(RANDOM.at(-1));
  });

  it("offers only what the systems really have, and rules that fill a board the same way twice", () => {
    const { dir, presets, scenes } = sources["unwell-systems"];
    const page = {};
    new Function("self", readFileSync(join(dir, "engine.js"), "utf8"))(page);
    const { SYSTEMS, RULES } = page.Systems;
    expect(scenes.map((s) => s.film.system)).toEqual(Object.keys(SYSTEMS));
    for (const { film } of presets) {
      for (const [id, system] of Object.entries(SYSTEMS)) {
        expect(system.sounds[film.sound]).toBeTruthy();
        for (const [key, value] of Object.entries(film[id])) {
          if (system.knobs[key]) expect(value >= 0 && value <= 1, key).toBe(true);
          else expect(system.choices[key].of[value], `${id} ${key}`).toBeTruthy();
        }
      }
    }
    expect(Object.keys(RULES)).toEqual(Object.keys(SYSTEMS.two.choices.rule.of));
    for (const [id, rule] of Object.entries(RULES)) {
      const play = () => {
        let n = 5;
        const r = () => (n = (n * 48271) % 2147483647) / 2147483647;
        r.int = (k) => Math.floor(r() * k);
        r.sign = () => (r() < 0.5 ? -1 : 1);
        r.pick = (list) => list[r.int(list.length)];
        let board = Uint8Array.from({ length: 24 * 42 }, () => (r() < 0.5 ? 1 : 0));
        let other = new Uint8Array(board.length);
        const state = { code: 30, kick: 1 };
        for (let i = 0; i < 20; i++) {
          rule(board, other, 24, 42, r, 0, state);
          [board, other] = [other, board];
        }
        return [...board];
      };
      const once = play();
      expect(once, id).toEqual(play());
      expect(new Set(once), id).toEqual(new Set([0, 1]));
    }
  });

  it("makes the same archive sound from the same seed, and never too loud", () => {
    const page = {};
    const code = readFileSync(join(sources["unwell-archive"].dir, "signals.js"), "utf8");
    new Function("self", code)(page);
    for (const style of Object.keys(page.Signals.STYLES)) {
      const play = (seed) => {
        const engine = page.Signals({ style, seed, rate: 8000 });
        for (const effect of Object.keys(page.Signals.FX)) engine.fx(effect);
        return [...engine.next(12000)[0], ...engine.next(12000)[1]];
      };
      const once = play(7);
      expect(once, style).toEqual(play(7));
      expect(once, style).not.toEqual(play(8));
      expect(once.every((x) => Math.abs(x) < 1)).toBe(true);
      expect(once.some((x) => Math.abs(x) > 0.05)).toBe(true);
    }
  });

  it("say nothing about health where the words can reach a caption", () => {
    const claims = /sleep|focus|anxi|stress|heal|calm|relax|medit|brain|mood|therap|cure/i;
    for (const { name, about, looks, presets, scenes } of Object.values(sources)) {
      const words = [name, about, looks, ...[...presets, ...scenes].map((c) => c.name)].join(" ");
      expect(words).not.toMatch(claims);
    }
  });
});

describe("what a request to film may say", () => {
  it("turns ids into what the page is told", () => {
    const job = checkFilm(request(), HOST, sources);
    expect(job).toMatchObject({ global: "UNWELL_FILM", seconds: 15, sampleRate: 44100 });
    expect(job.film).toMatchObject({ seed: 7, seconds: 15, w: 1080, h: 1920, fps: 30 });
    expect(job.film.patch).toBe("Night bus");
  });

  it("takes only the choices listed, and only our storage", () => {
    for (const wrong of [
      { source: "../../etc" },
      { source: "__proto__" },
      { preset: "other" },
      { scene: "other" },
      { length: 60 },
      { seed: 1.5 },
      { seed: 0 },
      { seed: "7" },
      { upload: { url: "https://elsewhere.example/x" } },
      { upload: undefined },
    ]) {
      expect(() => checkFilm(request(wrong), HOST, sources), JSON.stringify(wrong)).toThrow(
        "bad_request",
      );
    }
    expect(() => checkFilm(null, HOST, sources)).toThrow("bad_request");
  });

  it("cuts the sound to the picture's length", () => {
    const args = joinArgs({
      video: "v.mp4",
      sound: "s.pcm",
      sampleRate: 44100,
      seconds: 15,
      gain: -4.6,
      out: "o.mp4",
    });
    expect(args.join(" ")).toContain("volume=-4.6dB,atrim=duration=15,afade=t=out:st=14.5:d=0.5");
  });
});
