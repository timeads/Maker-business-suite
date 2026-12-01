import { describe, expect, it } from "vitest";
import {
  answerFailure,
  checkFetched,
  failureWords,
  matchPickedFiles,
  nextBatch,
  pickable,
  pickableIds,
  retryFailed,
  sizeWords,
  sniffType,
  takenWords,
  tally,
  type Status,
} from "./run";

const bytes = (...values: number[]) => new Uint8Array(values);
const ascii = (text: string) => new Uint8Array([...text].map((c) => c.charCodeAt(0)));
const JPEG = bytes(0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0);
const PNG = bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0);
const MP4 = new Uint8Array([0, 0, 0, 0x20, ...ascii("ftypisom")]);
const MOV = new Uint8Array([0, 0, 0, 0x14, ...ascii("ftypqt  ")]);

describe("sniffType", () => {
  it("tells the kinds the library takes from their first bytes", () => {
    expect(sniffType(JPEG)).toBe("image/jpeg");
    expect(sniffType(PNG)).toBe("image/png");
    expect(sniffType(MP4)).toBe("video/mp4");
    expect(sniffType(MOV)).toBe("video/quicktime");
    expect(sniffType(ascii("GIF89a......"))).toBeNull();
    expect(sniffType(ascii("<html><body>"))).toBeNull();
    expect(sniffType(bytes())).toBeNull();
  });
});

describe("checkFetched", () => {
  it("passes a file that is what the list said, within its limit", () => {
    expect(checkFetched("image", JPEG, 1000)).toEqual({ type: "image/jpeg" });
    expect(checkFetched("video", MOV, 49 * 1024 * 1024)).toEqual({ type: "video/quicktime" });
  });
  it("says why a file can't be used", () => {
    expect(checkFetched("image", ascii("<!doctype html"), 100)).toEqual({
      failure: { why: "type" },
    });
    expect(checkFetched("image", MP4, 100)).toEqual({ failure: { why: "kind" } });
    expect(checkFetched("image", PNG, 9 * 1024 * 1024)).toEqual({
      failure: { why: "size", bytes: 9 * 1024 * 1024 },
    });
  });
});

describe("failures", () => {
  it("reads an answer's status", () => {
    expect(answerFailure(200)).toBeNull();
    expect(answerFailure(404)).toEqual({ why: "gone" });
    expect(answerFailure(403)).toEqual({ why: "status", status: 403 });
  });
  it("offers picking from the computer only where the address was the trouble", () => {
    expect(pickable({ why: "blocked" })).toBe(true);
    expect(pickable({ why: "gone" })).toBe(true);
    expect(pickable({ why: "type" })).toBe(false);
    expect(pickable({ why: "not_filed" })).toBe(false);
  });
  it("puts each failure in plain words", () => {
    expect(failureWords({ why: "blocked" }, "image")).toMatch(/share its files/);
    expect(failureWords({ why: "size", bytes: 60 * 1024 * 1024 }, "video")).toMatch(/50 MB/);
  });
});

describe("the run's bookkeeping", () => {
  const statuses = new Map<string, Status>([
    ["a", { state: "done", taken: "photo" }],
    ["b", { state: "waiting" }],
    ["c", { state: "failed", failure: { why: "blocked" } }],
    ["d", { state: "waiting" }],
    ["e", { state: "failed", failure: { why: "type" } }],
    ["f", { state: "already" }],
    ["g", { state: "waiting" }],
  ]);
  const order = ["a", "b", "c", "d", "e", "f", "g"];

  it("takes the next waiting files in order, a few at a time", () => {
    expect(nextBatch(order, statuses, 2)).toEqual(["b", "d"]);
    expect(nextBatch(order, statuses, 4)).toEqual(["b", "d", "g"]);
    expect(nextBatch(order, new Map(), 4)).toEqual([]);
  });

  it("counts", () => {
    expect(tally(statuses)).toEqual({ total: 7, waiting: 3, done: 1, already: 1, failed: 2 });
  });

  it("tries the failed ones again, and nothing else", () => {
    const again = retryFailed(statuses);
    expect(again.get("c")).toEqual({ state: "waiting" });
    expect(again.get("e")).toEqual({ state: "waiting" });
    expect(again.get("a")).toEqual(statuses.get("a"));
    const some = retryFailed(statuses, new Set(["c"]));
    expect(some.get("e")).toEqual(statuses.get("e"));
    // The original is untouched.
    expect(statuses.get("c")?.state).toBe("failed");
  });

  it("knows which failed files a picked file could stand in for", () => {
    expect(pickableIds(statuses)).toEqual(["c"]);
  });
});

describe("matchPickedFiles", () => {
  const rows = [
    { sourceId: "1", fileName: "Rug.JPG" },
    { sourceId: "2", fileName: "clip.mov" },
    { sourceId: "3", fileName: "same.jpg" },
    { sourceId: "4", fileName: "same.jpg" },
    { sourceId: "5", fileName: "twice.png" },
  ];
  it("matches by name, capitals aside, and leaves anything unclear", () => {
    const out = matchPickedFiles(rows, [
      { name: "rug.jpg" },
      { name: "other.jpg" },
      { name: "same.jpg" },
      { name: "twice.png" },
      { name: "twice.png" },
      { name: "clip.mov" },
    ]);
    expect(out.matched).toEqual([
      { sourceId: "1", index: 0 },
      { sourceId: "2", index: 5 },
    ]);
    expect(out.unmatched).toEqual(["other.jpg"]);
    expect(out.unclear).toEqual(["same.jpg", "twice.png"]);
  });
});

describe("words", () => {
  it("says where a taken time came from", () => {
    expect(takenWords("photo", "taken")).toMatch(/photo itself/);
    expect(takenWords("list", "taken")).toMatch(/your list/);
    expect(takenWords("list", "added")).toMatch(/added to the old app/);
    expect(takenWords("none", null)).toMatch(/arrived here/);
  });
  it("gives sizes", () => {
    expect(sizeWords(500)).toBe("1 KB");
    expect(sizeWords(12 * 1024 * 1024)).toBe("12 MB");
    expect(sizeWords(3.4 * 1024 ** 3)).toBe("3.4 GB");
  });
});
