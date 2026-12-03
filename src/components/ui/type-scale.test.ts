import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * The type scale holds: nothing in the app smaller than 11px (`text-tiny`),
 * and no new one-off sizes (`text-[13px]`): reach for a named size in
 * globals.css (headline, title, title-sm, body, read, label, meta, tiny,
 * figure) instead. The rail's count bubbles and the email and slide
 * builders' own chrome keep their small house sizes.
 */

const SRC = join(__dirname, "..", "..");
const SMALL_ALLOWED = [
  "components/shell/",
  "components/email-builder/",
  "components/slides/",
  "app/admin/layout.tsx",
];
/** One-off sizes in the code today. Lower it as they move to named sizes; never raise it. */
const ARBITRARY_CEILING = 122;

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return files(path);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

const sources = files(SRC).map((path) => ({
  path: relative(SRC, path).split("\\").join("/"),
  text: readFileSync(path, "utf8"),
}));

describe("type scale", () => {
  it("has no text under 11px outside the rail and the builders", () => {
    const tooSmall = sources.flatMap(({ path, text }) => {
      if (SMALL_ALLOWED.some((allowed) => path.startsWith(allowed))) return [];
      return [...text.matchAll(/text-\[(\d+(?:\.\d+)?)px\]/g)]
        .filter((match) => Number(match[1]) < 11)
        .map((match) => `${path}: ${match[0]}`);
    });
    expect(tooSmall).toEqual([]);
  });

  it("adds no new one-off text sizes", () => {
    const count = sources.reduce(
      (sum, { text }) => sum + [...text.matchAll(/text-\[\d+(?:\.\d+)?px\]/g)].length,
      0,
    );
    expect(count).toBeLessThanOrEqual(ARBITRARY_CEILING);
  });
});
