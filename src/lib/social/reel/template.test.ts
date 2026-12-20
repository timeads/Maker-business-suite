import { describe, expect, it } from "vitest";
import {
  CLIP_SECONDS,
  MAX_SHOTS,
  PHOTO_SECONDS,
  planReel,
  planShots,
  reelMaterial,
  shortNote,
  siteWords,
  type ReelMedia,
} from "./template";

const photo = (id: string, day: number, more: Partial<ReelMedia> = {}): ReelMedia => ({
  id,
  mimeType: "image/jpeg",
  createdAt: `2026-11-${String(day).padStart(2, "0")}T10:00:00Z`,
  hidden: false,
  ...more,
});
const clip = (id: string, day: number, more: Partial<ReelMedia> = {}) =>
  photo(id, day, { mimeType: "video/mp4", ...more });

describe("what a reel is made of", () => {
  it("leaves out hidden, artwork, other files and reels made earlier", () => {
    const media = [
      photo("a", 1),
      photo("hidden", 2, { hidden: true }),
      photo("art", 3, { role: "artwork" }),
      clip("b", 4),
      photo("reel", 5, { mimeType: "video/mp4", sourceRef: "reel:123" }),
      photo("doc", 6, { mimeType: "application/pdf" }),
    ];
    expect(reelMaterial(media).map((m) => m.id)).toEqual(["a", "b"]);
  });

  it("goes in the order taken, finished pieces last", () => {
    const media = [
      photo("done", 1, { role: "finished" }),
      photo("late", 9),
      photo("early", 2, { takenAt: "2026-10-01T00:00:00Z" }),
      clip("mid", 5),
    ];
    expect(reelMaterial(media).map((m) => m.id)).toEqual(["early", "mid", "late", "done"]);
  });
});

describe("the shots", () => {
  it("needs two things to show", () => {
    expect(planShots([photo("a", 1)], 15)).toEqual([]);
  });

  it("stretches a few shots toward the length, within limits", () => {
    const shots = planShots([photo("a", 1), clip("b", 2)], 15);
    expect(shots).toEqual([
      { assetId: "a", kind: "photo", seconds: 4 },
      { assetId: "b", kind: "clip", seconds: 6 },
    ]);
  });

  it("fills the length exactly when it can", () => {
    const media = [1, 2, 3, 4, 5].map((d) => photo(`p${d}`, d));
    const total = planShots(media, 15).reduce((s, x) => s + x.seconds, 0);
    expect(total).toBeCloseTo(15, 1);
  });

  it("thins a long project evenly, keeping the first and the finished piece", () => {
    const media = [
      ...Array.from({ length: 20 }, (_, i) => photo(`p${i}`, i + 1)),
      photo("done", 28, { role: "finished" }),
    ];
    const shots = planShots(media, 15);
    expect(shots.length).toBe(Math.floor(15 / PHOTO_SECONDS));
    expect(shots[0].assetId).toBe("p0");
    expect(shots.at(-1)!.assetId).toBe("done");
    expect(shots.reduce((s, x) => s + x.seconds, 0)).toBeLessThanOrEqual(15.05);
  });

  it("never holds more than the most a reel takes", () => {
    const media = Array.from({ length: 30 }, (_, i) => photo(`p${i}`, (i % 28) + 1));
    expect(planShots(media, 30).length).toBe(MAX_SHOTS);
  });

  it("gives clips more time than photos", () => {
    const shots = planShots([photo("a", 1), clip("b", 2), photo("c", 3), clip("d", 4)], 30);
    expect(shots.find((s) => s.assetId === "b")!.seconds).toBeGreaterThan(
      shots.find((s) => s.assetId === "a")!.seconds,
    );
    expect(CLIP_SECONDS).toBeGreaterThan(PHOTO_SECONDS);
  });
});

describe("the words on screen", () => {
  it("are only the project's and the brand's own", () => {
    const plan = planReel({
      project: { name: "  Moss   rug ", note: "For a reading nook\nMore later" },
      brand: { name: "Fern Studio", site: "https://www.fern.example/" },
      media: [photo("a", 1), clip("b", 2)],
      length: 15,
    });
    expect(plan.caption).toBe("Moss rug");
    expect(plan.overlays).toEqual([
      {
        piece: "overlays/title-lockup",
        from: "start",
        at: 0.2,
        seconds: 3.6,
        props: { kicker: "Fern Studio", title: "Moss rug", subtitle: "For a reading nook", y: 520 },
      },
      {
        piece: "overlays/location-tag",
        from: "end",
        at: 3,
        seconds: 2.9,
        props: { place: "Fern Studio", caption: "fern.example", x: 64, y: 300 },
      },
    ]);
  });

  it("signs off with the project's name when the brand has no site", () => {
    const plan = planReel({
      project: { name: "Moss rug" },
      brand: { name: "Fern Studio" },
      media: [photo("a", 1), clip("b", 2)],
      length: 30,
    });
    expect(plan.overlays[1].props.caption).toBe("Moss rug");
    expect(plan.overlays[0].props.subtitle).toBe("");
  });

  it("cuts a long note at a whole word, or leaves it out", () => {
    expect(shortNote("A rug for the hallway, tufted in four greens and a cream border")).toBe(
      "A rug for the hallway, tufted in four greens and",
    );
    expect(shortNote("x".repeat(80))).toBe("");
    expect(siteWords("http://shop.example.com//")).toBe("shop.example.com");
  });
});
