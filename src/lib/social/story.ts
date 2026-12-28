import { kitSlide, ownDesign, photoLayout } from "../brand/slides";
import type { BrandKit } from "../design/brands";
import { normalizeDesign, type Slide, type SlideDesign } from "../design/slide-design";
import { photoSlide, reshapeSlide, wholePictureSlide } from "./reshape";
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

export type StoryAsset = {
  id: string;
  storage_path: string;
  mime_type: string;
  /** Put away out of the library: still on its post, but it can only be used on a slide. */
  hidden?: boolean;
  /** The design a finished picture was made from, when it was made in the designer. */
  design?: unknown;
};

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
    .filter(
      (asset) => isImage(asset) && !asset.hidden && text.includes(assetUrl(asset.storage_path)),
    )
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
  const all = post.asset_ids
    .map((id) => byId.get(id))
    .filter((asset): asset is StoryAsset => !!asset);
  const own = all.filter((asset) => !drawn.has(asset.id));
  const asSlide = (slide: Slide): StoryDraft | null => {
    const design = oneSlide({ v: 1, format: "9:16", slides: [slide] }, home);
    return design
      ? { kind: "slide", slides: design, pictured_ids: pictured(design, assets, assetUrl) }
      : null;
  };

  // A designed post: its cover, laid out again at Story size.
  const cover = post.slides?.slides[0];
  if (cover) {
    const draft = asSlide(reshapeSlide(kit, cover, "9:16"));
    if (draft) return draft;
  }

  const video = own.find((asset) => isVideo(asset) && !asset.hidden);
  if (video) return { kind: "file", asset_id: video.id };

  const photo = own.find(isImage);
  if (!photo) {
    // Only the pictures its slides were made into are left: the first, shown whole.
    const picture = all.find(isImage);
    return picture ? asSlide(wholePictureSlide(assetUrl(picture.storage_path))) : null;
  }
  // A finished picture with its own words on it is laid out again, never written over.
  const made = normalizeDesign(photo.design)?.slides[0];
  if (made) {
    const draft = asSlide(reshapeSlide(kit, made, "9:16"));
    if (draft) return draft;
  }
  const url = assetUrl(photo.storage_path);
  const headline = openingLine(post.caption, STORY_HEADLINE_MAX);
  if (kit && headline) {
    const draft = asSlide(
      kitSlide(kit, photoLayout(kit, "photo", 1), { headline, photos: [url] }, "9:16", "s1"),
    );
    if (draft?.kind === "slide" && draft.slides.slides[0].image === url) return draft;
  }
  return photo.hidden ? asSlide(photoSlide(url)) : { kind: "file", asset_id: photo.id };
}

/** What `file_social_story_draft` takes. */
export const storyPayload = (draft: StoryDraft) =>
  draft.kind === "slide"
    ? { slides: draft.slides, pictured_ids: draft.pictured_ids }
    : { asset_id: draft.asset_id };
