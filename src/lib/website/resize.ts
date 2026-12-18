// Making a photo ready for the website, in the browser: decoded (turned the right way up, as the
// phone took it), shrunk so its long edge is at most 2400px, and saved as a JPEG. The server
// checks the result again from its own bytes (`photos.ts`), so nothing here is trusted.
// `fitWithin` is the pure arithmetic and is tested on its own.

export const SITE_PHOTO_LONG_EDGE = 2400;
export const SITE_PHOTO_QUALITY = 0.86;
/** The bucket's own cap; a photo still over it after resizing is saved again a little softer. */
export const SITE_PHOTO_MAX_BYTES = 5 * 1024 * 1024;

export const UNREADABLE_PHOTO =
  "We couldn't read that photo. Try a JPEG or PNG, or take a screenshot of it.";

/**
 * The size to draw a picture at so its long edge is at most `max`, keeping its shape. Whole
 * pixels, never smaller than 1, never larger than it was. Null for a size that makes no sense.
 */
export function fitWithin(
  width: number,
  height: number,
  max: number = SITE_PHOTO_LONG_EDGE,
): { width: number; height: number } | null {
  if (!(width > 0) || !(height > 0) || !Number.isFinite(width) || !Number.isFinite(height)) {
    return null;
  }
  const long = Math.max(width, height);
  if (long <= max) return { width: Math.round(width), height: Math.round(height) };
  const scale = max / long;
  const fit = (side: number) =>
    side === long ? max : Math.min(max, Math.max(1, Math.round(side * scale)));
  return { width: fit(width), height: fit(height) };
}

type Decoded = { source: CanvasImageSource; width: number; height: number; close: () => void };

async function decode(file: Blob): Promise<Decoded> {
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        close: () => bitmap.close(),
      };
    } catch {
      // Some browsers can't decode every kind this way; the <img> below may still manage.
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = "async";
    img.src = url;
    await img.decode();
    // An <img> is turned the way its EXIF says by default (CSS image-orientation: from-image).
    return {
      source: img,
      width: img.naturalWidth,
      height: img.naturalHeight,
      close: () => URL.revokeObjectURL(url),
    };
  } catch {
    URL.revokeObjectURL(url);
    throw new Error(UNREADABLE_PHOTO);
  }
}

function toJpeg(canvas: HTMLCanvasElement, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
}

/**
 * A photo the website can take: a JPEG with its long edge at most 2400px. Throws an Error with
 * plain words when the photo can't be read (iOS hands a HEIC over as a JPEG it has already
 * converted; anything the browser still can't decode is refused here).
 */
export async function resizeForSite(
  file: File | Blob,
): Promise<{ blob: Blob; width: number; height: number }> {
  const decoded = await decode(file);
  try {
    const size = fitWithin(decoded.width, decoded.height);
    if (!size) throw new Error(UNREADABLE_PHOTO);
    const canvas = document.createElement("canvas");
    canvas.width = size.width;
    canvas.height = size.height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error(UNREADABLE_PHOTO);
    // A JPEG has no see-through parts: a transparent PNG sits on white, not black.
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, size.width, size.height);
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = "high";
    context.drawImage(decoded.source, 0, 0, size.width, size.height);
    let blob = await toJpeg(canvas, SITE_PHOTO_QUALITY);
    if (blob && blob.size > SITE_PHOTO_MAX_BYTES) blob = await toJpeg(canvas, 0.72);
    if (!blob || blob.size === 0) throw new Error(UNREADABLE_PHOTO);
    if (blob.size > SITE_PHOTO_MAX_BYTES) {
      throw new Error("That photo is still too big after shrinking it. Try another one.");
    }
    return { blob, width: size.width, height: size.height };
  } finally {
    decoded.close();
  }
}
