/**
 * Server-side reads of a business's own website (its `/site-version.json`, and
 * for the import its `/content-export.json` and photos). The address is one a
 * person typed, so every read is fenced in:
 *
 * - https only, a public host name by its text (`isPublicHostName`: no IP
 *   address, no localhost, no single-word or private intranet name), the
 *   default port, no user name or password;
 * - before each request and each followed redirect the name is looked up and
 *   refused when any address it leads to is private, loopback, link-local,
 *   carrier-grade NAT, unique-local or multicast (`resolvesPublicly`), so a
 *   public name can't lead the server back inside a network;
 * - the path is resolved against the saved address and must stay on its host;
 * - redirects are followed by hand, at most three, and only to https on the
 *   SAME host;
 * - one timeout covers the whole read, body included;
 * - the body is read up to `maxBytes` and no further.
 *
 * It never throws: the answer is `{ok, status, text, bytes, …}` or `{error}`
 * in plain words. Server only (it is handed `fetch` and `resolve`).
 */

import { defaultResolve, isPublicHostName, resolvesPublicly, type Resolve } from "./public-host";

export type SafeFetchOptions = {
  timeoutMs?: number;
  maxBytes?: number;
  accept?: string;
  fetch?: typeof fetch;
  /** Every address a host name leads to (the system's lookup by default). */
  resolve?: Resolve;
};

export type SafeFetchResult =
  | {
      ok: boolean;
      status: number;
      text: string;
      bytes: Uint8Array;
      contentType: string | null;
      /** The body went past `maxBytes` and was cut there. */
      truncated: boolean;
      /** Where the answer finally came from, after any redirects. */
      url: string;
    }
  | { error: string };

const REDIRECTS = new Set([301, 302, 303, 307, 308]);
const MAX_REDIRECTS = 3;

const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/;

/** Why a host can't be asked, or null when it can. */
export function hostRefusal(url: URL): string | null {
  if (url.protocol !== "https:") return "Use an https:// address.";
  if (url.username || url.password) return "Take the name and password out of the address.";
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  if (!host) return "That address has no site name.";
  if (host.startsWith("[") || host.includes(":") || IPV4.test(host)) {
    return "Use your site's name, not a number address.";
  }
  if (!isPublicHostName(host)) return "That address isn't a public website.";
  if (url.port && url.port !== "443") return "Use your site's usual address, with no port number.";
  return null;
}

/** The saved address as a URL we may ask, or the reason it can't be. */
export function checkSiteAddress(address: string): URL | { error: string } {
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return { error: "That isn't a web address." };
  }
  const refusal = hostRefusal(url);
  return refusal ? { error: refusal } : url;
}

const sameSite = (a: URL, b: URL) =>
  a.protocol === "https:" &&
  b.protocol === "https:" &&
  a.hostname.toLowerCase() === b.hostname.toLowerCase() &&
  a.port === b.port;

async function readCapped(
  response: Response,
  maxBytes: number,
): Promise<{ bytes: Uint8Array; truncated: boolean }> {
  const reader = response.body?.getReader();
  if (!reader) {
    const all = new Uint8Array(await response.arrayBuffer());
    return { bytes: all.slice(0, maxBytes), truncated: all.byteLength > maxBytes };
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  let truncated = false;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    const room = maxBytes - total;
    if (value.byteLength > room) {
      chunks.push(value.subarray(0, room));
      total += room;
      truncated = true;
      await reader.cancel().catch(() => undefined);
      break;
    }
    chunks.push(value);
    total += value.byteLength;
  }
  const bytes = new Uint8Array(total);
  let at = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, at);
    at += chunk.byteLength;
  }
  return { bytes, truncated };
}

export async function safeSiteFetch(
  baseUrl: string,
  path: string,
  options: SafeFetchOptions = {},
): Promise<SafeFetchResult> {
  const {
    timeoutMs = 5000,
    maxBytes = 65536,
    accept,
    fetch: fetcher = fetch,
    resolve = defaultResolve,
  } = options;
  const base = checkSiteAddress(baseUrl);
  if ("error" in base) return base;
  let url: URL;
  try {
    url = new URL(path, base);
  } catch {
    return { error: "That isn't a page on your site." };
  }
  if (!sameSite(url, base)) return { error: "That isn't a page on your site." };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    for (let hop = 0; ; hop++) {
      if (!(await resolvesPublicly(url.hostname, resolve))) {
        return { error: "We couldn't find your site." };
      }
      const response = await fetcher(url.toString(), {
        method: "GET",
        redirect: "manual",
        signal: controller.signal,
        headers: accept ? { accept } : undefined,
      });
      if (REDIRECTS.has(response.status)) {
        await response.body?.cancel().catch(() => undefined);
        const location = response.headers.get("location");
        if (!location || hop >= MAX_REDIRECTS) {
          return { error: "Your site sent us round in circles." };
        }
        let next: URL;
        try {
          next = new URL(location, url);
        } catch {
          return { error: "Your site sent us to an address that doesn't read." };
        }
        if (!sameSite(next, base)) return { error: "Your site sent us somewhere else." };
        url = next;
        continue;
      }
      const { bytes, truncated } = await readCapped(response, maxBytes);
      return {
        ok: response.ok,
        status: response.status,
        text: new TextDecoder().decode(bytes),
        bytes,
        contentType: response.headers.get("content-type"),
        truncated,
        url: url.toString(),
      };
    }
  } catch {
    return controller.signal.aborted
      ? { error: "Your site didn't answer in time." }
      : { error: "We couldn't reach your site." };
  } finally {
    clearTimeout(timer);
  }
}
