import { describe, expect, it } from "vitest";
import {
  framePath,
  isPagePath,
  parseIncoming,
  previewOrigin,
  reloadMessage,
  showMessage,
} from "./preview-messages";

const ID = "3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4e";
const ORIGIN = "https://preview.example.com";

describe("previewOrigin", () => {
  it("keeps only the origin of an https address", () => {
    expect(previewOrigin("https://preview.example.com/some/path?x=1#y", "production")).toBe(ORIGIN);
    expect(previewOrigin("  https://Preview.Example.com:8443/  ", "production")).toBe(
      "https://preview.example.com:8443",
    );
  });

  it("refuses anything that isn't https", () => {
    for (const bad of [
      "http://preview.example.com",
      "javascript:alert(1)",
      "data:text/html,<p>hi</p>",
      "file:///etc/passwd",
      "ftp://preview.example.com",
      "//preview.example.com",
      "preview.example.com",
      "",
      "   ",
      "https://",
    ]) {
      expect(previewOrigin(bad, "development")).toBeNull();
    }
    expect(previewOrigin(null)).toBeNull();
    expect(previewOrigin(undefined)).toBeNull();
  });

  it("refuses an address carrying a user name or password", () => {
    expect(previewOrigin("https://me:secret@preview.example.com", "production")).toBeNull();
    expect(previewOrigin("https://me@preview.example.com", "production")).toBeNull();
  });

  it("allows http on this computer only outside production", () => {
    expect(previewOrigin("http://localhost:4321/about", "development")).toBe(
      "http://localhost:4321",
    );
    expect(previewOrigin("http://127.0.0.1:4321", "test")).toBe("http://127.0.0.1:4321");
    expect(previewOrigin("http://localhost:4321", undefined)).toBe("http://localhost:4321");
    expect(previewOrigin("http://localhost:4321", "production")).toBeNull();
    expect(previewOrigin("http://127.0.0.1:4321", "production")).toBeNull();
    expect(previewOrigin("http://localhost.example.com", "development")).toBeNull();
    expect(previewOrigin("http://192.168.1.5:4321", "development")).toBeNull();
  });
});

describe("framePath", () => {
  it("frames home or a page at the preview origin", () => {
    expect(framePath("https://preview.example.com/anything", "", "production")).toBe(`${ORIGIN}/`);
    expect(framePath(ORIGIN, "about-us", "production")).toBe(`${ORIGIN}/about-us`);
  });

  it("never frames a path it didn't make", () => {
    for (const odd of [
      "../admin",
      "/about",
      "about/../../x",
      "https://evil.example",
      "//evil.example",
      "About",
      "-about",
      "about-",
      "a b",
      "about?x=1",
      "about#top",
      "a".repeat(61),
    ]) {
      expect(framePath(ORIGIN, odd, "production")).toBe(`${ORIGIN}/`);
    }
  });

  it("is null when the preview address can't be used", () => {
    expect(framePath(null, "", "production")).toBeNull();
    expect(framePath("http://preview.example.com", "about", "production")).toBeNull();
  });
});

describe("isPagePath", () => {
  it("takes home and the contract's slugs only", () => {
    expect(isPagePath("")).toBe(true);
    expect(isPagePath("a")).toBe(true);
    expect(isPagePath("classes-2027")).toBe(true);
    expect(isPagePath("a".repeat(60))).toBe(true);
    expect(isPagePath("a".repeat(61))).toBe(false);
    expect(isPagePath("Classes")).toBe(false);
    expect(isPagePath(null)).toBe(false);
    expect(isPagePath(3)).toBe(false);
  });
});

describe("parseIncoming", () => {
  const select = { type: "site-preview:select", section: ID, page: "about" };

  it("takes a select message from exactly the preview origin", () => {
    expect(parseIncoming({ origin: ORIGIN, data: select }, ORIGIN)).toEqual(select);
    expect(parseIncoming({ origin: ORIGIN, data: { ...select, page: "" } }, ORIGIN)).toEqual({
      ...select,
      page: "",
    });
  });

  it("lowercases the section id", () => {
    expect(
      parseIncoming({ origin: ORIGIN, data: { ...select, section: ID.toUpperCase() } }, ORIGIN)
        ?.section,
    ).toBe(ID);
  });

  it("ignores any other origin", () => {
    for (const origin of [
      "https://preview.example.com.evil.com",
      "http://preview.example.com",
      "https://preview.example.com:444",
      "https://evil.example.com",
      "null",
      "",
    ]) {
      expect(parseIncoming({ origin, data: select }, ORIGIN)).toBeNull();
    }
    expect(parseIncoming({ origin: ORIGIN, data: select }, null)).toBeNull();
  });

  it("ignores anything not exactly the select shape", () => {
    for (const data of [
      null,
      undefined,
      "site-preview:select",
      [select],
      { ...select, type: "site-preview:reload" },
      { ...select, type: "site-preview:show" },
      { ...select, section: "not-a-uuid" },
      { ...select, section: 42 },
      { ...select, page: "/about" },
      { ...select, page: "../admin" },
      { ...select, page: null },
      { type: select.type, section: ID },
      { ...select, extra: true },
      Object.assign(Object.create({ inherited: 1 }), select),
    ]) {
      expect(parseIncoming({ origin: ORIGIN, data }, ORIGIN)).toBeNull();
    }
  });
});

describe("outgoing messages", () => {
  it("builds reload and show", () => {
    expect(reloadMessage()).toEqual({ type: "site-preview:reload" });
    expect(showMessage(ID)).toEqual({ type: "site-preview:show", section: ID });
    expect(showMessage(ID.toUpperCase())).toEqual({ type: "site-preview:show", section: ID });
  });

  it("sends no show for something that isn't a section id", () => {
    expect(showMessage("")).toBeNull();
    expect(showMessage("<script>")).toBeNull();
  });
});
