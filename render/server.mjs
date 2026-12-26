// The reel render service (docs/reels-plan.md). Plain Node, no dependencies.
//
//   POST /render   one reel: fetch the shots from signed links, join them,
//                  decorate them with ContentSkills' footage mode, shrink the
//                  file and PUT it to the one signed upload link.
//   POST /film     one video from a video source in sources/ (its own
//                  pictures and sound), measured before it goes anywhere:
//                  one that fails the technical check is never uploaded
//                  (docs/social-autopilot.md)
//   POST /look     stills from one finished video, for the reviewer
//   GET  /health   {ok, busy}
//
// It holds no secrets but its own RENDER_TOKEN and has no database: the
// worker hands it short-lived links, and it only fetches from and uploads to
// RENDER_STORAGE_HOST. One reel at a time; a second request while busy is
// answered 409. Links are never logged.
import { spawn } from "node:child_process";
import { randomBytes, timingSafeEqual, createHash } from "node:crypto";
import { copyFile, mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  clippedShare,
  gainFor,
  loudnessArgs,
  measureArgs,
  overBy,
  problemsIn,
  readLoudness,
  readMeasures,
  readProbe,
} from "./check.mjs";
import { filmSource } from "./film.mjs";
import { checkLook, stillArgs, stillTimes } from "./look.mjs";
import { checkRequest, cutShots, finishArgs, projectFiles, trackArgs } from "./plan.mjs";
import { checkFilm, joinArgs, loadSources } from "./sources.mjs";

const TOKEN = process.env.RENDER_TOKEN ?? "";
const HOST = process.env.RENDER_STORAGE_HOST ?? "";
const PIPELINE = process.env.PIPELINE_DIR ?? "/home/worker/pipeline";
const PORT = Number(process.env.PORT ?? 8080);
const MAX_BODY = 64 * 1024;
const MAX_FILE = 60 * 1024 * 1024;
const JOB_LIMIT_MS = 15 * 60 * 1000;
/** How often a long job says it is still going. Node's fetch hangs up after 5 minutes of nothing. */
const STILL_HERE_MS = Number(process.env.STILL_HERE_MS ?? 60_000);
const SOURCES = loadSources();

if (TOKEN.length < 24 || !HOST) {
  console.error("render: RENDER_TOKEN (24+ characters) and RENDER_STORAGE_HOST are needed.");
  process.exit(1);
}

let busy = false;

const digest = (s) => createHash("sha256").update(s).digest();
function authorised(header) {
  const given = /^Bearer (.+)$/.exec(header ?? "")?.[1] ?? "";
  return timingSafeEqual(digest(given), digest(TOKEN));
}

class Problem extends Error {
  constructor(code, detail) {
    super(code);
    this.code = code;
    this.detail = detail;
  }
}

function run(command, args, { cwd, timeout = JOB_LIMIT_MS, env, keep: most = 6000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, env: { ...process.env, ...env } });
    let tail = "";
    const keep = (chunk) => {
      tail = (tail + chunk.toString()).slice(-most);
    };
    child.stdout.on("data", keep);
    child.stderr.on("data", keep);
    const timer = setTimeout(() => child.kill("SIGKILL"), timeout);
    child.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(tail);
      else reject(Object.assign(new Error(`${command} exited ${code}`), { tail }));
    });
  });
}

async function fetchTo(url, path) {
  const res = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(120_000) });
  if (!res.ok || !res.body) throw new Problem("fetch", `status ${res.status}`);
  const length = Number(res.headers.get("content-length") ?? 0);
  if (length > MAX_FILE) throw new Problem("fetch", "too large");
  const chunks = [];
  let size = 0;
  for await (const chunk of res.body) {
    size += chunk.length;
    if (size > MAX_FILE) throw new Problem("fetch", "too large");
    chunks.push(chunk);
  }
  await writeFile(path, Buffer.concat(chunks));
}

async function seconds(path) {
  const out = await run("ffprobe", [
    "-v",
    "error",
    "-show_entries",
    "format=duration",
    "-of",
    "default=nw=1:nk=1",
    path,
  ]);
  const n = Number.parseFloat(out.trim().split("\n").pop() ?? "");
  return Number.isFinite(n) ? n : NaN;
}

/** The theme's own first caption style (there are no words to caption). */
async function captionStyle() {
  const file = join(PIPELINE, "library/themes/lifestyle/captions/catalog.json");
  const catalog = JSON.parse(await readFile(file, "utf8"));
  return catalog.items?.[0]?.id ?? "soft-word";
}

async function upload(url, file) {
  const res = await fetch(url, {
    method: "PUT",
    headers: { "content-type": "video/mp4", "cache-control": "max-age=3600" },
    body: await readFile(file),
    redirect: "error",
    signal: AbortSignal.timeout(180_000),
  });
  if (!res.ok) throw new Problem("upload", `status ${res.status}`);
}

/** Runs a measuring pass: what ffmpeg said, and the small pictures it piped out. */
function listen(args) {
  return new Promise((resolve, reject) => {
    const child = spawn("ffmpeg", args, { stdio: ["ignore", "pipe", "pipe"] });
    const pictures = [];
    let said = "";
    child.stdout.on("data", (chunk) => pictures.push(chunk));
    child.stderr.on("data", (chunk) => (said += chunk));
    const timer = setTimeout(() => child.kill("SIGKILL"), 5 * 60 * 1000);
    child.on("error", reject);
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve({ said, pictures: Buffer.concat(pictures) });
      else reject(new Error(`ffmpeg exited ${code}: ${said.slice(-1500)}`));
    });
  });
}

/** Films a source, evens out its sound, checks the finished file and only then sends it up. */
async function film(job) {
  const work = await mkdtemp(join(tmpdir(), "film-"));
  try {
    const video = join(work, "video.mp4");
    const sound = join(work, "sound.pcm");
    const finished = join(work, "finished.mp4");
    const { errors } = await filmSource({ ...job, video, sound, limitMs: JOB_LIMIT_MS });
    if (errors.length > 0) console.error(`render: the source said: ${errors[0]}`);

    // A check that breaks is a fail, not a pass.
    let figures;
    try {
      const raw = await readFile(sound);
      const samples = new Int16Array(raw.buffer, raw.byteOffset, raw.length >> 1);
      const before = readLoudness((await listen(loudnessArgs(sound, job.sampleRate))).said);
      let gain = gainFor(before);
      // Measured again each time it's made: twice more at most.
      for (let tries = 0; tries < 3; tries++) {
        await run("ffmpeg", joinArgs({ ...job, video, sound, gain, out: finished }));
        const [{ said, pictures }, probe] = await Promise.all([
          listen(measureArgs(finished)),
          run(
            "ffprobe",
            ["-v", "error", "-show_streams", "-show_format", "-of", "json", finished],
            {
              keep: Infinity,
            },
          ),
        ]);
        figures = {
          ...readProbe(JSON.parse(probe)),
          ...readMeasures(said, pictures, job.film.fps),
          clipped: clippedShare(samples),
          pageErrors: errors.length,
          gain,
        };
        const over = overBy(figures.peak);
        if (!over) break;
        gain = Math.round((gain - over) * 10) / 10;
      }
    } catch (err) {
      throw new Problem("check", err.tail ?? err.message);
    }
    const problems = problemsIn(figures, {
      seconds: job.seconds,
      fps: job.film.fps,
      width: job.film.w,
      height: job.film.h,
    });
    if (problems.length > 0) {
      throw Object.assign(new Problem("check", problems.join(", ")), { problems, figures });
    }
    await upload(job.upload.url, finished);
    return { ok: true, seconds: job.seconds, bytes: figures.bytes, problems, figures };
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

/** Stills from a finished video, as JPEGs in base64, with when each one is. */
async function look(job) {
  const work = await mkdtemp(join(tmpdir(), "look-"));
  try {
    const file = join(work, "video.mp4");
    await fetchTo(job.url, file);
    const length = await seconds(file).catch(() => NaN);
    if (!(length > 0)) throw new Problem("media", "no length");
    const stills = [];
    for (const at of stillTimes(length)) {
      const still = join(work, "still.jpg");
      // One that comes out empty mustn't be mistaken for the one before it.
      await rm(still, { force: true });
      try {
        await run("ffmpeg", stillArgs(file, at, still), { timeout: 60_000 });
        stills.push({ at, jpeg: (await readFile(still)).toString("base64") });
      } catch (err) {
        throw new Problem("media", err.tail ?? err.message);
      }
    }
    return { ok: true, seconds: length, stills };
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

async function render(job) {
  const work = await mkdtemp(join(tmpdir(), "reel-"));
  const project = `reel-${randomBytes(6).toString("hex")}`;
  const projectDir = join(PIPELINE, "projects", project);
  try {
    // 1. The shots, from the signed links.
    const shots = [];
    for (const [i, s] of job.shots.entries()) {
      const file = join(work, `shot-${i}`);
      await fetchTo(s.url, file);
      const shot = { kind: s.kind, seconds: s.seconds, file };
      if (s.kind === "clip") {
        shot.sourceSeconds = await seconds(file);
        if (!(shot.sourceSeconds > 0)) throw new Problem("media", `shot ${i} has no length`);
      }
      shots.push(shot);
    }

    // 2. One tall track.
    const track = join(work, "track.mp4");
    const { args, seconds: total } = trackArgs(cutShots(shots), track);
    await run("ffmpeg", args).catch((err) => {
      throw new Problem("media", err.tail);
    });

    // 3. ContentSkills' footage mode: no voice, our overlays only. The person's
    // press of "Make a reel" is the storyboard's approval.
    let made = "";
    try {
      await mkdir(projectDir, { recursive: true });
      await copyFile(track, join(projectDir, "footage.mp4"));
      const files = projectFiles(await captionStyle(), job.overlays, total);
      for (const [name, content] of Object.entries(files)) {
        await writeFile(join(projectDir, name), JSON.stringify(content, null, 1));
      }
      await run("node", ["pipeline/approve.mjs", project], { cwd: PIPELINE });
      made = await run(
        "node",
        ["pipeline/make.mjs", project, "--scale", "1", "--no-cache", "--qa-warn"],
        { cwd: PIPELINE },
      );
    } catch (err) {
      throw new Problem("render", err.tail ?? String(err));
    }

    // 4. Small enough to post.
    const finished = join(work, "reel.mp4");
    await run("ffmpeg", finishArgs(join(projectDir, "out", "cut.mp4"), finished)).catch((err) => {
      throw new Problem("render", err.tail);
    });
    const bytes = (await stat(finished)).size;
    const length = await seconds(finished);

    // 5. Up to the one upload link.
    await upload(job.upload.url, finished);

    const qa = made
      .split("\n")
      .filter((line) => /\b(warn|fail|pass)/i.test(line))
      .slice(-8)
      .map((line) => line.trim().slice(0, 200));
    return { ok: true, seconds: Math.round(length * 10) / 10, bytes, qa };
  } finally {
    await rm(work, { recursive: true, force: true });
    await rm(projectDir, { recursive: true, force: true });
  }
}

/**
 * A second of test picture and sound, joined and measured with the very
 * commands a video gets: a machine whose ffmpeg can't do it never starts.
 */
async function tryTools() {
  const work = await mkdtemp(join(tmpdir(), "try-"));
  try {
    const video = join(work, "video.mp4");
    const sound = join(work, "sound.pcm");
    const out = join(work, "finished.mp4");
    const make = ["-nostdin", "-v", "error", "-f", "lavfi", "-i"];
    const picture = ["testsrc2=s=108x192:r=30:d=1", "-c:v", "libx264", "-pix_fmt", "yuv420p"];
    await run("ffmpeg", [...make, ...picture, video]);
    await run("ffmpeg", [...make, "sine=d=1:r=44100", "-ac", "2", "-f", "s16le", sound]);
    const { loudness } = readLoudness((await listen(loudnessArgs(sound, 44100))).said);
    const job = { video, sound, sampleRate: 44100, seconds: 1, gain: 0, out };
    await run("ffmpeg", joinArgs(job));
    const { said, pictures } = await listen(measureArgs(out));
    const figures = readMeasures(said, pictures, 30);
    if (!Number.isFinite(loudness) || !Number.isFinite(figures.loudness)) {
      throw new Error("no loudness could be read");
    }
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

function reply(res, status, body) {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

/** What can be asked for, one at a time. */
const JOBS = {
  "/render": { check: (b) => checkRequest(b, HOST), run: render, did: "made", what: "reel" },
  "/film": { check: (b) => checkFilm(b, HOST, SOURCES), run: film, did: "made", what: "video" },
  "/look": { check: (b) => checkLook(b, HOST), run: look, did: "looked at", what: "video" },
};

const server = createServer((req, res) => {
  if (req.method === "GET" && req.url === "/health") return reply(res, 200, { ok: true, busy });
  const kind = req.method === "POST" && Object.hasOwn(JOBS, req.url) ? JOBS[req.url] : null;
  if (!kind) return reply(res, 404, { ok: false });
  if (!authorised(req.headers.authorization)) return reply(res, 401, { ok: false });
  if (busy) return reply(res, 409, { ok: false, code: "busy" });
  busy = true;
  const chunks = [];
  let size = 0;
  let answered = false;
  // Answers once. The service stays busy until the render itself has stopped,
  // even when the answer had to go first.
  const answer = (status, body) => {
    if (answered) return;
    answered = true;
    // Once a long job has said it is still going, `ok` alone says how it went.
    if (res.headersSent) res.end(JSON.stringify(body));
    else reply(res, status, body);
  };
  const refuse = (status) => {
    answer(status, { ok: false, code: "bad_request" });
    busy = false;
  };
  req.on("data", (chunk) => {
    size += chunk.length;
    if (size > MAX_BODY) {
      refuse(413);
      req.destroy();
    } else chunks.push(chunk);
  });
  req.on("error", () => refuse(400));
  req.on("end", async () => {
    if (answered) return;
    let job;
    try {
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      job = kind.check(body);
    } catch {
      return refuse(400);
    }
    const started = Date.now();
    const timer = setTimeout(
      () => answer(504, { ok: false, code: "render" }),
      JOB_LIMIT_MS + 60_000,
    );
    // Spaces before the answer, which JSON allows.
    const stillHere = setInterval(() => {
      if (answered) return;
      if (!res.headersSent) res.writeHead(200, { "content-type": "application/json" });
      res.write(" ");
    }, STILL_HERE_MS);
    try {
      const out = await kind.run(job);
      console.log(
        `render: ${kind.did} a ${out.seconds}s ${kind.what} in ${Math.round((Date.now() - started) / 1000)}s`,
      );
      answer(200, out);
    } catch (err) {
      const code = err instanceof Problem ? err.code : "render";
      console.error(`render: ${code}: ${String(err.detail ?? err.message ?? "").slice(-1500)}`);
      answer(code === "bad_request" ? 400 : 422, {
        ok: false,
        code,
        problems: err.problems,
        figures: err.figures,
      });
    } finally {
      clearTimeout(timer);
      clearInterval(stillHere);
      busy = false;
    }
  });
});

await tryTools().catch((err) => {
  console.error(`render: ffmpeg here can't check a video: ${err.tail ?? err.message}`);
  process.exit(1);
});
await mkdir(join(PIPELINE, "projects"), { recursive: true });
server.requestTimeout = JOB_LIMIT_MS + 120_000;
server.headersTimeout = 60_000;
// Railway's private network is IPv6; a machine without it listens on IPv4.
server.on("listening", () => {
  const where = server.address();
  console.log(`render: listening on ${where.address} ${where.port}`);
});
server.once("error", (err) => {
  if (err.code !== "EAFNOSUPPORT") throw err;
  server.listen(PORT, "0.0.0.0");
});
server.listen(PORT, process.env.LISTEN_HOST ?? "::");
