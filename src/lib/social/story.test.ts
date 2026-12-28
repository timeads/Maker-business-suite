import { describe, expect, it } from "vitest";
import { BRANDS } from "../design/brands";
import type { SlideDesign } from "../design/slide-design";
import { buildSlide } from "../design/slide-layouts";
import { storyFor, storyPayload, type StoryAsset } from "./story";

const HOME = "https://files.test/social/t1/";
const url = (path: string) => `https://files.test/social/${path}`;
const kit = BRANDS.ttw;

const photo = (id: string): StoryAsset => ({
  id,
  storage_path: `t1/${id}.jpg`,
  mime_type: "image/jpeg",
});
const clip: StoryAsset = { id: "v1", storage_path: "t1/v1.mp4", mime_type: "video/mp4" };

const base = {
  caption: "A moss runner, start to finish\n\nMore words below.",
  asset_ids: ["p1", "p2"],
  slide_asset_ids: [],
  slides: null,
};

describe("the Story beside a post", () => {
  it("puts the first photo under the opening line, in the kit, at 9:16", () => {
    const draft = storyFor(base, {
      kit,
      assets: [photo("p1"), photo("p2")],
      assetUrl: url,
      home: HOME,
    });
    expect(draft?.kind).toBe("slide");
    if (draft?.kind !== "slide") return;
    expect(draft.slides.format).toBe("9:16");
    expect(draft.slides.slides).toHaveLength(1);
    expect(draft.slides.slides[0].image).toBe(url("t1/p1.jpg"));
    expect(JSON.stringify(draft.slides)).toContain("A moss runner, start to finish");
    expect(JSON.stringify(draft.slides)).not.toContain("More words below");
    expect(draft.pictured_ids).toEqual(["p1"]);
    expect(storyPayload(draft)).toEqual({ slides: draft.slides, pictured_ids: ["p1"] });
  });

  it("without a kit, or words, it is just the photo", () => {
    const ctx = { kit: null, assets: [photo("p1")], assetUrl: url, home: HOME };
    expect(storyFor(base, ctx)).toEqual({ kind: "file", asset_id: "p1" });
    expect(storyFor({ ...base, caption: "" }, { ...ctx, kit })).toEqual({
      kind: "file",
      asset_id: "p1",
    });
  });

  it("a video post's Story is its video", () => {
    const draft = storyFor(
      { ...base, asset_ids: ["v1"] },
      { kit, assets: [clip], assetUrl: url, home: HOME },
    );
    expect(draft).toEqual({ kind: "file", asset_id: "v1" });
    expect(storyPayload(draft!)).toEqual({ asset_id: "v1" });
  });

  it("a designed post's cover is laid out again as the Story", () => {
    const cover = buildSlide(
      "photo",
      { headline: "Five tips for tidy loops", photos: [url("t1/p2.jpg")], brand: kit },
      "4:5",
      "s1",
    );
    const slides: SlideDesign = {
      v: 1,
      format: "4:5",
      slides: [cover, buildSlide("statement", { headline: "Tip one", brand: kit }, "4:5", "s2")],
    };
    const draft = storyFor(
      { ...base, slides, asset_ids: ["drawn1", "drawn2"], slide_asset_ids: ["drawn1", "drawn2"] },
      { kit, assets: [photo("p2")], assetUrl: url, home: HOME },
    );
    expect(draft?.kind).toBe("slide");
    if (draft?.kind !== "slide") return;
    expect(draft.slides.format).toBe("9:16");
    expect(draft.slides.slides).toHaveLength(1);
    expect(JSON.stringify(draft.slides)).toContain("Five tips for tidy loops");
    expect(JSON.stringify(draft.slides)).not.toContain("Tip one");
    expect(draft.pictured_ids).toEqual(["p2"]);
  });

  it("never pictures an address outside the workspace's folder", () => {
    const cover = buildSlide(
      "photo",
      { headline: "Look", photos: ["https://elsewhere.test/x.jpg"], brand: kit },
      "4:5",
      "s1",
    );
    const draft = storyFor(
      { ...base, slides: { v: 1, format: "4:5", slides: [cover] }, asset_ids: [] },
      { kit, assets: [], assetUrl: url, home: HOME },
    );
    expect(draft?.kind).toBe("slide");
    if (draft?.kind !== "slide") return;
    expect(JSON.stringify(draft.slides)).not.toContain("elsewhere.test");
  });

  it("a photo put away since, and slides with no kit, still make a Story", () => {
    const put = storyFor(
      { ...base, asset_ids: ["p1"] },
      { kit, assets: [{ ...photo("p1"), hidden: true }], assetUrl: url, home: HOME },
    );
    expect(put?.kind).toBe("slide");
    if (put?.kind === "slide") expect(put.pictured_ids).toEqual([]);
    const slides: SlideDesign = {
      v: 1,
      format: "4:5",
      slides: [buildSlide("statement", { headline: "Tip one", brand: kit }, "4:5", "s1")],
    };
    const bare = storyFor(
      { ...base, slides, asset_ids: ["d1"], slide_asset_ids: ["d1"] },
      { kit: null, assets: [{ ...photo("d1"), hidden: true }], assetUrl: url, home: HOME },
    );
    expect(JSON.stringify(bare)).toContain("Tip one");
  });

  it("nothing to show, no Story", () => {
    expect(
      storyFor({ ...base, asset_ids: [] }, { kit, assets: [], assetUrl: url, home: HOME }),
    ).toBeNull();
  });
});
