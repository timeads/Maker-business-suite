// Films a video source (render/sources/<name>/index.html): opens the page in
// Chrome with the network shut, steps it one frame at a time and hands every
// picture to ffmpeg, then takes the sound the page made. Plain Node, talking
// Chrome's own DevTools protocol over its built-in WebSocket.
//
// What a source's page has to offer, once its settings are put in place under
// the name its source.json gives (`film.global`), before any of it runs:
//   filmStart()          begin
//   filmFrame(quality)   step one frame, answer it as a JPEG data address
//   filmSound()          all the sound so far: 16-bit stereo, base64
import { spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

/** No page may reach anything but its own files, and pictures are drawn without a graphics card. */
export const CHROME_FLAGS = [
  "--headless",
  "--remote-debugging-port=0",
  "--host-resolver-rules=MAP * ~NOTFOUND",
  "--use-gl=angle",
  "--use-angle=swiftshader",
  "--enable-unsafe-swiftshader",
  "--force-color-profile=srgb",
  "--hide-scrollbars",
  "--mute-audio",
  "--no-first-run",
  "--disable-background-networking",
  "--allow-file-access-from-files",
];

function openChrome(profile) {
  const child = spawn(
    process.env.CHROME_PATH ?? "chrome-headless-shell",
    [...CHROME_FLAGS, `--user-data-dir=${profile}`, "about:blank"],
    { stdio: ["ignore", "ignore", "pipe"], detached: true },
  );
  const address = new Promise((resolve, reject) => {
    let said = "";
    const timer = setTimeout(() => reject(new Error("Chrome didn't start")), 60_000);
    child.stderr.on("data", (chunk) => {
      if (said.length < 20_000) said += chunk;
      const found = /DevTools listening on (ws:\/\/\S+)/.exec(said);
      if (found) {
        clearTimeout(timer);
        resolve(found[1]);
      }
    });
    child.on("error", reject);
    child.on("close", () => {
      clearTimeout(timer);
      reject(new Error(`Chrome stopped: ${said.slice(-500)}`));
    });
  });
  const close = () => {
    try {
      process.kill(-child.pid, "SIGKILL");
    } catch {
      // Already gone.
    }
  };
  return { address, close };
}

/** A DevTools connection: `send` asks and waits; `errors` keeps what the page complained of. */
async function connect(address) {
  const socket = new WebSocket(address);
  await new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = () => reject(new Error("Chrome didn't answer"));
  });
  let id = 0;
  const waiting = new Map();
  const events = new Map();
  const errors = [];
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    if (message.id) {
      const { resolve, reject } = waiting.get(message.id) ?? {};
      waiting.delete(message.id);
      if (message.error) reject?.(new Error(message.error.message));
      else resolve?.(message.result);
      return;
    }
    if (message.method === "Runtime.exceptionThrown") {
      const d = message.params.exceptionDetails;
      errors.push(String(d.exception?.description ?? d.text).slice(0, 400));
    }
    if (message.method === "Runtime.consoleAPICalled" && message.params.type === "error") {
      errors.push(
        message.params.args
          .map((a) => a.value ?? a.description ?? "")
          .join(" ")
          .slice(0, 400),
      );
    }
    events.get(message.method)?.();
  };
  socket.onclose = () => {
    for (const { reject } of waiting.values()) reject(new Error("Chrome went away"));
    waiting.clear();
  };
  return {
    errors,
    send(method, params = {}, sessionId) {
      return new Promise((resolve, reject) => {
        waiting.set(++id, { resolve, reject });
        socket.send(JSON.stringify({ id, method, params, sessionId }));
      });
    },
    once: (method) => new Promise((resolve) => events.set(method, resolve)),
    close: () => socket.close(),
  };
}

/** Pictures in, the finished picture track out: encoded once, small enough to post. */
function encoder(fps, out) {
  const child = spawn(
    "ffmpeg",
    ["-nostdin", "-v", "error", "-y", "-f", "image2pipe", "-c:v", "mjpeg"].concat(
      ["-framerate", String(fps), "-i", "pipe:0", "-c:v", "libx264", "-preset", "fast"],
      ["-crf", "20", "-maxrate", "10M", "-bufsize", "20M", "-pix_fmt", "yuv420p"],
      ["-r", String(fps), out],
    ),
    { stdio: ["pipe", "ignore", "pipe"] },
  );
  // ffmpeg stopping early breaks the pipe; `done` says why.
  child.stdin.on("error", () => {});
  let tail = "";
  child.stderr.on("data", (chunk) => (tail = (tail + chunk).slice(-2000)));
  const done = new Promise((resolve, reject) => {
    child.on("error", reject);
    child.on("close", (code) =>
      code === 0 ? resolve() : reject(new Error(`ffmpeg exited ${code}: ${tail}`)),
    );
  });
  done.catch(() => {});
  return {
    write: (picture) =>
      child.stdin.write(picture)
        ? Promise.resolve()
        : Promise.race([new Promise((resolve) => child.stdin.once("drain", resolve)), done]),
    finish: () => {
      child.stdin.end();
      return done;
    },
    stop: () => child.kill("SIGKILL"),
  };
}

/**
 * Films `film.seconds` of the page at `dir`/index.html into `video` (no
 * sound) and `sound` (raw 16-bit stereo). Answers the errors the page threw.
 */
export async function filmSource({ dir, global, film, seconds, video, sound, limitMs }) {
  const profile = await mkdtemp(join(tmpdir(), "film-"));
  const chrome = openChrome(profile);
  const pictures = encoder(film.fps, video);
  const deadline = Date.now() + limitMs;
  let link;
  const late = setTimeout(() => chrome.close(), limitMs);
  try {
    link = await connect(await chrome.address);
    const { targetId } = await link.send("Target.createTarget", {
      url: "about:blank",
      width: film.w,
      height: film.h,
    });
    const { sessionId } = await link.send("Target.attachToTarget", { targetId, flatten: true });
    const send = (method, params) => link.send(method, params, sessionId);
    await send("Page.enable");
    await send("Runtime.enable");
    await send("Page.addScriptToEvaluateOnNewDocument", {
      source: `self[${JSON.stringify(global)}]=${JSON.stringify(film)}`,
    });
    const loaded = link.once("Page.loadEventFired");
    await send("Page.navigate", { url: pathToFileURL(join(dir, "index.html")).href });
    await loaded;
    const ask = async (expression) => {
      const { result, exceptionDetails: broke } = await send("Runtime.evaluate", {
        expression,
        awaitPromise: true,
        returnByValue: true,
      });
      if (broke) {
        throw new Error(`the page broke: ${broke.exception?.description ?? broke.text}`);
      }
      return result.value;
    };
    // The page's own typeface has to be in before it is drawn with.
    await ask(
      "Promise.all([...document.fonts].map(f=>f.load())).then(()=>document.fonts.ready).then(()=>1)",
    );
    await ask("filmStart()");
    const frames = Math.round(seconds * film.fps);
    for (let n = 0; n < frames; n++) {
      if (Date.now() > deadline) throw new Error("filming took too long");
      const picture = await ask("filmFrame(.93)");
      const comma = String(picture).indexOf(",");
      if (comma < 0) throw new Error("the page gave no picture");
      await pictures.write(Buffer.from(picture.slice(comma + 1), "base64"));
    }
    await writeFile(sound, Buffer.from(await ask("filmSound()"), "base64"));
    await pictures.finish();
    return { errors: link.errors };
  } finally {
    clearTimeout(late);
    pictures.stop();
    link?.close();
    chrome.close();
    await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}
