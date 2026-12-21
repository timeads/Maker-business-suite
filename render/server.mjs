// The reel render service (docs/reels-plan.md). Plain Node, no dependencies.
//
//   POST /render   one reel: fetch the shots from signed links, join them,
//                  decorate them with ContentSkills' footage mode, shrink the
//                  file and PUT it to the one signed upload link.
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
import { checkRequest, cutShots, finishArgs, projectFiles, trackArgs } from "./plan.mjs";

const TOKEN = process.env.RENDER_TOKEN ?? "";
const HOST = process.env.RENDER_STORAGE_HOST ?? "";
const PIPELINE = process.env.PIPELINE_DIR ?? "/home/worker/pipeline";
const PORT = Number(process.env.PORT ?? 8080);
const MAX_BODY = 64 * 1024;
const MAX_FILE = 60 * 1024 * 1024;
const JOB_LIMIT_MS = 15 * 60 * 1000;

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

function run(command, args, { cwd, timeout = JOB_LIMIT_MS, env } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, env: { ...process.env, ...env } });
    let tail = "";
    const keep = (chunk) => {
      tail = (tail + chunk.toString()).slice(-6000);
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
    const res = await fetch(job.upload.url, {
      method: "PUT",
      headers: { "content-type": "video/mp4", "cache-control": "max-age=3600" },
      body: await readFile(finished),
      redirect: "error",
      signal: AbortSignal.timeout(180_000),
    });
    if (!res.ok) throw new Problem("upload", `status ${res.status}`);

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

function reply(res, status, body) {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

const server = createServer((req, res) => {
  if (req.method === "GET" && req.url === "/health") return reply(res, 200, { ok: true, busy });
  if (req.method !== "POST" || req.url !== "/render") return reply(res, 404, { ok: false });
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
    reply(res, status, body);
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
      job = checkRequest(JSON.parse(Buffer.concat(chunks).toString("utf8")), HOST);
    } catch {
      return refuse(400);
    }
    const started = Date.now();
    const timer = setTimeout(
      () => answer(504, { ok: false, code: "render" }),
      JOB_LIMIT_MS + 60_000,
    );
    try {
      const out = await render(job);
      console.log(
        `render: made a ${out.seconds}s reel in ${Math.round((Date.now() - started) / 1000)}s`,
      );
      answer(200, out);
    } catch (err) {
      const code = err instanceof Problem ? err.code : "render";
      console.error(`render: ${code}: ${String(err.detail ?? err.message ?? "").slice(-1500)}`);
      answer(code === "bad_request" ? 400 : 422, { ok: false, code });
    } finally {
      clearTimeout(timer);
      busy = false;
    }
  });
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
