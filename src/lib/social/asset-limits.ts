/**
 * The kinds of file the Assets library takes, and how big each may be. The
 * upload path (`startUpload` / `finishUpload` in the Social actions) holds
 * every file to these, after reading back what really arrived; the library
 * import's preview uses the same list to say beforehand what won't fit.
 */
export const ASSET_TYPES: Record<string, { ext: string; max: number }> = {
  "image/jpeg": { ext: "jpg", max: 8 * 1024 * 1024 },
  "image/png": { ext: "png", max: 8 * 1024 * 1024 },
  "video/mp4": { ext: "mp4", max: 50 * 1024 * 1024 },
  "video/quicktime": { ext: "mov", max: 50 * 1024 * 1024 },
};

export const MAX_PHOTO_BYTES = ASSET_TYPES["image/jpeg"].max;
export const MAX_VIDEO_BYTES = ASSET_TYPES["video/mp4"].max;
/** How many files `startUpload` hands links for at once. */
export const MAX_FILES_PER_UPLOAD = 30;

export type AssetType = keyof typeof ASSET_TYPES;

export const isAssetType = (type: string): boolean => type in ASSET_TYPES;

/** The most a file of this kind may be: photos 8 MB, videos 50 MB. */
export const maxBytesFor = (kind: "image" | "video"): number =>
  kind === "video" ? MAX_VIDEO_BYTES : MAX_PHOTO_BYTES;
