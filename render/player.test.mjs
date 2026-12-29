import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const page = {};
const file = join(dirname(fileURLToPath(import.meta.url)), "sources/unwell-archive/player.js");
new Function("self", readFileSync(file, "utf8"))(page);

describe("the recording clock", () => {
  it.each([
    [0, "0:00"],
    [7.9, "0:07"],
    [59.99, "0:59"],
    [60, "1:00"],
    [750, "12:30"],
    [3725, "1:02:05"],
    [-1, "0:00"],
  ])("reads %s seconds as %s", (seconds, words) => {
    expect(page.clockWords(seconds)).toBe(words);
  });
});
