// Brings the studio's current files over from its own repository, timeads/unwell-studio:
//
//   node render/studio-sync.mjs ../unwell-studio
//
// `render/studio` is a copy: change the studio in its own repository, then run this. A file
// the render service already has, unchanged, under the folder `studio.json` names (mostly the
// museums' pictures) isn't kept twice; it is served from there. `sources/` is never written to.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

/** The studio's own sign-in and what makes it an app on a phone: the suite has both already. */
const LEFT_OUT = /^(account\/|app\.webmanifest$|icon-\d+\.png$)/;
/** What the suite adds: which folder stands for which source, and licences kept beside their files. */
const OURS = /^(studio\.json|apps\/mp4-muxer-LICENSE\.txt|loom\/lamejs-LICENSE\.txt)$/;

/** Where one of the studio's files really is: here in the copy, or beside the render service's own. */
export function studioPath(file, render = import.meta.dirname) {
  const own = join(render, "studio", file);
  if (existsSync(own)) return own;
  const { folders } = JSON.parse(readFileSync(join(render, "studio/studio.json"), "utf8"));
  const [folder, ...rest] = file.split("/");
  const shared = folders[folder] && join(render, "sources", folders[folder], ...rest);
  return shared && existsSync(shared) ? shared : null;
}

const files = (dir) =>
  readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name).slice(dir.length + 1));

export function sync(from, render) {
  const pages = join(from, "public");
  const studio = join(render, "studio");
  const about = JSON.parse(readFileSync(join(studio, "studio.json"), "utf8"));
  const wanted = files(pages).filter((file) => !LEFT_OUT.test(file));
  for (const file of files(studio)) if (!OURS.test(file)) rmSync(join(studio, file));
  let shared = 0;
  for (const file of wanted) {
    const bytes = readFileSync(join(pages, file));
    const [folder, ...rest] = file.split("/");
    const source = rest.length > 0 && about.folders[folder];
    const twin = source && join(render, "sources", source, ...rest);
    if (twin && existsSync(twin) && readFileSync(twin).equals(bytes)) {
      shared++;
      continue;
    }
    mkdirSync(dirname(join(studio, file)), { recursive: true });
    writeFileSync(join(studio, file), bytes);
  }
  const git = (...args) => execFileSync("git", ["-C", from, ...args], { encoding: "utf8" }).trim();
  about.version = git("rev-parse", "HEAD");
  writeFileSync(join(studio, "studio.json"), JSON.stringify(about, null, 2) + "\n");
  return { copied: wanted.length - shared, shared, changed: git("status", "--porcelain") !== "" };
}

if (process.argv[1] === import.meta.filename) {
  const from = process.argv[2];
  if (!from)
    throw new Error("Say where the studio is: node render/studio-sync.mjs <its repository>");
  const done = sync(from, import.meta.dirname);
  if (done.changed) console.warn("That folder has changes that aren't committed; they came along.");
  console.log(`${done.copied} files copied, ${done.shared} already here.`);
}
