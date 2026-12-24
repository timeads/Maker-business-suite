// Stills from a finished video, for the reviewer (docs/social-autopilot.md,
// step 2): taken from the very file that would be posted. Pure; server.mjs
// fetches the file and runs ffmpeg.
import { allowedUrl } from "./plan.mjs";

export const STILLS = 8;

/** Checks a request to look at a video, or throws a short code. */
export function checkLook(body, host) {
  if (typeof body !== "object" || body === null || !allowedUrl(body.url, host)) {
    throw Object.assign(new Error("bad_request"), { code: "bad_request" });
  }
  return { url: body.url };
}

/** When each still is taken: the very first picture, the last, and evenly between. */
export function stillTimes(seconds, count = STILLS) {
  const end = Math.max(0, seconds - 0.2);
  return Array.from({ length: count }, (_, i) => Math.round(((end * i) / (count - 1)) * 100) / 100);
}

/** One still, big enough to read the words in it. */
export function stillArgs(file, at, out) {
  return ["-nostdin", "-v", "error", "-y", "-ss", String(at), "-i", file].concat(
    ["-frames:v", "1", "-vf", "scale=720:-2", "-q:v", "4", "-c:v", "mjpeg", "-f", "image2"],
    [out],
  );
}
