// The technical check on a finished video (docs/social-autopilot.md): what is
// measured, and what counts as wrong. ffmpeg does the measuring in one pass
// over the finished file; everything here is pure. No model. Anything that
// can't be measured counts as wrong.

/** The small picture every frame is shrunk to for the flashing measure. */
export const GRID = { w: 27, h: 48 };

export const LIMITS = {
  /** Loudness aimed for, and how far off a finished video may be (LUFS). */
  loudness: -14,
  quietest: -30,
  peak: -1.5,
  /** Seconds of silence, black or a frozen picture that count as wrong. */
  silence: 2,
  black: 1,
  frozen: 2,
  /** How far picture and sound may differ in length, in seconds. */
  drift: 0.15,
  /** Flashes in any one second (WCAG 2.3.1: three at most). */
  flashes: 3,
  bytes: 50 * 1024 * 1024,
};

// `framelog=verbose` keeps ebur128 from printing every frame. `quiet` would too,
// but only from ffmpeg 6 on, and the service's image has 5.1.

/** The one pass: decodes all of it, prints what the filters find, and pipes small pictures out. */
export function measureArgs(file) {
  return [
    "-nostdin",
    "-hide_banner",
    "-nostats",
    "-xerror",
    "-err_detect",
    "explode",
    "-i",
    file,
    "-filter_complex",
    `[0:v]split[a][b];[a]blackdetect=d=${LIMITS.black}:pix_th=0.08,` +
      `freezedetect=n=0.0005:d=${LIMITS.frozen},nullsink;` +
      `[b]scale=${GRID.w}:${GRID.h}:flags=area,format=rgb24[small];` +
      `[0:a]silencedetect=n=-50dB:d=${LIMITS.silence},ebur128=peak=true:framelog=verbose[sound]`,
    "-map",
    "[small]",
    "-f",
    "rawvideo",
    "pipe:1",
    "-map",
    "[sound]",
    "-f",
    "null",
    "-",
  ];
}

/** Only the loudness of the raw sound, before it is evened out. */
export function loudnessArgs(sound, sampleRate) {
  return ["-nostdin", "-hide_banner", "-nostats", "-f", "s16le", "-ar", String(sampleRate)].concat([
    "-ac",
    "2",
    "-i",
    sound,
    "-af",
    "ebur128=peak=true:framelog=verbose",
    "-f",
    "null",
    "-",
  ]);
}

const last = (text, pattern) => {
  const found = [...text.matchAll(pattern)].pop();
  return found ? Number(found[1]) : NaN;
};

/** Loudness and highest peak from ebur128's summary. Silence reads as -Infinity or -70. */
export function readLoudness(said) {
  const summary = said.slice(said.lastIndexOf("Summary:"));
  const peak = /Peak:\s+(-?inf|-?[\d.]+) dBFS/.exec(summary)?.[1];
  return {
    loudness: last(summary, /I:\s+(-?[\d.]+) LUFS/g),
    peak: peak === undefined ? NaN : peak === "-inf" ? -Infinity : Number(peak),
  };
}

/** The change in dB that brings the sound to the loudness aimed for without passing the peak. */
export function gainFor({ loudness, peak }) {
  if (!Number.isFinite(loudness) || !Number.isFinite(peak)) return 0;
  return Math.round(Math.min(LIMITS.loudness - loudness, LIMITS.peak - peak, 20) * 10) / 10;
}

/** Encoding can push sharp sounds past full scale: how much further to turn it down, or 0. */
export function overBy(peak) {
  return peak > 0 ? Math.ceil((peak - LIMITS.peak) * 10) / 10 : 0;
}

/** The share of samples stuck at full scale, three or more in a row (16-bit stereo). */
export function clippedShare(samples) {
  let stuck = 0;
  for (let side = 0; side < 2; side++) {
    let run = 0;
    for (let i = side; i <= samples.length + 1; i += 2) {
      if (i < samples.length && Math.abs(samples[i]) >= 32760) run++;
      else {
        if (run >= 3) stuck += run;
        run = 0;
      }
    }
  }
  return samples.length ? stuck / samples.length : 0;
}

const LINEAR = Float64Array.from({ length: 256 }, (_, i) => {
  const v = i / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
});

/**
 * The most flashes in any one second, by WCAG's definition: a pair of opposing
 * changes in brightness of a tenth or more where the darker side is under 0.8,
 * or the same to and from saturated red, over a quarter of the picture at
 * once. Changes that spread over up to three frames count as one.
 */
export function countFlashes(pictures, fps, grid = GRID) {
  const cells = grid.w * grid.h;
  const frames = Math.floor(pictures.length / (cells * 3));
  const kinds = [
    { need: 0.1, ends: new Float64Array(cells), way: new Int8Array(cells) },
    { need: 20, ends: new Float64Array(cells), way: new Int8Array(cells) },
  ].map((k) => ({ ...k, red: new Uint8Array(cells), when: new Int32Array(cells).fill(-99) }));
  let worst = 0;
  for (const [index, k] of kinds.entries()) {
    const turns = [];
    let lastWay = 0;
    for (let f = 0; f < frames; f++) {
      let up = 0;
      let down = 0;
      for (let c = 0; c < cells; c++) {
        const at = (f * cells + c) * 3;
        const r = LINEAR[pictures[at]];
        const g = LINEAR[pictures[at + 1]];
        const b = LINEAR[pictures[at + 2]];
        const value =
          index === 0 ? 0.2126 * r + 0.7152 * g + 0.0722 * b : Math.max(0, r - g - b) * 320;
        const red = r > 0.02 && r / (r + g + b) >= 0.8 ? 1 : 0;
        const from = k.ends[c];
        if (f === 0) {
          k.ends[c] = value;
          k.red[c] = red;
          continue;
        }
        const change = value - from;
        const way = Math.sign(change);
        if (way === k.way[c]) {
          // Further the same way: the far end moves along.
          k.ends[c] = value;
          k.red[c] = red;
        } else if (
          Math.abs(change) >= k.need &&
          (index === 0 ? Math.min(value, from) < 0.8 : red || k.red[c])
        ) {
          k.ends[c] = value;
          k.red[c] = red;
          k.way[c] = way;
          k.when[c] = f;
        }
        if (f - k.when[c] < 3) {
          if (k.way[c] > 0) up++;
          else if (k.way[c] < 0) down++;
        }
      }
      const way = up >= cells / 4 && up >= down ? 1 : down >= cells / 4 ? -1 : 0;
      if (way && way !== lastWay) {
        lastWay = way;
        turns.push(f);
      }
    }
    // Two opposing changes make one flash.
    for (let i = 0, start = 0; i < turns.length; i++) {
      while (turns[i] - turns[start] >= fps) start++;
      worst = Math.max(worst, Math.floor((i - start + 1) / 2));
    }
  }
  return worst;
}

/** The figures from ffprobe's answer (streams and format as JSON). */
export function readProbe(probe) {
  const video = probe?.streams?.find((s) => s.codec_type === "video");
  const audio = probe?.streams?.find((s) => s.codec_type === "audio");
  return {
    width: Number(video?.width),
    height: Number(video?.height),
    videoSeconds: Number(video?.duration),
    audioSeconds: Number(audio?.duration),
    bytes: Number(probe?.format?.size),
  };
}

/**
 * What is wrong with a finished video, as short codes; empty when it passed.
 * Written so that a figure that is missing or not a number fails.
 */
export function problemsIn(f, want) {
  const wrong = [];
  const need = (ok, code) => {
    if (ok !== true) wrong.push(code);
  };
  need(f.frames === want.seconds * want.fps, "unfinished");
  need(f.width === want.width && f.height === want.height, "shape");
  need(Math.abs(f.videoSeconds - want.seconds) <= LIMITS.drift, "length");
  need(f.bytes > 0 && f.bytes <= LIMITS.bytes, "weight");
  need(Math.abs(f.videoSeconds - f.audioSeconds) <= LIMITS.drift, "out_of_step");
  need(f.black === 0, "black");
  need(f.frozen === 0, "frozen");
  need(f.silent === 0 && f.loudness > -70, "silent");
  need(f.loudness >= LIMITS.quietest, "quiet");
  need(f.peak <= 0 && f.clipped <= 0.001, "clipped");
  need(f.flashes <= LIMITS.flashes, "flashing");
  need(f.pageErrors === 0, "app_error");
  return wrong;
}

/** Everything the one pass said, as figures. */
export function readMeasures(said, pictures, fps) {
  const count = (word) => said.split(word).length - 1;
  return {
    frames: pictures.length / (GRID.w * GRID.h * 3),
    black: count("black_start:"),
    frozen: count("freeze_start:"),
    silent: count("silence_start:"),
    ...readLoudness(said),
    flashes: countFlashes(pictures, fps),
  };
}
