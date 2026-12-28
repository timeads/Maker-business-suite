import { ownDesign, photoLayout, relayoutIn } from "../brand/slides";
import type { BrandKit, LayoutId } from "../design/brands";
import {
  newId,
  normalizeDesign,
  type Slide,
  type SlideDesign,
  type SlideFormat,
} from "../design/slide-design";
import { LAYOUT_IDS } from "../design/slide-layouts";

/**
 * A copy of a post at another size, made by rule (no model): its slides laid out again in the
 * new shape, a finished picture from the designer laid out again from its own design, and a
 * plain photo filling the new shape, to be moved about in the designer. Nothing on the post
 * itself changes. Filed as drafts by `file_social_post_copies`. Pure, so it can be tested.
 */

export const COPY_SIZES = ["same", "9:16", "4:5", "1:1"] as const;
export type CopySize = (typeof COPY_SIZES)[number];
export const isCopySize = (value: unknown): value is CopySize =>
  COPY_SIZES.includes(value as CopySize);

/** The most slides one copy can carry, as on any post. */
const MOST = 10;

export type CopyAsset = {
  id: string;
  storage_path: string;
  mime_type: string;
  design?: unknown;
};

export type CopySource = {
  asset_ids: string[];
  /** The pictures its slides were made into. */
  slide_asset_ids: string[];
  slides: SlideDesign | null;
};

/** A photo filling the slide, with nothing on it. */
export function photoSlide(url: string): Slide {
  return {
    id: newId("s"),
    bg: "#213838",
    image: url,
    imageDim: 0,
    imageY: 50,
    layers: [],
    pics: [],
    grid: null,
    wave: null,
  };
}

/** A finished picture shown whole, for one whose words would be lost if it were cropped. */
export function wholePictureSlide(url: string): Slide {
  return {
    ...photoSlide(url),
    image: null,
    bg: "#ffffff",
    pics: [
      { id: newId("p"), url, x: 0, y: 0, w: 100, h: 100, radius: 0, focusY: 50, contain: true },
    ],
  };
}

/**
 * A slide in another shape. One built from a layout is laid out again in the brand's kit with
 * the same words, photos and colour; one placed by hand keeps its places.
 */
export function reshapeSlide(kit: BrandKit | null, slide: Slide, format: SlideFormat): Slide {
  const { fit: _fit, ...rest } = slide;
  if (!kit || !slide.layout) return rest;
  const wanted = slide.layout as LayoutId;
  const layout: LayoutId =
    LAYOUT_IDS.includes(wanted) && kit.layouts.includes(wanted)
      ? wanted
      : slide.image
        ? photoLayout(kit, "photo", 1)
        : (kit.layouts[0] ?? "statement");
  const laid = relayoutIn(kit, slide, layout, format);
  // Where the person moved the photo to is kept.
  return laid.image && laid.image === slide.image
    ? {
        ...laid,
        imageY: slide.imageY,
        ...(slide.imageX === undefined ? {} : { imageX: slide.imageX }),
      }
    : laid;
}

/**
 * Every picture of a post, in order, as slides of the new shape; null when it has none.
 * `first` keeps the first only.
 */
export function reshapePost(
  post: CopySource,
  format: SlideFormat,
  options: {
    kit: BrandKit | null;
    assets: CopyAsset[];
    assetUrl: (path: string) => string;
    /** The public address of the workspace's own folder. */
    home: string;
    first: boolean;
  },
): SlideDesign | null {
  const { kit, assets, assetUrl, home, first } = options;
  const byId = new Map(assets.map((asset) => [asset.id, asset]));
  const drawn = new Set(post.slide_asset_ids);
  const slides: Slide[] = (post.slides?.slides ?? []).map((s) => reshapeSlide(kit, s, format));
  for (const id of post.asset_ids) {
    const asset = byId.get(id);
    if (!asset?.mime_type.startsWith("image/")) continue;
    const url = assetUrl(asset.storage_path);
    if (drawn.has(id)) {
      // The post's slides stand for these; without them the pictures are all there is.
      if (!post.slides) slides.push(wholePictureSlide(url));
      continue;
    }
    const made = normalizeDesign(asset.design)?.slides[0];
    slides.push(made ? reshapeSlide(kit, made, format) : photoSlide(url));
  }
  const kept = slides.slice(0, first ? 1 : MOST).map((slide, i) => ({ ...slide, id: `s${i + 1}` }));
  if (kept.length === 0) return null;
  return ownDesign({ v: 1, format, slides: kept }, home, MOST);
}

/** How many pictures a copy of this post at another size would have. */
export function pictureCount(post: {
  asset_id?: unknown;
  asset_ids?: unknown;
  slide_asset_ids?: unknown;
  slides?: unknown;
}): number {
  const list = (value: unknown) => (Array.isArray(value) ? (value as string[]) : []);
  const ids = list(post.asset_ids).length ? list(post.asset_ids) : post.asset_id ? ["one"] : [];
  const slides = list((post.slides as { slides?: unknown } | null)?.slides).length;
  if (!slides) return Math.min(ids.length, MOST);
  const drawn = new Set(list(post.slide_asset_ids));
  return Math.min(slides + ids.filter((id) => !drawn.has(id)).length, MOST);
}
