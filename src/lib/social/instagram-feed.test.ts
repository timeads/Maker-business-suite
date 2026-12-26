import { describe, expect, it } from "vitest";
import { instagramLink, mergeFeed, readMedia, sentMediaIds } from "./instagram-feed";
import type { FeedTile } from "./post-pictures";

const answer = {
  data: [
    {
      id: "1789",
      media_type: "IMAGE",
      media_url: "https://scontent-iad3-1.cdninstagram.com/v/a.jpg?x=1",
      permalink: "https://www.instagram.com/p/AbC123/",
      timestamp: "2026-12-20T15:00:00+0000",
    },
    {
      id: "1790",
      media_type: "VIDEO",
      media_url: "https://video.cdninstagram.com/v.mp4",
      thumbnail_url: "https://scontent.cdninstagram.com/t.jpg",
      permalink: "https://www.instagram.com/reel/XyZ/",
      timestamp: "2026-12-18T15:00:00+0000",
    },
    {
      id: "1791",
      media_type: "CAROUSEL_ALBUM",
      media_url: "https://evil.example.com/a.jpg",
      permalink: "https://evil.example.com/p/1",
      timestamp: "2026-12-10T15:00:00+0000",
    },
    { id: "not-a-number", media_type: "IMAGE", timestamp: "2026-12-01T00:00:00+0000" },
    { id: "1792", media_type: "IMAGE" },
  ],
};

describe("readMedia", () => {
  it("keeps what draws a square, from Meta's own servers only", () => {
    expect(readMedia(answer)).toEqual([
      {
        id: "1789",
        when: "2026-12-20T15:00:00.000Z",
        kind: "photo",
        picture: "https://scontent-iad3-1.cdninstagram.com/v/a.jpg?x=1",
        link: "https://www.instagram.com/p/AbC123/",
      },
      {
        id: "1790",
        when: "2026-12-18T15:00:00.000Z",
        kind: "video",
        picture: "https://scontent.cdninstagram.com/t.jpg",
        link: "https://www.instagram.com/reel/XyZ/",
      },
      { id: "1791", when: "2026-12-10T15:00:00.000Z", kind: "carousel", picture: null, link: null },
    ]);
  });
  it("reads nothing from an answer that isn't a list", () => {
    expect(readMedia(null)).toEqual([]);
    expect(readMedia({ error: { code: 190 } })).toEqual([]);
  });
});

describe("instagramLink", () => {
  it("takes instagram.com over https only", () => {
    expect(instagramLink("https://instagram.com/p/a/")).toBe("https://instagram.com/p/a/");
    expect(instagramLink("http://www.instagram.com/p/a/")).toBeNull();
    expect(instagramLink("https://instagram.com.evil.io/p/a/")).toBeNull();
    expect(instagramLink("javascript:alert(1)")).toBeNull();
  });
});

describe("mergeFeed", () => {
  const ours: FeedTile[] = [
    {
      id: "next",
      when: "2026-12-23T18:00:00Z",
      state: "scheduled",
      cover: "a",
      count: 2,
      slidesToDraw: 0,
    },
    {
      id: "went",
      when: "2026-12-19T15:00:00Z",
      state: "posted",
      cover: "b",
      count: 1,
      slidesToDraw: 0,
    },
  ];
  it("lays Instagram's posts among ours, newest first, ours shown once", () => {
    const media = readMedia(answer);
    const tiles = mergeFeed(ours, media, new Set(["1789"]));
    expect(tiles.map((t) => `${t.from}:${t.id}`)).toEqual([
      "here:next",
      "here:went",
      "instagram:ig-1790",
      "instagram:ig-1791",
    ]);
  });
});

describe("sentMediaIds", () => {
  it("reads Instagram's id for this account's feed only", () => {
    const posts = [
      { results: { "acc:instagram": { id: "1789" }, "acc:facebook": { id: "fb1" } } },
      { results: { "other:instagram": { id: "555" } } },
      { results: { "acc:instagram": { unsure: true } } },
      { results: null },
    ];
    expect([...sentMediaIds(posts, "acc")]).toEqual(["1789"]);
  });
});
