/**
 * Which build of the app this is. Set once at build time (next.config.ts), so
 * a page and the server it was drawn by carry the same value, and a page left
 * open across an update carries the old one.
 */
export const APP_VERSION = process.env.NEXT_PUBLIC_APP_VERSION ?? "";

/** The server is on a different build from the open page. Unknown is never "new". */
export function isNewVersion(page: string, served: unknown): boolean {
  return typeof served === "string" && served !== "" && page !== "" && served !== page;
}

/** How often an open page asks, besides whenever it comes back into view. */
export const VERSION_CHECK_MS = 5 * 60 * 1000;
