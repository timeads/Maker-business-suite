/**
 * Reading a design exported from Stitch's own site, in the person's browser:
 * a screen's code as an HTML file, or the zip Stitch downloads (a folder per
 * screen, each with its `code.html`). Only the pages' text leaves the
 * browser; pictures in the zip are left behind, since the page points at
 * Stitch's own picture addresses. No library: a zip's directory is read here
 * and each page unpacked with the browser's own `DecompressionStream`.
 *
 * Stitch's own export often carries its pictures inside the page as data
 * addresses (a megabyte or more). Emails can't show those, and our email
 * model takes only https pictures, so the browser lifts them out
 * (`embeddedPictures`), sends each through the Assets upload and puts the
 * picture's address back in their place (`swapPictures`); only then is a
 * page held to `MAX_PAGE_CHARS` (`pageTooBig`).
 */

export type ExportedPage = { name: string; html: string };

export const MAX_EXPORT_BYTES = 20 * 1024 * 1024;
export const MAX_PAGE_CHARS = 800_000;
export const MAX_PAGES = 10;

type Readable = { name: string; size: number; arrayBuffer(): Promise<ArrayBuffer> };

export async function pagesFromExport(
  file: Readable,
): Promise<{ pages: ExportedPage[] } | { error: string }> {
  if (file.size > MAX_EXPORT_BYTES) {
    return { error: "That file is too big. Export just the screen you want from Stitch." };
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (isZip(bytes)) {
    try {
      const pages = await pagesInZip(bytes);
      if (!pages.length) {
        return { error: "There's no page in that zip. Export the screen's code from Stitch." };
      }
      return { pages };
    } catch {
      return { error: "That zip couldn't be opened. Download it from Stitch again." };
    }
  }
  const html = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
  if (!looksLikePage(html)) {
    return {
      error:
        "That doesn't look like a page from Stitch. Choose the HTML file (or the zip) Stitch's export gave you.",
    };
  }
  return { pages: [{ name: titleOf(html) || baseName(file.name), html }] };
}

export function looksLikePage(text: string): boolean {
  return text.length >= 40 && /<(html|body)\b/i.test(text);
}

/** The page's own `<title>`, as plain words. */
export function titleOf(html: string): string {
  const m = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  return m ? decodeBasic(m[1]).replace(/\s+/g, " ").trim().slice(0, 160) : "";
}

function decodeBasic(text: string): string {
  return text
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'");
}

function baseName(path: string): string {
  const parts = path.split(/[\\/]/).filter(Boolean);
  let name = parts.pop() ?? "";
  // Stitch names every page code.html; its folder says which screen it is.
  if (/^(code|index)\.html?$/i.test(name) && parts.length) name = parts.pop() ?? name;
  return name
    .replace(/\.(html?|zip)$/i, "")
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 160);
}

function isZip(b: Uint8Array): boolean {
  return b.length >= 4 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04;
}

const u16 = (b: Uint8Array, i: number) => b[i] | (b[i + 1] << 8);
const u32 = (b: Uint8Array, i: number) => (u16(b, i) | (u16(b, i + 2) << 16)) >>> 0;

async function inflate(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart])
    .stream()
    .pipeThrough(new DecompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Every HTML page in a zip, by its central directory. */
export async function pagesInZip(b: Uint8Array): Promise<ExportedPage[]> {
  // The end-of-directory record sits in the last 64 KB (after a comment).
  let end = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 65_557); i--) {
    if (u32(b, i) === 0x06054b50) {
      end = i;
      break;
    }
  }
  if (end < 0) throw new Error("not a zip");
  const count = u16(b, end + 10);
  let at = u32(b, end + 16);
  const pages: ExportedPage[] = [];
  const decoder = new TextDecoder("utf-8", { fatal: false });
  for (let n = 0; n < count && pages.length < MAX_PAGES; n++) {
    if (at + 46 > b.length || u32(b, at) !== 0x02014b50) throw new Error("bad directory");
    const method = u16(b, at + 10);
    const packed = u32(b, at + 20);
    const size = u32(b, at + 24);
    const nameLen = u16(b, at + 28);
    const extraLen = u16(b, at + 30);
    const commentLen = u16(b, at + 32);
    const local = u32(b, at + 42);
    const name = decoder.decode(b.subarray(at + 46, at + 46 + nameLen));
    at += 46 + nameLen + extraLen + commentLen;

    if (!/\.html?$/i.test(name) || /(^|\/)(__MACOSX|\.)/.test(name)) continue;
    if (size > MAX_EXPORT_BYTES || packed > MAX_EXPORT_BYTES) continue;
    if (local + 30 > b.length || u32(b, local) !== 0x04034b50) throw new Error("bad entry");
    const start = local + 30 + u16(b, local + 26) + u16(b, local + 28);
    const raw = b.subarray(start, start + packed);
    let data: Uint8Array;
    if (method === 0) data = raw;
    else if (method === 8) data = await inflate(raw);
    else continue;
    const html = decoder.decode(data);
    if (!looksLikePage(html)) continue;
    pages.push({ name: titleOf(html) || baseName(name), html });
  }
  return pages;
}

export const pageTooBig = (html: string): boolean => html.length > MAX_PAGE_CHARS;

/** The kinds of embedded picture the Assets library takes. */
const PICTURE_KINDS: Record<string, "image/png" | "image/jpeg"> = {
  png: "image/png",
  jpeg: "image/jpeg",
  jpg: "image/jpeg",
  pjpeg: "image/jpeg",
};
const MAX_PICTURE_BYTES = 8 * 1024 * 1024;
export const MAX_PICTURES = 30;

export type EmbeddedPicture = {
  /** The whole data address, as it appears in the page. */
  address: string;
  type: "image/png" | "image/jpeg";
  bytes: Uint8Array;
};

/**
 * Every PNG or JPEG carried inside the page as a data address, once each, whose
 * own first bytes say it is that kind and which fits the library's limit.
 * Anything else is left where it is.
 */
export function embeddedPictures(html: string): EmbeddedPicture[] {
  const found = new Map<string, EmbeddedPicture>();
  const pattern = /data:image\/([a-z]+);base64,([A-Za-z0-9+/]+={0,2})/gi;
  for (const m of html.matchAll(pattern)) {
    if (found.size >= MAX_PICTURES) break;
    const address = m[0];
    const type = PICTURE_KINDS[m[1].toLowerCase()];
    if (!type || found.has(address)) continue;
    if ((m[2].length * 3) / 4 > MAX_PICTURE_BYTES) continue;
    let bytes: Uint8Array;
    try {
      bytes = Uint8Array.from(atob(m[2]), (c) => c.charCodeAt(0));
    } catch {
      continue;
    }
    if (kindOf(bytes) !== type) continue;
    found.set(address, { address, type, bytes });
  }
  return [...found.values()];
}

function kindOf(b: Uint8Array): string | null {
  if (b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) {
    return "image/png";
  }
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  return null;
}

/** The page with each lifted picture's data address replaced by its new address. */
export function swapPictures(html: string, moved: Map<string, string>): string {
  let out = html;
  for (const [address, url] of moved) out = out.split(address).join(url);
  return out;
}
