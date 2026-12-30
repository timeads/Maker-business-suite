import path from "node:path";
import studio from "../../../render/studio/studio.json";
import type { VideoSource } from "./reel/sources";

/**
 * The studio (docs/social-studio.md): the live pages of the video sources
 * under one roof, where a person plays, records and sends a recording to
 * Assets. `render/studio` is a copy of its own repository (`render/studio-sync.mjs`); what it shares with the
 * render service is read from `render/sources`, under the names in `studio.json`.
 */
export const STUDIO_NAME = studio.name;

/** Whether a workspace has the studio: any app in it is switched on for videos. */
export function hasStudio(on: readonly Pick<VideoSource, "id">[]): boolean {
  const inside = new Set<string>(Object.values(studio.folders));
  return on.some((source) => inside.has(source.id));
}

/** The typefaces of the Type tab, packed into one file. No other data file is ever served. */
const TYPEFACES = "type/fonts.json";

/** What the studio is made of; a file of any other kind is never served. */
const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".woff2": "font/woff2",
  ".webp": "image/webp",
};

/**
 * Where a studio address may be read from, in order, and what it is served
 * as. Null for anything that isn't a plain path to a kind of file it has.
 */
export function studioFile(
  segments: readonly string[],
): { candidates: string[]; type: string; picture: boolean } | null {
  if (segments.length === 0 || segments.length > 4) return null;
  if (!segments.every((part) => /^[A-Za-z0-9][\w-]*(\.[\w-]+)*$/.test(part))) return null;
  const ext = path.posix.extname(segments[segments.length - 1]);
  const typefaces = segments.join("/") === TYPEFACES && "application/json; charset=utf-8";
  const type = Object.hasOwn(TYPES, ext) ? TYPES[ext] : typefaces || null;
  if (!type) return null;
  const candidates = [path.posix.join("render/studio", ...segments)];
  const folders: Record<string, string> = studio.folders;
  if (segments.length > 1 && Object.hasOwn(folders, segments[0])) {
    candidates.push(path.posix.join("render/sources", folders[segments[0]], ...segments.slice(1)));
  }
  return { candidates, type, picture: ext === ".webp" };
}

/**
 * The studio's pages run beside the signed-in app, so they may load only
 * their own files and Google's fonts, talk to nobody, and be framed only by us.
 */
export const STUDIO_POLICY = [
  "default-src 'none'",
  "script-src 'self' 'unsafe-inline' blob:",
  "worker-src 'self' blob:",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com",
  "img-src 'self' data: blob:",
  "media-src 'self' data: blob:",
  "connect-src 'self' data: blob:",
  "frame-src 'self'",
  "frame-ancestors 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "object-src 'none'",
].join("; ");
