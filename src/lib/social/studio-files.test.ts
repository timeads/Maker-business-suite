import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { MAX_VIDEO_BYTES } from "./asset-limits";
import { STUDIO_POLICY, hasStudio, studioFile } from "./studio-files";

/** The file an address is served from, as the route finds it. */
const found = (address: string) =>
  studioFile(address.split("/"))?.candidates.find((file) => existsSync(file));

describe("the studio's files", () => {
  it("serves its own pages, and the ones it shares with the render service", () => {
    expect(found("index.html")).toBe("render/studio/index.html");
    expect(found("loom/index.html")).toBe("render/studio/loom/index.html");
    expect(found("loom/dsp.js")).toBe("render/sources/mega-binaural-loom/dsp.js");
    expect(found("archive/stage.html")).toBe("render/studio/archive/stage.html");
    expect(found("archive/pictures/animal2-00.webp")).toBe(
      "render/sources/unwell-archive/pictures/animal2-00.webp",
    );
    expect(studioFile(["type", "fonts.json"])?.type).toMatch(/^application\/json/);
    expect(found("type/fonts.json")).toBe("render/studio/type/fonts.json");
    expect(studioFile(["archive", "pictures", "eye-00.webp"])?.picture).toBe(true);
  });

  it("serves nothing else", () => {
    for (const address of [
      "",
      "../../package.json",
      "archive/../../../.env.html",
      "archive/source.json",
      "studio.json",
      "archive/fonts.json",
      "account/account.js",
      "archive/.hidden.js",
      "a/b/c/d/e.js",
      "constructor/x.js",
      "archive\\..\\x.js",
      "apps/mp4-muxer-LICENSE.txt",
    ]) {
      expect(found(address), address).toBeUndefined();
    }
  });

  it("has every file its pages ask for", () => {
    const pages = ["index.html", "visuals/index.html", "loom/index.html"].concat(
      readdirSync("render/studio/apps").flatMap((f) => (f.endsWith(".html") ? [`apps/${f}`] : [])),
      ["index", "stage", "signals"].map((p) => `archive/${p}.html`),
      ["blooms", "systems", "words", "scenes", "blocks", "flash", "type"].map(
        (p) => `${p}/index.html`,
      ),
    );
    for (const page of pages) {
      const html = readFileSync(found(page)!, "utf8");
      const asked = html.matchAll(
        /(?:<script src|<link rel="stylesheet" href|\bsrc:|\.src=)\s*=?\s*["']([\w./-]+\.(?:js|css|html))["']/g,
      );
      for (const [, file] of asked) {
        const address = path.posix.join(path.posix.dirname(page), file);
        expect(found(address), `${page} asks for ${file}`).toBeDefined();
      }
      // Nobody else's code runs beside the signed-in app.
      expect(html, page).not.toMatch(/https:\/\/(?:cdn|unpkg|cdnjs)/);
    }
    expect(STUDIO_POLICY).not.toMatch(/script-src[^;]*https:/);
    expect(statSync("render/studio/bridge.js").size).toBeGreaterThan(1000);
  });

  it("is there only for a workspace with one of its apps on", () => {
    expect(hasStudio([])).toBe(false);
    expect(hasStudio([{ id: "someone-elses-app" }])).toBe(false);
    expect(hasStudio([{ id: "unwell-archive" }])).toBe(true);
  });
});

describe("the size beside the recording clock", () => {
  const page: { Film?: Film } = {};
  type Film = {
    LIMIT: number;
    guess: (film: { bytes: number; from: number; last: number }, now: number) => number | null;
    words: (bytes: number | null) => { text: string; state: string };
  };
  new Function("self", readFileSync("render/studio/film.js", "utf8"))(page);
  const film = page.Film!;
  const mb = 1024 * 1024;

  it("goes by the same limit as Assets", () => {
    expect(film.LIMIT).toBe(MAX_VIDEO_BYTES);
  });

  it("says nothing until there is something to go by, then keeps pace", () => {
    expect(film.guess({ bytes: 1200, from: 0, last: 3000 }, 4000)).toBeNull();
    expect(film.guess({ bytes: 4 * mb, from: 0, last: 4000 }, 5000)).toBe(5 * mb);
  });

  it("speaks up near the limit and past it", () => {
    expect(film.words(null)).toEqual({ text: "", state: "fine" });
    expect(film.words(3.44 * mb)).toEqual({ text: "3.4 of 50 MB", state: "fine" });
    expect(film.words(46 * mb)).toEqual({ text: "46 of 50 MB", state: "near" });
    expect(film.words(52 * mb)).toEqual({ text: "52 MB, over the 50 MB limit", state: "over" });
  });
});
