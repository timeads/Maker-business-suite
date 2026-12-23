import { describe, expect, it } from "vitest";
import { feedTiles, picturesFor, undrawnSlides, type FeedPost } from "./post-pictures";

const post = (over: Partial<FeedPost>): FeedPost => ({
  id: "p",
  status: "scheduled",
  scheduled_for: "2026-12-23T18:00:00Z",
  planned_for: null,
  asset_ids: ["a", "b"],
  channel_media: {},
  ...over,
});

describe("picturesFor", () => {
  it("uses Instagram's own copies where they were made", () => {
    const p = post({ channel_media: { instagram: ["a2", "b2"] } });
    expect(picturesFor(p, "instagram")).toEqual(["a2", "b2"]);
    expect(picturesFor(p, "facebook")).toEqual(["a", "b"]);
    expect(picturesFor(p)).toEqual(["a", "b"]);
  });
  it("falls back to the single older photo, else nothing", () => {
    expect(picturesFor(post({ asset_ids: [], asset_id: "x" }))).toEqual(["x"]);
    expect(picturesFor(post({ asset_ids: null }))).toEqual([]);
  });
});

describe("undrawnSlides", () => {
  const slides = { slides: [{}, {}, {}] };
  it("counts slides not yet made into pictures", () => {
    expect(undrawnSlides(post({ slides, slides_key: "k", slides_drawn: null }))).toBe(3);
    expect(undrawnSlides(post({ slides, slides_key: "k2", slides_drawn: "k1" }))).toBe(3);
  });
  it("is nothing once drawn, or with no slides", () => {
    expect(undrawnSlides(post({ slides, slides_key: "k", slides_drawn: "k" }))).toBe(0);
    expect(undrawnSlides(post({ slides: null }))).toBe(0);
  });
});

describe("feedTiles", () => {
  const posts = [
    post({ id: "old", status: "published", scheduled_for: "2026-12-01T15:00:00Z" }),
    post({ id: "next", status: "scheduled", scheduled_for: "2026-12-23T18:00:00Z" }),
    post({ id: "failed", status: "failed", scheduled_for: "2026-12-10T15:00:00Z" }),
    post({
      id: "draft",
      status: "draft",
      scheduled_for: null,
      planned_for: "2026-12-28T15:00:00Z",
      asset_ids: ["c"],
    }),
    post({ id: "loose", status: "draft", scheduled_for: null, planned_for: null }),
  ];
  it("puts the newest first and leaves out failed posts", () => {
    expect(feedTiles(posts, { drafts: false }).map((t) => t.id)).toEqual(["next", "old"]);
  });
  it("adds drafts pencilled in for a time only when asked", () => {
    const tiles = feedTiles(posts, { drafts: true });
    expect(tiles.map((t) => [t.id, t.state])).toEqual([
      ["draft", "draft"],
      ["next", "scheduled"],
      ["old", "posted"],
    ]);
  });
  it("marks carousels by count and covers with Instagram's copy", () => {
    const [tile] = feedTiles([post({ channel_media: { instagram: ["z", "y", "x"] } })], {
      drafts: false,
    });
    expect(tile).toMatchObject({ cover: "z", count: 3, slidesToDraw: 0 });
  });
  it("gives a draft with slides still to draw no cover", () => {
    const [tile] = feedTiles(
      [
        post({
          status: "draft",
          planned_for: "2026-12-28T15:00:00Z",
          slides: { slides: [{}, {}] },
          slides_key: "k",
          slides_drawn: null,
        }),
      ],
      { drafts: true },
    );
    expect(tile).toMatchObject({ cover: null, count: 2, slidesToDraw: 2 });
  });
});
