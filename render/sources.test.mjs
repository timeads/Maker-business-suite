import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { checkFilm, joinArgs, loadSources } from "./sources.mjs";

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

describe("the sources", () => {
  it("each have a page that reaches for nothing, and choices with names", () => {
    for (const [id, source] of Object.entries(sources)) {
      expect(id).toMatch(/^[a-z0-9-]{1,40}$/);
      const page = readFileSync(join(source.dir, "index.html"), "utf8");
      expect(page, id).toContain(source.film.global);
      expect(page, id).not.toMatch(/(?:src|href)\s*=\s*["']?https?:|url\(["']?https?:|@import/i);
      for (const file of page.matchAll(/url\(([\w.-]+)\)/g)) {
        expect(existsSync(join(source.dir, file[1])), file[1]).toBe(true);
      }
      for (const choice of [...source.presets, ...source.scenes]) {
        expect(choice.id).toMatch(/^[a-z0-9-]{1,40}$/);
        expect(choice.name.length).toBeGreaterThan(0);
      }
      expect(source.lengths.every((n) => n === 15 || n === 30)).toBe(true);
    }
  });

  it("names presets its page really has", () => {
    const source = sources["unwell-frequencies"];
    const page = readFileSync(join(source.dir, "index.html"), "utf8");
    for (const preset of source.presets) expect(page).toContain(`'${preset.film.patch}':`);
  });
});

describe("what a request to film may say", () => {
  it("turns ids into what the page is told", () => {
    const job = checkFilm(request(), HOST, sources);
    expect(job).toMatchObject({ global: "UNWELL_FILM", seconds: 15, sampleRate: 44100 });
    expect(job.film).toMatchObject({ seed: 7, w: 1080, h: 1920, fps: 30, patch: "Night bus" });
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
