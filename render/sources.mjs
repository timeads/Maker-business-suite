// The video sources: reviewed folders in sources/, each with a source.json of
// its choices. Nothing is ever uploaded or fetched as a source.
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { allowedUrl } from "./plan.mjs";

const HERE = join(dirname(fileURLToPath(import.meta.url)), "sources");

export function loadSources(dir = HERE) {
  const sources = {};
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const at = join(dir, entry.name);
    sources[entry.name] = {
      ...JSON.parse(readFileSync(join(at, "source.json"), "utf8")),
      dir: at,
    };
  }
  return sources;
}

/** Checks a request to film and answers what to film, or throws a short code. */
export function checkFilm(body, host, sources) {
  const fail = () => {
    throw Object.assign(new Error("bad_request"), { code: "bad_request" });
  };
  if (typeof body !== "object" || body === null || !host) fail();
  if (typeof body.source !== "string" || !Object.hasOwn(sources, body.source)) fail();
  const source = sources[body.source];
  const preset = source.presets.find((p) => p.id === body.preset);
  const scene = source.scenes.find((s) => s.id === body.scene);
  if (!preset || !scene || !source.lengths.includes(body.length)) fail();
  if (!Number.isInteger(body.seed) || body.seed < 1 || body.seed > 2147483646) fail();
  if (!allowedUrl(body.upload?.url, host)) fail();
  return {
    dir: source.dir,
    global: source.film.global,
    sampleRate: source.film.sampleRate,
    seconds: body.length,
    film: {
      ...source.film.settings,
      ...preset.film,
      ...scene.film,
      seconds: body.length,
      seed: body.seed,
    },
    upload: { url: body.upload.url },
  };
}

/** Picture and sound put together: the picture as filmed, the sound evened out with a soft end. */
export function joinArgs({ video, sound, sampleRate, seconds, gain, out }) {
  return [
    "-nostdin",
    "-v",
    "error",
    "-y",
    "-i",
    video,
    "-f",
    "s16le",
    "-ar",
    String(sampleRate),
    "-ac",
    "2",
    "-i",
    sound,
    "-map",
    "0:v",
    "-map",
    "1:a",
    "-c:v",
    "copy",
    "-af",
    `volume=${gain}dB,atrim=duration=${seconds},afade=t=out:st=${seconds - 0.5}:d=0.5`,
    "-c:a",
    "aac",
    "-b:a",
    "192k",
    "-ar",
    "48000",
    "-movflags",
    "+faststart",
    out,
  ];
}
