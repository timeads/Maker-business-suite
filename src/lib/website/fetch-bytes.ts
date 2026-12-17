// Fetching a photo's bytes from the workspace's own live site (server only), for "Import from
// my site". The same rules as `safeSiteFetch` (safe-fetch.ts), for binary answers: https only,
// only the saved live address's host, redirects followed by hand (at most three, same host), a
// timeout and a byte cap. A host written as an IP address, localhost or a private name is
// refused by its text, and a name that leads into a private network is refused after it is
// looked up, so the server never reaches back inside a network.
//
// The network is passed in (`deps`), so the rules are tested without one.

import { isPrivateAddress, parseIpv4, parseIpv6 } from "@/lib/design/link-check";

export const PHOTO_FETCH_MAX_BYTES = 25 * 1024 * 1024;
export const PHOTO_FETCH_TIMEOUT_MS = 15_000;
export const MAX_REDIRECTS = 3;

export type FetchBytesResult =
  { ok: boolean; status: number; bytes: Uint8Array; contentType: string } | { error: string };

export type FetchBytesOptions = { timeoutMs?: number; maxBytes?: number; accept?: string };

export type FetchBytesDeps = {
  /** Fetch without following redirects. */
  fetch?: (url: string, init: RequestInit) => Promise<Response>;
  /** Every address a host name leads to. */
  resolve?: (host: string) => Promise<string[]>;
};

const PRIVATE_SUFFIXES = [
  "localhost",
  "local",
  "internal",
  "localdomain",
  "lan",
  "home",
  "intranet",
  "corp",
  "test",
  "invalid",
  "example",
  "onion",
];

/** Whether a host name may be fetched at all, judged from its text: a public name, never an IP. */
export function isPublicHostName(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, "");
  if (host === "" || host.startsWith("[") || host.includes(":")) return false;
  if (parseIpv6(host) || parseIpv4(host) !== null) return false;
  if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(host)) return false;
  const last = host.split(".").pop() ?? "";
  return !/^\d+$/.test(last) && !PRIVATE_SUFFIXES.includes(last);
}

/** The saved live address as a URL we may fetch from, or null. */
export function liveSite(liveUrl: string | null | undefined): URL | null {
  if (!liveUrl) return null;
  let url: URL;
  try {
    url = new URL(liveUrl.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username || url.password || url.port !== "") return null;
  return isPublicHostName(url.hostname) ? url : null;
}

/**
 * An address on the live site's own host (absolute, or a path resolved against the site), or
 * null for anything else: another host, http, a port, sign-in details.
 */
export function onSiteUrl(liveUrl: string | null | undefined, target: string): URL | null {
  const site = liveSite(liveUrl);
  if (!site || typeof target !== "string" || target.length > 2000) return null;
  let url: URL;
  try {
    url = new URL(target.trim(), site);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username || url.password || url.port !== "") return null;
  if (url.hostname.toLowerCase() !== site.hostname.toLowerCase()) return null;
  url.hash = "";
  return url;
}

/** What kind of photo the first bytes say this is: JPEG, PNG or WebP, else null. */
export function sniffPhotoType(
  bytes: Uint8Array,
): "image/jpeg" | "image/png" | "image/webp" | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.length >= 8 && png.every((b, i) => bytes[i] === b)) return "image/png";
  const ascii = (from: number, to: number) => String.fromCharCode(...bytes.slice(from, to));
  if (bytes.length >= 12 && ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "image/webp";
  return null;
}

async function defaultResolve(host: string): Promise<string[]> {
  const { lookup } = await import("node:dns/promises");
  const found = await lookup(host, { all: true, verbatim: true });
  return found.map((entry) => entry.address);
}

/** Reads a body up to `max` bytes; null when it is longer. */
async function readCapped(res: Response, max: number): Promise<Uint8Array | null> {
  const declared = Number(res.headers.get("content-length") ?? "");
  if (Number.isFinite(declared) && declared > max) {
    await res.body?.cancel().catch(() => undefined);
    return null;
  }
  if (!res.body) return new Uint8Array(0);
  const reader = res.body.getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    parts.push(value);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.byteLength;
  }
  return out;
}

/**
 * Fetches `target` (an address on the live site, or a path) as bytes. Never throws: anything
 * that goes wrong is `{ error }` in plain words, and the address is never put in an error.
 */
export async function fetchSiteBytes(
  liveUrl: string | null | undefined,
  target: string,
  options: FetchBytesOptions = {},
  deps: FetchBytesDeps = {},
): Promise<FetchBytesResult> {
  const timeoutMs = options.timeoutMs ?? PHOTO_FETCH_TIMEOUT_MS;
  const maxBytes = Math.min(options.maxBytes ?? PHOTO_FETCH_MAX_BYTES, PHOTO_FETCH_MAX_BYTES);
  const doFetch = deps.fetch ?? ((url: string, init: RequestInit) => fetch(url, init));
  const resolve = deps.resolve ?? defaultResolve;

  let url = onSiteUrl(liveUrl, target);
  if (!url) return { error: "That address isn't on your site." };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    for (let hop = 0; ; hop += 1) {
      let addresses: string[];
      try {
        addresses = await resolve(url.hostname);
      } catch {
        return { error: "We couldn't find your site." };
      }
      if (addresses.length === 0 || addresses.some(isPrivateAddress)) {
        return { error: "We couldn't find your site." };
      }
      const res = await doFetch(url.toString(), {
        method: "GET",
        redirect: "manual",
        signal: controller.signal,
        headers: { Accept: options.accept ?? "image/*", "User-Agent": "MakerBusinessSuite/1.0" },
      });
      if (res.status >= 300 && res.status < 400) {
        await res.body?.cancel().catch(() => undefined);
        const location = res.headers.get("location");
        if (!location || hop >= MAX_REDIRECTS) return { error: "Your site sent us elsewhere." };
        const next = onSiteUrl(liveUrl, new URL(location, url).toString());
        if (!next) return { error: "Your site sent us elsewhere." };
        url = next;
        continue;
      }
      const bytes = await readCapped(res, maxBytes);
      if (!bytes) return { error: "That photo is too big to copy." };
      return {
        ok: res.ok,
        status: res.status,
        bytes,
        contentType: (res.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase(),
      };
    }
  } catch {
    return {
      error: controller.signal.aborted
        ? "Your site took too long to answer."
        : "We couldn't reach your site.",
    };
  } finally {
    clearTimeout(timer);
  }
}
