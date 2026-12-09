import { WALKER_SCRIPT } from "./walker";

/**
 * The page the measuring frame shows: Stitch's own page with every script
 * taken out but Tailwind's (the one Stitch draws with, from its own CDN) and
 * Stitch's Tailwind settings, then our walker. It runs under `stitchFrameCsp`:
 * a sandbox of its own (no cookies, no storage, no way to our pages), no
 * requests but Tailwind, Google's fonts and https pictures, and only scripts
 * with this response's nonce (or from Tailwind's host).
 */
const TAILWIND_CDN = /^https:\/\/cdn\.tailwindcss\.com(\/|\?|$)/;

export function stitchFramePage(html: string, nonce: string): string {
  let page = html.replace(
    /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi,
    (_all, attrs: string, body: string) => {
      const src = /\bsrc\s*=\s*["']([^"']+)["']/i.exec(attrs)?.[1] ?? "";
      if (src) {
        return TAILWIND_CDN.test(src)
          ? `<script nonce="${nonce}" src="${src.replace(/"/g, "")}"></script>`
          : "";
      }
      // Stitch's colors and fonts for Tailwind: a plain settings object.
      if (/^\s*tailwind\.config\s*=/.test(body) && !/<\/?script/i.test(body)) {
        return `<script nonce="${nonce}">${body}</script>`;
      }
      return "";
    },
  );
  // Nothing else that runs: event handlers, javascript: links, frames, forms.
  page = page
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/javascript:/gi, "")
    .replace(/<(iframe|object|embed|form|base|meta\s+http-equiv)\b[^>]*>/gi, "");
  const walker = `<script nonce="${nonce}">${WALKER_SCRIPT}</script>`;
  return /<\/body\s*>/i.test(page)
    ? page.replace(/<\/body\s*>/i, `${walker}</body>`)
    : page + walker;
}

export const stitchFrameCsp = (nonce: string) =>
  [
    "sandbox allow-scripts",
    "default-src 'none'",
    `script-src 'nonce-${nonce}' https://cdn.tailwindcss.com`,
    "style-src 'unsafe-inline' https://fonts.googleapis.com",
    "font-src https://fonts.gstatic.com",
    "img-src https: data:",
    "connect-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'self'",
  ].join("; ");
