import { describe, expect, it } from "vitest";
import {
  MAX_EXPORT_BYTES,
  embeddedPictures,
  pageTooBig,
  pagesFromExport,
  swapPictures,
} from "./export-file";

const PAGE =
  "<!DOCTYPE html><html><head><title>Spring Sale</title></head><body>Wild Thread</body></html>";
const UNTITLED = "<!DOCTYPE html><html><head></head><body>Wild Thread yarn sale</body></html>";

const enc = new TextEncoder();

function fileOf(bytes: Uint8Array, name: string) {
  return {
    name,
    size: bytes.length,
    arrayBuffer: async () =>
      bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer,
  };
}

async function deflate(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart])
    .stream()
    .pipeThrough(new CompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** A small zip, written by hand (the reader doesn't check the CRC). */
async function zipOf(entries: { name: string; text: string; deflated?: boolean }[]) {
  const locals: number[] = [];
  const central: number[] = [];
  const le = (n: number, len: number) =>
    Array.from({ length: len }, (_, i) => (n >>> (8 * i)) & 255);
  for (const e of entries) {
    const name = enc.encode(e.name);
    const raw = enc.encode(e.text);
    const data = e.deflated ? await deflate(raw) : raw;
    const method = e.deflated ? 8 : 0;
    const offset = locals.length;
    locals.push(
      ...le(0x04034b50, 4),
      ...le(20, 2),
      ...le(0, 2),
      ...le(method, 2),
      ...le(0, 4),
      ...le(0, 4),
      ...le(data.length, 4),
      ...le(raw.length, 4),
      ...le(name.length, 2),
      ...le(0, 2),
      ...name,
      ...data,
    );
    central.push(
      ...le(0x02014b50, 4),
      ...le(20, 2),
      ...le(20, 2),
      ...le(0, 2),
      ...le(method, 2),
      ...le(0, 4),
      ...le(0, 4),
      ...le(data.length, 4),
      ...le(raw.length, 4),
      ...le(name.length, 2),
      ...le(0, 2),
      ...le(0, 2),
      ...le(0, 2),
      ...le(0, 2),
      ...le(0, 4),
      ...le(offset, 4),
      ...name,
    );
  }
  const end = [
    ...le(0x06054b50, 4),
    ...le(0, 2),
    ...le(0, 2),
    ...le(entries.length, 2),
    ...le(entries.length, 2),
    ...le(central.length, 4),
    ...le(locals.length, 4),
    ...le(0, 2),
  ];
  return new Uint8Array([...locals, ...central, ...end]);
}

describe("reading a Stitch export", () => {
  it("takes a single HTML file, named by its title", async () => {
    const out = await pagesFromExport(fileOf(enc.encode(PAGE), "code.html"));
    expect(out).toEqual({ pages: [{ name: "Spring Sale", html: PAGE }] });
  });

  it("names an untitled page after its file", async () => {
    const out = await pagesFromExport(fileOf(enc.encode(UNTITLED), "spring_sale-email.html"));
    expect(out).toEqual({ pages: [{ name: "spring sale email", html: UNTITLED }] });
  });

  it("reads every page in a zip, stored or packed, and leaves the rest", async () => {
    const zip = await zipOf([
      { name: "spring_sale/code.html", text: UNTITLED },
      { name: "spring_sale/screen.png", text: "not a page" },
      { name: "__MACOSX/spring_sale/._code.html", text: PAGE },
      { name: "summer/code.html", text: PAGE, deflated: true },
    ]);
    const out = await pagesFromExport(fileOf(zip, "stitch.zip"));
    expect(out).toEqual({
      pages: [
        { name: "spring sale", html: UNTITLED },
        { name: "Spring Sale", html: PAGE },
      ],
    });
  });

  it("says so when a zip has no page or can't be opened", async () => {
    const empty = await zipOf([{ name: "screen.png", text: "picture" }]);
    expect(await pagesFromExport(fileOf(empty, "a.zip"))).toEqual({
      error: expect.stringMatching(/no page in that zip/),
    });
    const broken = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2, 3]);
    expect(await pagesFromExport(fileOf(broken, "b.zip"))).toEqual({
      error: expect.stringMatching(/couldn't be opened/),
    });
  });

  it("refuses something that isn't a page, or too big", async () => {
    expect(await pagesFromExport(fileOf(enc.encode("just some words here"), "a.txt"))).toEqual({
      error: expect.stringMatching(/doesn't look like a page/),
    });
    const big = {
      name: "a.html",
      size: MAX_EXPORT_BYTES + 1,
      arrayBuffer: async () => new ArrayBuffer(0),
    };
    expect(await pagesFromExport(big)).toEqual({ error: expect.stringMatching(/too big/) });
  });
});

describe("pictures carried inside the page", () => {
  const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
  const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46]);
  const b64 = (b: Uint8Array) => btoa(String.fromCharCode(...b));
  const PNG = `data:image/png;base64,${b64(png)}`;
  const JPG = `data:image/jpg;base64,${b64(jpeg)}`;
  const LIAR = `data:image/png;base64,${b64(jpeg)}`;
  const GIF = "data:image/gif;base64,R0lGODlhAQABAAAAACw=";
  const page = `<html><body><img src="${PNG}"><div style="background:url('${JPG}')"></div><img src="${PNG}"><img src="${LIAR}"><img src="${GIF}"></body></html>`;

  it("finds each PNG and JPEG once, by its own bytes, and leaves the rest", () => {
    const found = embeddedPictures(page);
    expect(found.map((p) => [p.address, p.type])).toEqual([
      [PNG, "image/png"],
      [JPG, "image/jpeg"],
    ]);
    expect(found[0].bytes).toEqual(png);
  });

  it("puts the new addresses in every place the picture was", () => {
    const moved = new Map([
      [PNG, "https://files.example/social/w/a.png"],
      [JPG, "https://files.example/social/w/b.jpg"],
    ]);
    const out = swapPictures(page, moved);
    expect(out.split("https://files.example/social/w/a.png").length - 1).toBe(2);
    expect(out).toContain("url('https://files.example/social/w/b.jpg')");
    expect(out).not.toContain(PNG);
    expect(out).toContain(GIF);
  });

  it("takes a big page in, and holds it to the limit only once the pictures are out", async () => {
    const big = `<html><body><img src="data:image/png;base64,${"A".repeat(900_000)}"></body></html>`;
    const read = await pagesFromExport(fileOf(enc.encode(big), "big.html"));
    expect("pages" in read && read.pages).toHaveLength(1);
    expect(pageTooBig(big)).toBe(true);
    expect(
      pageTooBig(swapPictures(big, new Map([[big.slice(20, -21), "https://x.example/a.png"]]))),
    ).toBe(false);
  });
});
