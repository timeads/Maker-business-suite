import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { countFlashes, GRID } from "./check.mjs";

/** A canvas that is one color all over, which is all a flash needs. */
function flat() {
  const canvas = { width: 2, height: 2, color: [0, 0, 0] };
  const pen = {
    globalAlpha: 1,
    drawImage: (from) => {
      canvas.color = canvas.color.map((v, i) =>
        Math.round(v + (from.color[i] - v) * pen.globalAlpha),
      );
    },
    getImageData: (x, y, w, h) => ({
      data: Uint8Array.from({ length: w * h * 4 }, (_, i) =>
        i % 4 === 3 ? 255 : canvas.color[i % 4],
      ),
    }),
  };
  canvas.getContext = () => pen;
  return canvas;
}
const page = {};
const file = join(dirname(fileURLToPath(import.meta.url)), "sources/unwell-archive/steady.js");
new Function("self", "document", readFileSync(file, "utf8"))(page, { createElement: flat });

/** What is shown, frame by frame, when `color(second)` is what was drawn. */
function shown(color, fps, seconds = 6) {
  const steady = page.Steady();
  const from = flat();
  return Array.from({ length: fps * seconds }, (_, f) => {
    from.color = color(f / fps);
    return steady.pass(from, 1 / fps).color;
  });
}
const film = (frames) => {
  const cells = GRID.w * GRID.h;
  const film = Buffer.alloc(frames.length * cells * 3);
  frames.forEach((color, f) => {
    for (let c = 0; c < cells; c++) film.set(color, (f * cells + c) * 3);
  });
  return film;
};
const strobe = (a, b, times) => (t) => (Math.floor(t * times * 2) % 2 ? a : b);

describe("the guard against flashing", () => {
  const cases = [
    ["black and white", [0, 0, 0], [255, 255, 255]],
    ["red and black", [255, 0, 0], [0, 0, 0]],
    ["red and blue", [255, 0, 0], [0, 0, 255]],
  ];
  for (const [name, a, b] of cases)
    for (const fps of [30, 60])
      for (const times of [4, 7, 10])
        it(`holds ${name}, ${times} a second at ${fps} frames, to three`, () => {
          const color = strobe(a, b, times);
          const raw = Array.from({ length: fps * 6 }, (_, f) => color(f / fps));
          expect(countFlashes(film(raw), fps)).toBeGreaterThan(3);
          expect(countFlashes(film(shown(color, fps)), fps)).toBeLessThanOrEqual(3);
        });

  it("leaves a picture that doesn't flash exactly as it was drawn", () => {
    const slow = (t) => [Math.round(128 + 100 * Math.sin(t)), 90, 200];
    const frames = shown(slow, 30);
    frames.forEach((color, f) => expect(color).toEqual(slow(f / 30)));
  });
});
