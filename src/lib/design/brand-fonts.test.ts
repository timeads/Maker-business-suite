import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  brandFontUrl,
  fontFaceCss,
  safeFace,
  safeFaces,
  sniffFont,
  withFace,
  type BrandFaces,
} from "./brand-fonts";
import { defaultDoc, normalizeDoc, renderDocHtml, textLook, type HeadingBlock } from "./index";
import { fontResolverFor } from "./slide-render";
import { BRANDS } from "./brands";

const ID = "11111111-2222-3333-4444-555555555555";
const STORE = "https://abc.supabase.co";
const url = (file: string) => `${STORE}/storage/v1/object/public/brand-fonts/${ID}/${file}`;
const faces: BrandFaces = {
  heading: { family: "Larken", url: url("font-aaaaaaaa1111.woff2"), fallback: "serif" },
  body: { family: "Roboto", url: url("font-bbbbbbbb2222.ttf"), fallback: "sans" },
};

describe("brand fonts", () => {
  beforeEach(() => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = STORE;
  });
  afterEach(() => {
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
  });

  it("knows a font file by its own first bytes, never its name", () => {
    const b = (s: string) => new Uint8Array([...s].map((c) => c.charCodeAt(0)));
    expect(sniffFont(b("wOF2xxxx"))).toBe("woff2");
    expect(sniffFont(b("wOFFxxxx"))).toBe("woff");
    expect(sniffFont(b("OTTOxxxx"))).toBe("otf");
    expect(sniffFont(new Uint8Array([0, 1, 0, 0, 9]))).toBe("ttf");
    expect(sniffFont(b("<svg"))).toBeNull();
    expect(sniffFont(b("%PDF"))).toBeNull();
  });

  it("only ever loads a font from the workspace font bucket", () => {
    expect(brandFontUrl(`${ID}/font-aaaaaaaa1111.woff2`)).toBe(url("font-aaaaaaaa1111.woff2"));
    expect(brandFontUrl("../etc/passwd")).toBe("");
    expect(safeFace(faces.heading)).toEqual(faces.heading);
    expect(safeFace({ ...faces.heading, url: "https://evil.example/x.woff2" })).toBeNull();
    expect(safeFace({ ...faces.heading, family: "Larken'; color:red" })).toBeNull();
    expect(safeFaces({ heading: null, body: null })).toBeUndefined();
  });

  it("puts the brand's face in front of the safe stack", () => {
    expect(withFace(faces.heading, "Georgia, serif")).toBe("'Larken', Georgia, serif");
    expect(withFace(null, "Georgia, serif")).toBe("Georgia, serif");
    const css = fontFaceCss(faces);
    expect(css).toContain("font-family:'Larken'");
    expect(css).toContain("format('woff2')");
    expect(css).toContain("format('truetype')");
    expect(css).toContain("mso-font-alt:'Georgia'");
  });

  it("an email keeps its brand fonts through a save and sets text in them, safe ones after", () => {
    const doc = defaultDoc("ttw");
    doc.globalStyles.brandFonts = faces;
    const saved = normalizeDoc(JSON.parse(JSON.stringify(doc)));
    expect(saved.globalStyles.brandFonts).toEqual(faces);
    const heading = saved.sections
      .flatMap((s) => s.rows.flatMap((r) => r.columns.flatMap((c) => c.blocks)))
      .find((b): b is HeadingBlock => b.type === "heading")!;
    expect(textLook(saved, heading).font.startsWith("'Larken', ")).toBe(true);

    const html = renderDocHtml(saved);
    expect(html).toContain("@font-face{font-family:'Larken'");
    // Outlook on Windows is handed the safe typeface for everything set in a brand font.
    expect(html).toContain("<!--[if mso]><style>.bfh{font-family:Georgia");
    expect(html).toMatch(/<h1 class="[^"]*bfh[^"]*" style="[^"]*font-family:'Larken'/);
  });

  it("a stored address that isn't ours is dropped, and nothing changes without brand fonts", () => {
    const doc = defaultDoc("ttw");
    const plain = renderDocHtml(doc);
    expect(plain).not.toContain("@font-face");
    expect(plain).not.toContain("bfh");
    const bad = normalizeDoc({
      ...doc,
      globalStyles: {
        ...doc.globalStyles,
        brandFonts: { heading: { ...faces.heading, url: "https://evil.example/f.woff2" } },
      },
    });
    expect(bad.globalStyles.brandFonts).toBeUndefined();
  });

  it("banners and slides are drawn in the kit's own fonts, with the app's behind them", () => {
    const kit = { ...BRANDS.ttw, fonts: faces };
    expect(fontResolverFor(kit)("display").startsWith("'Larken', ")).toBe(true);
    expect(fontResolverFor(kit)("body").startsWith("'Roboto', ")).toBe(true);
    expect(fontResolverFor(BRANDS.ttw)("display")).not.toContain("Larken");
  });
});
