// The render service's pure half: what a request may say, the ffmpeg command
// that joins a reel's photos and clips into one tall track, and where the
// overlays land once the track's real length is known. No I/O here.

export const PIECES = {
  "overlays/title-lockup": {
    strings: ["kicker", "title", "subtitle"],
    numbers: { y: [220, 1470] },
  },
  "overlays/location-tag": {
    strings: ["place", "caption"],
    numbers: { x: [35, 600], y: [220, 1470] },
  },
};

const WIDTH = 1080;
const HEIGHT = 1920;
const FPS = 30;
const MAX_STRING = 80;

const isObject = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
const num = (v, lo, hi) => typeof v === "number" && Number.isFinite(v) && v >= lo && v <= hi;

/** A link the service may fetch from or upload to: https, on the one storage host. */
export function allowedUrl(value, host) {
  if (typeof value !== "string" || value.length > 4000) return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.hostname === host && !url.username && !url.password;
  } catch {
    return false;
  }
}

/**
 * Checks a render request and returns it tidied, or throws with a short code.
 * `host` is the only place files come from and go to.
 */
export function checkRequest(body, host) {
  const fail = () => {
    throw Object.assign(new Error("bad_request"), { code: "bad_request" });
  };
  if (!isObject(body) || !host) fail();
  if (body.length !== 15 && body.length !== 30) fail();
  if (!Array.isArray(body.shots) || body.shots.length < 2 || body.shots.length > 12) fail();
  const shots = body.shots.map((s) => {
    if (!isObject(s) || !allowedUrl(s.url, host)) fail();
    if (s.kind !== "photo" && s.kind !== "clip") fail();
    if (!num(s.seconds, 0.5, 8)) fail();
    return { url: s.url, kind: s.kind, seconds: s.seconds };
  });
  if (!Array.isArray(body.overlays) || body.overlays.length > 4) fail();
  const overlays = body.overlays.map((o) => {
    if (!isObject(o) || !Object.hasOwn(PIECES, o.piece)) fail();
    if (o.from !== "start" && o.from !== "end") fail();
    if (!num(o.at, 0, 30) || !num(o.seconds, 0.5, 10) || !isObject(o.props)) fail();
    const rule = PIECES[o.piece];
    const props = {};
    for (const [key, value] of Object.entries(o.props)) {
      if (rule.strings.includes(key)) {
        if (typeof value !== "string" || value.length > MAX_STRING) fail();
        props[key] = value;
      } else if (Object.hasOwn(rule.numbers, key)) {
        const [lo, hi] = rule.numbers[key];
        if (!num(value, lo, hi)) fail();
        props[key] = value;
      } else {
        fail();
      }
    }
    return { piece: o.piece, from: o.from, at: o.at, seconds: o.seconds, props };
  });
  if (!isObject(body.upload) || !allowedUrl(body.upload.url, host)) fail();
  return { length: body.length, shots, overlays, upload: { url: body.upload.url } };
}

/**
 * How long each shot really runs: a clip shorter than its slot gives what it
 * has, and is taken from its middle.
 */
export function cutShots(shots) {
  return shots.map((s) => {
    if (s.kind === "photo") return { ...s, start: 0, run: s.seconds };
    const have =
      Number.isFinite(s.sourceSeconds) && s.sourceSeconds > 0 ? s.sourceSeconds : s.seconds;
    const run = Math.min(s.seconds, have);
    return { ...s, start: Math.max(0, (have - run) / 2), run };
  });
}

const f3 = (n) => (Math.round(n * 1000) / 1000).toString();

/**
 * The ffmpeg arguments that join the shots (with `file` set to each local
 * path) into one 1080x1920, 30 fps track with a silent sound track. Photos get
 * a slow push in; clips play from their middle.
 */
export function trackArgs(cut, out) {
  const args = ["-nostdin", "-v", "error", "-y"];
  const filters = [];
  cut.forEach((s, i) => {
    if (s.kind === "photo") {
      args.push("-i", s.file);
      const frames = Math.max(1, Math.round(s.run * FPS));
      filters.push(
        `[${i}:v]scale=${WIDTH * 2}:${HEIGHT * 2}:force_original_aspect_ratio=increase,` +
          `crop=${WIDTH * 2}:${HEIGHT * 2},setsar=1,` +
          `zoompan=z='min(zoom+0.0006,1.06)':d=${frames}:x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':s=${WIDTH}x${HEIGHT}:fps=${FPS},` +
          `trim=duration=${f3(s.run)},setpts=PTS-STARTPTS,format=yuv420p[v${i}]`,
      );
    } else {
      args.push("-ss", f3(s.start), "-t", f3(s.run), "-i", s.file);
      filters.push(
        `[${i}:v]scale=${WIDTH}:${HEIGHT}:force_original_aspect_ratio=increase,` +
          `crop=${WIDTH}:${HEIGHT},setsar=1,fps=${FPS},` +
          `trim=duration=${f3(s.run)},setpts=PTS-STARTPTS,format=yuv420p[v${i}]`,
      );
    }
  });
  const total = cut.reduce((sum, s) => sum + s.run, 0);
  args.push(
    "-f",
    "lavfi",
    "-t",
    f3(total),
    "-i",
    "anullsrc=channel_layout=stereo:sample_rate=48000",
  );
  filters.push(`${cut.map((_, i) => `[v${i}]`).join("")}concat=n=${cut.length}:v=1:a=0[v]`);
  args.push(
    "-filter_complex",
    filters.join(";"),
    "-map",
    "[v]",
    "-map",
    `${cut.length}:a`,
    "-c:v",
    "libx264",
    "-crf",
    "17",
    "-preset",
    "veryfast",
    "-pix_fmt",
    "yuv420p",
    "-r",
    String(FPS),
    "-c:a",
    "aac",
    "-b:a",
    "128k",
    "-shortest",
    "-movflags",
    "+faststart",
    out,
  );
  return { args, seconds: total };
}

/** The overlays on the real timeline: start and end in seconds, inside the reel. */
export function placeOverlays(overlays, total) {
  return overlays
    .map((o) => {
      const start = o.from === "start" ? o.at : total - o.at;
      const end = Math.min(start + o.seconds, total - 0.05);
      return {
        piece: o.piece,
        start: Math.round(Math.max(0, start) * 100) / 100,
        end: Math.round(end * 100) / 100,
        props: o.props,
      };
    })
    .filter((o) => o.end - o.start >= 0.5);
}

/**
 * The project files ContentSkills' footage mode reads, for a track we cut
 * ourselves. Its own start (footage.mjs) looks for a face and stops without
 * one; a maker's reel often has none, so the face track is empty and the
 * captions band is dark (there are no words to caption).
 */
export function projectFiles(captions, overlays, total) {
  return {
    "words.json": { words: [] },
    "faces.json": {
      duration: total,
      fps: 30,
      width: WIDTH,
      height: HEIGHT,
      track: [],
      bounds: { x: 0, y: 0, w: 0, h: 0 },
      captionBand: { light: 0, samples: 0 },
    },
    "storyboard.json": {
      title: "reel",
      theme: "lifestyle",
      captions,
      footage: { file: "footage.mp4", duration: total, uncut: true },
      zooms: [],
      effects: [],
      transitions: [],
      overlays: placeOverlays(overlays, total),
      noVoice: true,
    },
  };
}

/** The last encode: small enough to post, quick to start playing. */
export function finishArgs(input, out) {
  return [
    "-nostdin",
    "-v",
    "error",
    "-y",
    "-i",
    input,
    "-c:v",
    "libx264",
    "-preset",
    "medium",
    "-crf",
    "23",
    "-maxrate",
    "8M",
    "-bufsize",
    "16M",
    "-pix_fmt",
    "yuv420p",
    "-c:a",
    "aac",
    "-b:a",
    "128k",
    "-movflags",
    "+faststart",
    out,
  ];
}
