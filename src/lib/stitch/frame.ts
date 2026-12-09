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
      // Stitch's colors, fonts and sizes for Tailwind. Read as data, never
      // run: only the settings object is kept, written out again as JSON.
      const config = tailwindConfigIn(body);
      return config ? `<script nonce="${nonce}">tailwind.config = ${config}</script>` : "";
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

/**
 * The Tailwind settings a Stitch page sets (`tailwind.config = {…}`, also as
 * `globalThis.tailwind.config` or `window.tailwind.config`, as Stitch's own
 * export writes it), as JSON safe to put in a script; null when there are
 * none or they aren't plain data.
 */
export function tailwindConfigIn(script: string): string | null {
  const at = /\b(?:(?:globalThis|window|self)\s*\.\s*)?tailwind\s*\.\s*config\s*=\s*(?=\{)/.exec(
    stripComments(script),
  );
  if (!at) return null;
  const source = stripComments(script).slice(at.index + at[0].length);
  const value = readLiteral(source);
  if (!value || typeof value.value !== "object" || Array.isArray(value.value)) return null;
  return JSON.stringify(value.value).replace(/</g, "\\u003c");
}

/** The script with its comments taken out (strings left alone). */
function stripComments(src: string): string {
  let out = "";
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (c === '"' || c === "'" || c === "`") {
      let j = i + 1;
      while (j < src.length && src[j] !== c) j += src[j] === "\\" ? 2 : 1;
      out += src.slice(i, j + 1);
      i = j;
    } else if (c === "/" && src[i + 1] === "/") {
      while (i < src.length && src[i] !== "\n") i++;
      out += "\n";
    } else if (c === "/" && src[i + 1] === "*") {
      const end = src.indexOf("*/", i + 2);
      i = end < 0 ? src.length : end + 1;
      out += " ";
    } else out += c;
  }
  return out;
}

type Json = string | number | boolean | null | Json[] | { [key: string]: Json };
const MAX_CONFIG = 200_000;

/**
 * One JavaScript literal from the start of `src`: objects (keys bare, quoted
 * or numbers), arrays, quoted strings, numbers, true, false and null, with
 * trailing commas allowed. Anything else (a function, a name, a template,
 * a calculation) is refused, so nothing that could run gets through.
 */
export function readLiteral(src: string): { value: Json; end: number } | null {
  if (src.length > MAX_CONFIG) return null;
  let i = 0;
  const space = () => {
    while (i < src.length && /\s/.test(src[i])) i++;
  };
  const fail = (): never => {
    throw new Error("not plain data");
  };
  const str = (): string => {
    const q = src[i];
    let out = "";
    i++;
    while (i < src.length && src[i] !== q) {
      if (src[i] === "\n") fail();
      if (src[i] === "\\") {
        const n = src[i + 1];
        const simple: Record<string, string> = { n: "\n", t: "\t", r: "\r", b: "\b", f: "\f" };
        if (n === "u" && /^[0-9a-fA-F]{4}$/.test(src.slice(i + 2, i + 6))) {
          out += String.fromCharCode(parseInt(src.slice(i + 2, i + 6), 16));
          i += 6;
          continue;
        }
        out += simple[n] ?? n;
        i += 2;
        continue;
      }
      out += src[i++];
    }
    if (src[i] !== q) fail();
    i++;
    return out;
  };
  const value = (depth: number): Json => {
    if (depth > 30) fail();
    space();
    const c = src[i];
    if (c === "{") {
      i++;
      const obj: { [key: string]: Json } = {};
      for (;;) {
        space();
        if (src[i] === "}") {
          i++;
          return obj;
        }
        let key: string;
        if (src[i] === '"' || src[i] === "'") key = str();
        else {
          const m = /^[A-Za-z_$][\w$-]*|^\d+(\.\d+)?/.exec(src.slice(i, i + 200));
          if (!m) fail();
          key = m![0];
          i += key.length;
        }
        if (key === "__proto__" || key === "constructor" || key === "prototype") fail();
        space();
        if (src[i] !== ":") fail();
        i++;
        obj[key] = value(depth + 1);
        space();
        if (src[i] === ",") i++;
        else if (src[i] !== "}") fail();
      }
    }
    if (c === "[") {
      i++;
      const arr: Json[] = [];
      for (;;) {
        space();
        if (src[i] === "]") {
          i++;
          return arr;
        }
        arr.push(value(depth + 1));
        space();
        if (src[i] === ",") i++;
        else if (src[i] !== "]") fail();
      }
    }
    if (c === '"' || c === "'") return str();
    const word = /^(-?\d+(\.\d+)?|true|false|null)(?![\w$])/.exec(src.slice(i, i + 40));
    if (!word) return fail();
    i += word[0].length;
    if (word[0] === "true") return true;
    if (word[0] === "false") return false;
    if (word[0] === "null") return null;
    return Number(word[0]);
  };
  try {
    const v = value(0);
    return { value: v, end: i };
  } catch {
    return null;
  }
}
