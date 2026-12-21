import { kitSlide, ownDesign, photoLayout, relayoutIn } from "../brand/slides";
import type { BrandKit, LayoutId } from "../design/brands";
import { normalizeDesign, type SlideDesign } from "../design/slide-design";
import { LAYOUT_IDS } from "../design/slide-layouts";
import { openingLine } from "./results";

/**
 * The Story beside a feed post, made from the post itself by rule (no model,
 * nothing a person hasn't already seen on the post):
 *
 * - a designed post: its cover slide laid out again as a 9:16 Story in the
 *   brand's kit, with the same words, photo and colour;
 * - a post with a video: the same video;
 * - a post with photos: its first photo filling the Story, its opening line
 *   over it in the kit (or, with no kit, just the photo, which is cropped to
 *   9:16 when it is scheduled, as every Story photo is).
 *
 * Filed by `file_social_story_draft` / `file_social_month_story`, which check
 * it again. Pure, so it can be tested.
 */

export const STORY_HEADLINE_MAX = 70;

export type StoryAsset = { id: string; storage_path: string; mime_type: string };

export type StorySource = {
  caption: string;
  asset_ids: string[];
  /** Pictures a person or Claude put on the post's slides are not its own photos. */
  slide_asset_ids: string[];
  slides: SlideDesign | null;
};

export type StoryDraft =
  | { kind: "slide"; slides: SlideDesign; pictured_ids: string[] }
  | { kind: "file"; asset_id: string };

export type StoryContext = {
  kit: BrandKit | null;
  /** The post's own photos and video, and the library photos its slides may show. */
  assets: StoryAsset[];
  assetUrl: (path: string) => string;
  /** The public address of the workspace's own folder. */
  home: string;
};

const isVideo = (asset: StoryAsset) => asset.mime_type.startsWith("video/");
const isImage = (asset: StoryAsset) => asset.mime_type.startsWith("image/");

/** The pictures a design shows, by their stored address. */
function pictured(design: SlideDesign, assets: StoryAsset[], assetUrl: StoryContext["assetUrl"]) {
  const text = JSON.stringify(design);
  return assets
    .filter((asset) => isImage(asset) && text.includes(assetUrl(asset.storage_path)))
    .map((asset) => asset.id);
}

function oneSlide(raw: unknown, home: string): SlideDesign | null {
  const design = ownDesign(normalizeDesign(raw), home, 1);
  return design && design.format === "9:16" && design.slides.length === 1 ? design : null;
}

/** The Story for a post, or null when it has nothing a Story can show. */
export function storyFor(post: StorySource, context: StoryContext): StoryDraft | null {
  const { kit, assets, assetUrl, home } = context;
  const byId = new Map(assets.map((asset) => [asset.id, asset]));
  const drawn = new Set(post.slide_asset_ids);
  const own = post.asset_ids
    .filter((id) => !drawn.has(id))
    .map((id) => byId.get(id))
    .filter((asset): asset is StoryAsset => !!asset);

  // A designed post: its cover, laid out again at Story size.
  const cover = post.slides?.slides[0];
  if (cover && kit) {
    const wanted = (cover.layout ?? "") as LayoutId;
    const layout: LayoutId =
      LAYOUT_IDS.includes(wanted) && kit.layouts.includes(wanted)
        ? wanted
        : cover.image
          ? photoLayout(kit, "photo", 1)
          : (kit.layouts[0] ?? "statement");
    const design = oneSlide(
      { v: 1, format: "9:16", slides: [relayoutIn(kit, cover, layout, "9:16")] },
      home,
    );
    if (design)
      return { kind: "slide", slides: design, pictured_ids: pictured(design, assets, assetUrl) };
  }

  const video = own.find(isVideo);
  if (video) return { kind: "file", asset_id: video.id };

  const photo = own.find(isImage);
  if (!photo) return null;
  const headline = openingLine(post.caption, STORY_HEADLINE_MAX);
  if (kit && headline) {
    const url = assetUrl(photo.storage_path);
    const design = oneSlide(
      {
        v: 1,
        format: "9:16",
        slides: [
          kitSlide(kit, photoLayout(kit, "photo", 1), { headline, photos: [url] }, "9:16", "s1"),
        ],
      },
      home,
    );
    if (design && design.slides[0].image === url) {
      return { kind: "slide", slides: design, pictured_ids: [photo.id] };
    }
  }
  return { kind: "file", asset_id: photo.id };
}

/** What `file_social_story_draft` takes. */
export const storyPayload = (draft: StoryDraft) =>
  draft.kind === "slide"
    ? { slides: draft.slides, pictured_ids: draft.pictured_ids }
    : { asset_id: draft.asset_id };
