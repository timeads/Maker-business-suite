import { describe, expect, it, vi } from "vitest";
import type { Fetch } from "../connections/types";
import {
  instagramMediaId,
  pageTiles,
  parseMedia,
  readInstagramPage,
  shortCount,
  type InstagramPage,
} from "./instagram-page";
import type { FeedTile } from "./post-pictures";

const tile = (id: string, over: Partial<FeedTile> = {}): FeedTile => ({
  id,
  when: "2026-12-30T15:00:00.000Z",
  state: "scheduled",
  cover: `${id}-photo`,
  count: 1,
  slidesToDraw: 0,
  ...over,
});
const live: InstagramPage = {
  photo: null,
  followers: 5,
  following: 1,
  posts: 2,
  media: parseMedia([
    {
      id: "m2",
      media_type: "VIDEO",
      media_url: "https://cdn.example/v.mp4",
      thumbnail_url: "https://cdn.example/v.jpg",
      permalink: "https://www.instagram.com/reel/b/",
      timestamp: "2026-12-20T10:00:00+0000",
    },
    {
      id: "m1",
      media_type: "CAROUSEL_ALBUM",
      media_url: "https://cdn.example/a.jpg",
      timestamp: "2026-12-01T10:00:00+0000",
    },
  ]),
};

describe("parseMedia", () => {
  it("covers a video with its thumbnail, never the video file", () => {
    expect(live.media.map((m) => [m.kind, m.picture])).toEqual([
      ["reel", "https://cdn.example/v.jpg"],
      ["carousel", "https://cdn.example/a.jpg"],
    ]);
  });
  it("drops what it can't place, and any address that isn't https", () => {
    expect(parseMedia([{ id: "x" }, null])).toEqual([]);
    expect(parseMedia(undefined)).toEqual([]);
    const [media] = parseMedia([
      { id: "x", timestamp: "2026-12-01T10:00:00+0000", permalink: "javascript:alert(1)" },
    ]);
    expect(media).toMatchObject({ permalink: null, picture: null });
  });
});

describe("pageTiles", () => {
  it("puts what's coming above what is on Instagram, ours or not", () => {
    const tiles = pageTiles(
      [tile("next"), tile("mine", { state: "posted" })],
      live,
      new Map([["mine", "m1"]]),
    );
    expect(tiles.map((t) => [t.key, t.state, t.postId])).toEqual([
      ["next", "scheduled", "next"],
      ["m2", "posted", null],
      ["m1", "posted", "mine"],
    ]);
    expect(tiles[2].cover).toBe("mine-photo");
  });
  it("leaves out a post that is no longer on Instagram", () => {
    const tiles = pageTiles([tile("gone", { state: "posted" })], live, new Map([["gone", "m0"]]));
    expect(tiles.map((t) => t.key)).toEqual(["m2", "m1"]);
  });
  it("shows a post once when it is up but still going out elsewhere", () => {
    const tiles = pageTiles([tile("half")], live, new Map([["half", "m2"]]));
    expect(tiles.map((t) => t.key)).toEqual(["m2", "m1"]);
  });
  it("falls back to the posts made here", () => {
    const tiles = pageTiles([tile("mine", { state: "posted", count: 3 })], null, new Map());
    expect(tiles).toMatchObject([{ key: "mine", kind: "carousel", cover: "mine-photo" }]);
  });
});

describe("readInstagramPage", () => {
  it("sends the token in the header, never the address", async () => {
    const calls: [string, RequestInit | undefined][] = [];
    const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
      calls.push([String(url), init]);
      return Response.json(
        String(url).includes("/media") ? { data: [] } : { followers_count: 12, media_count: 3 },
      );
    }) as unknown as Fetch;
    const page = await readInstagramPage({ instagramId: "178", token: "secret" }, fetchImpl);
    expect(page).toMatchObject({ followers: 12, posts: 3, following: null, photo: null });
    expect(calls).toHaveLength(2);
    for (const [url, init] of calls) {
      expect(url).not.toContain("secret");
      expect(new Headers(init?.headers).get("authorization")).toBe("Bearer secret");
    }
  });
});

it("finds a post's Instagram id under its account, or the older bare name", () => {
  expect(instagramMediaId({ "a:instagram": { id: "1" } }, "a")).toBe("1");
  expect(instagramMediaId({ "b:instagram": { id: "1" } }, "a")).toBeNull();
  expect(instagramMediaId({ instagram: { id: "2" } }, "a")).toBe("2");
  expect(instagramMediaId({ "a:instagram": { error: "no" } }, "a")).toBeNull();
  expect(instagramMediaId(null, null)).toBeNull();
});

it("writes counts as Instagram does", () => {
  expect([999, 1234, 12_345].map(shortCount)).toEqual(["999", "1,234", "12.3K"]);
});
