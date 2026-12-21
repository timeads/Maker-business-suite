/**
 * Reads what an MP4 says about itself (its boxes), so the worker checks the
 * reel the render service uploaded by its own bytes, never by what anyone
 * claimed. Pure; no library.
 */
import { MAX_VIDEO_BYTES } from "../asset-limits";

export type Mp4Info = { seconds: number; width: number; height: number };

type Box = { type: string; start: number; body: number; end: number };

function boxes(view: DataView, from: number, to: number): Box[] {
  const found: Box[] = [];
  let at = from;
  while (at + 8 <= to) {
    let size = view.getUint32(at);
    const type = String.fromCharCode(
      view.getUint8(at + 4),
      view.getUint8(at + 5),
      view.getUint8(at + 6),
      view.getUint8(at + 7),
    );
    let body = at + 8;
    if (size === 1) {
      if (at + 16 > to) break;
      const big = view.getBigUint64(at + 8);
      if (big > BigInt(Number.MAX_SAFE_INTEGER)) break;
      size = Number(big);
      body = at + 16;
    } else if (size === 0) {
      size = to - at;
    }
    if (size < body - at || at + size > to) break;
    found.push({ type, start: at, body, end: at + size });
    at += size;
  }
  return found;
}

const child = (view: DataView, box: Box, type: string) =>
  boxes(view, box.body, box.end).find((b) => b.type === type);

/** Duration and picture size, or null when this isn't an MP4 we can read. */
export function mp4Info(bytes: Uint8Array): Mp4Info | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const top = boxes(view, 0, bytes.byteLength);
  if (top[0]?.type !== "ftyp") return null;
  const moov = top.find((b) => b.type === "moov");
  if (!moov) return null;
  const mvhd = child(view, moov, "mvhd");
  if (!mvhd || mvhd.end - mvhd.body < 32) return null;
  const version = view.getUint8(mvhd.body);
  let timescale: number;
  let duration: number;
  if (version === 1) {
    timescale = view.getUint32(mvhd.body + 20);
    duration = Number(view.getBigUint64(mvhd.body + 24));
  } else {
    timescale = view.getUint32(mvhd.body + 12);
    duration = view.getUint32(mvhd.body + 16);
  }
  if (!timescale) return null;

  // The picture's size is in the header of the track that has one.
  let width = 0;
  let height = 0;
  for (const trak of boxes(view, moov.body, moov.end).filter((b) => b.type === "trak")) {
    const tkhd = child(view, trak, "tkhd");
    if (!tkhd || tkhd.end - tkhd.body < 84) continue;
    const off = view.getUint8(tkhd.body) === 1 ? 88 : 76;
    if (tkhd.body + off + 8 > tkhd.end) continue;
    const w = view.getUint32(tkhd.body + off) / 65536;
    const h = view.getUint32(tkhd.body + off + 4) / 65536;
    if (w > 0 && h > 0) {
      width = Math.round(w);
      height = Math.round(h);
      break;
    }
  }
  if (!width || !height) return null;
  return { seconds: duration / timescale, width, height };
}

/** What is wrong with a finished reel, in our words, or null when it is fine. */
export function reelProblem(info: Mp4Info | null, bytes: number): string | null {
  if (!info) return "The video that came back couldn't be read.";
  if (bytes > MAX_VIDEO_BYTES) return "The video that came back was too large to keep.";
  if (Math.abs(info.width / info.height - 9 / 16) > 0.01) {
    return "The video that came back wasn't the tall shape a reel needs.";
  }
  if (info.seconds < 5 || info.seconds > 90) {
    return "The video that came back was the wrong length.";
  }
  return null;
}
