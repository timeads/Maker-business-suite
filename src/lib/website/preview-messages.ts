/**
 * The live preview's message protocol (docs/website-v2.md, §4.5 and "Live
 * preview: how it talks to the site"). Pure: no window, no React.
 *
 * The suite frames the workspace's preview address and talks to it with
 * `postMessage`, always aimed at that address's exact origin (never "*"):
 *   suite → site  {type: "site-preview:reload"}
 *   suite → site  {type: "site-preview:show", section: <uuid>}
 *   site → suite  {type: "site-preview:select", section: <uuid>, page: <slug or "">}
 * Anything from another origin, or of any other shape, is ignored.
 */

export const RELOAD_TYPE = "site-preview:reload";
export const SHOW_TYPE = "site-preview:show";
export const SELECT_TYPE = "site-preview:select";

export type ReloadMessage = { type: typeof RELOAD_TYPE };
export type ShowMessage = { type: typeof SHOW_TYPE; section: string };
export type SelectMessage = { type: typeof SELECT_TYPE; section: string; page: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A page slug as the contract has it (§4.1); "" is home and is checked apart. */
const PAGE_SLUG = /^[a-z0-9](?:[a-z0-9-]{0,58}[a-z0-9])?$/;

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1"]);

export function isSectionId(value: unknown): value is string {
  return typeof value === "string" && UUID.test(value);
}

/** "" (home) or a slug of the contract's pattern. */
export function isPagePath(value: unknown): value is string {
  return typeof value === "string" && (value === "" || PAGE_SLUG.test(value));
}

/**
 * The origin the preview may be framed from and talked to, or null when the
 * address can't be used: https only, with no user name or password in it.
 * Outside production, `http://localhost:<port>` and `http://127.0.0.1:<port>`
 * are allowed too, for a preview server run on the developer's own computer.
 */
export function previewOrigin(
  previewUrl: string | null | undefined,
  env: string | undefined = process.env.NODE_ENV,
): string | null {
  if (typeof previewUrl !== "string") return null;
  const trimmed = previewUrl.trim();
  if (!trimmed) return null;
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  if (url.username || url.password) return null;
  if (!url.hostname) return null;
  if (url.protocol === "https:") return url.origin;
  if (url.protocol === "http:" && env !== "production" && LOCAL_HOSTS.has(url.hostname)) {
    return url.origin;
  }
  return null;
}

/**
 * The address to frame: the preview address's origin and "/" for home or
 * "/<slug>" for a page. Nothing of the preview address beyond its origin is
 * kept, and a page path that isn't a slug frames home rather than a path we
 * didn't make. Null when the preview address can't be used.
 */
export function framePath(
  previewUrl: string | null | undefined,
  pagePath: string,
  env: string | undefined = process.env.NODE_ENV,
): string | null {
  const origin = previewOrigin(previewUrl, env);
  if (!origin) return null;
  const slug = pagePath !== "" && isPagePath(pagePath) ? pagePath : "";
  return `${origin}/${slug}`;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value) as unknown;
  return proto === Object.prototype || proto === null;
}

/**
 * A message from the framed site, taken only when it comes from exactly the
 * expected origin and is exactly `{type: "site-preview:select", section,
 * page}` with a section id and "" or a page slug. Anything else is null.
 * (The pane also checks the message came from its own frame's window.)
 */
export function parseIncoming(
  event: { origin: string; data: unknown },
  expectedOrigin: string | null,
): SelectMessage | null {
  if (!expectedOrigin || event.origin !== expectedOrigin) return null;
  const data = event.data;
  if (!isPlainObject(data)) return null;
  const keys = Object.keys(data);
  if (keys.length !== 3) return null;
  if (data.type !== SELECT_TYPE) return null;
  if (!isSectionId(data.section) || !isPagePath(data.page)) return null;
  return { type: SELECT_TYPE, section: data.section.toLowerCase(), page: data.page };
}

export function reloadMessage(): ReloadMessage {
  return { type: RELOAD_TYPE };
}

/** Null when the id isn't a section id, so nothing odd is ever sent. */
export function showMessage(section: string): ShowMessage | null {
  if (!isSectionId(section)) return null;
  return { type: SHOW_TYPE, section: section.toLowerCase() };
}
