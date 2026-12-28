import { describe, expect, it } from "vitest";
import { BRANDS } from "../design/brands";
import { designKey, normalizeDesign, type SlideDesign } from "../design/slide-design";
import { buildSlide } from "../design/slide-layouts";
import { photoSlide, pictureCount, reshapePost } from "./reshape";

const HOME = "https://files.test/social/t1/";
const url = (path: string) => `https://files.test/social/${path}`;
const kit = BRANDS.ttw;
const asset = (id: string, extra = {}) => ({
  id,
  storage_path: `t1/${id}.jpg`,
  mime_type: "image/jpeg",
  ...extra,
});
const slides: SlideDesign = {
  v: 1,
  format: "4:5",
  slides: [
    {
      ...buildSlide("photo", { headline: "One", photos: [url("t1/a.jpg")], brand: kit }, "4:5"),
      imageX: 20,
    },
    buildSlide("statement", { headline: "Two", brand: kit }, "4:5"),
  ],
};
const options = { kit, assetUrl: url, home: HOME, first: false };

describe("a post at another size", () => {
  it("lays every slide out again, then the post's own photos, once each", () => {
    const made = reshapePost(
      { asset_ids: ["d1", "d2", "p1"], slide_asset_ids: ["d1", "d2"], slides },
      "9:16",
      { ...options, assets: [asset("d1"), asset("d2"), asset("p1")] },
    )!;
    expect(made.format).toBe("9:16");
    expect(made.slides).toHaveLength(3);
    const words = JSON.stringify(made);
    expect(words).toContain("One");
    expect(words).toContain("Two");
    expect(words).not.toContain("d1.jpg");
    expect(made.slides[2].image).toBe(url("t1/p1.jpg"));
    expect(new Set(made.slides.map((s) => s.id)).size).toBe(3);
  });

  it("keeps where a photo was moved to, and only the first when asked", () => {
    const made = reshapePost({ asset_ids: [], slide_asset_ids: [], slides }, "1:1", {
      ...options,
      assets: [],
      first: true,
    })!;
    expect(made.slides).toHaveLength(1);
    if (made.slides[0].image) expect(made.slides[0].imageX).toBe(20);
  });

  it("a plain photo fills the shape with nothing written on it", () => {
    const made = reshapePost({ asset_ids: ["p1"], slide_asset_ids: [], slides: null }, "9:16", {
      ...options,
      kit: null,
      assets: [asset("p1")],
    })!;
    expect(made.slides[0]).toMatchObject({ image: url("t1/p1.jpg"), layers: [], imageDim: 0 });
  });

  it("a picture made in the designer is laid out again from its design", () => {
    const made = reshapePost({ asset_ids: ["p1"], slide_asset_ids: [], slides: null }, "9:16", {
      ...options,
      assets: [asset("p1", { design: { v: 1, format: "4:5", slides: [slides.slides[1]] } })],
    })!;
    expect(JSON.stringify(made)).toContain("Two");
    expect(JSON.stringify(made)).not.toContain("p1.jpg");
  });

  it("finished slide pictures with no slides left are shown whole, never cropped", () => {
    const made = reshapePost({ asset_ids: ["d1"], slide_asset_ids: ["d1"], slides: null }, "9:16", {
      ...options,
      assets: [asset("d1")],
    })!;
    expect(made.slides[0].image).toBeNull();
    expect(made.slides[0].pics[0]).toMatchObject({ url: url("t1/d1.jpg"), contain: true });
  });

  it("nothing to show, nothing made; the count matches what is made", () => {
    expect(
      reshapePost({ asset_ids: [], slide_asset_ids: [], slides: null }, "1:1", {
        ...options,
        assets: [],
      }),
    ).toBeNull();
    expect(
      pictureCount({ asset_ids: ["d1", "d2", "p1"], slide_asset_ids: ["d1", "d2"], slides }),
    ).toBe(3);
    expect(pictureCount({ asset_ids: ["a", "b"], slides: null })).toBe(2);
    expect(pictureCount({ asset_id: "a", asset_ids: [] })).toBe(1);
  });

  it("sideways focus is kept only when it says something, so older designs read the same", () => {
    const plain = { v: 1 as const, format: "4:5" as const, slides: [photoSlide(url("t1/a.jpg"))] };
    const middle = normalizeDesign({ ...plain, slides: [{ ...plain.slides[0], imageX: 50 }] })!;
    expect("imageX" in middle.slides[0]).toBe(false);
    expect(designKey(middle)).toBe(designKey(plain));
    const moved = normalizeDesign({ ...plain, slides: [{ ...plain.slides[0], imageX: 0 }] })!;
    expect(moved.slides[0].imageX).toBe(0);
    expect(designKey(moved)).not.toBe(designKey(plain));
  });
});
