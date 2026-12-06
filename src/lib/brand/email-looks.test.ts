import { describe, expect, it } from "vitest";
import { normalizeDoc, renderDocHtml, type EmailDoc } from "../design";
import { findConfig, validateConfig } from "../assistant/registry";
import { brandKitSchema } from "./kit";
import {
  SAMPLE_WRITING,
  buildReadPrompt,
  emailFromLook,
  exampleFromBytes,
  exampleHtmlText,
  looksKeyFor,
  parseLooks,
  readEmailExample,
  sniffExample,
  tidyLook,
  type EmailLookSpec,
} from "./email-looks";
import { emailLooks } from "./write-email";

const kit = brandKitSchema.parse({
  version: 1,
  name: "Wild Thread Studio",
  site: "wildthread.com",
  colors: [
    { name: "cobalt", hex: "#085ede" },
    { name: "pine", hex: "#213838" },
    { name: "oat", hex: "#f5edeb" },
    { name: "mint", hex: "#5ce1c6" },
  ],
});

const bytes = (s: string) => new TextEncoder().encode(s);

// The shape of an example the owner made: a colored logo band, a headline with buttons on a soft
// background, a big photo, dated events in boxes, a strip of three points, then the footer.
const EXAMPLE_HTML = `<!DOCTYPE html><html><head><script src="https://cdn.example/tw.js"></script>
<script>tailwind.config={theme:{colors:{'royal':'#085EDE','natural':'#F5EDEB'}}}</script></head>
<body><table><tr><td class="bg-royal"><img src="data:image/png;base64,${"iVBORw0KGgo".repeat(400)}" alt="logo"> Studio</td></tr>
<tr><td class="bg-natural"><span class="badge">December workshops</span><h1>Make your first rug</h1><p>No experience needed.</p>
<a href="#">Book a workshop</a> <a href="#">Open studio</a></td></tr>
<tr><td><img src="https://images.example/photo.jpg"></td></tr>
<tr><td><h2>Upcoming sessions</h2><div class="card">Dec 12 · Intro</div><div class="card">Dec 13 · Open studio</div></td></tr>
<tr><td><div class="grid-cols-3"><p>Machine</p><p>Yarn</p><p>Support</p></div></td></tr>
<tr><td class="bg-charcoal">Address · Unsubscribe</td></tr></table></body></html>`;

// What Claude says about it (some of it wrong on purpose, for the tidying to catch).
const RAW = {
  name: "  Studio announcement  ",
  about: "A blue logo band, a big serif headline, then dated sessions in boxes.",
  page_color: "oat",
  content_color: "white",
  accent_color: "Cobalt",
  heading_font: "serif" as const,
  body_font: "sans" as const,
  heading_size: "large" as const,
  align: "left" as const,
  button_shape: "square" as const,
  button_style: "filled" as const,
  parts: [
    { part: "hero" as const, background: "oat" },
    { part: "header" as const, background: "cobalt" },
    { part: "photo" as const, background: "none" },
    { part: "cards" as const, background: "oat" },
    { part: "body" as const, background: "" },
    { part: "highlights" as const, background: "none" },
    { part: "highlights" as const, background: "none" },
  ],
};

const sectionNames = (doc: EmailDoc) => doc.sections.map((s) => s.name);

describe("email looks from examples", () => {
  it("knows an example by its own first bytes", () => {
    expect(sniffExample(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]))).toBe("png");
    expect(sniffExample(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70]))).toBe("jpg");
    expect(sniffExample(bytes("%PDF-1.7 ...."))).toBe("pdf");
    expect(sniffExample(bytes(EXAMPLE_HTML))).toBe("html");
    expect(sniffExample(bytes("just some words, no tags at all"))).toBeNull();
    expect(sniffExample(new Uint8Array([0, 1, 0, 0, 0, 1, 2, 3]))).toBeNull();
    expect("error" in exampleFromBytes(bytes("hello there, plain text"))).toBe(true);
  });

  it("hands Claude an HTML example as text, without the pictures written into it", () => {
    const text = exampleHtmlText(EXAMPLE_HTML);
    expect(text).not.toContain("iVBORw0KGgo");
    expect(text).toContain("data:(picture left out)");
    expect(text).toContain("Upcoming sessions");
    expect(text.length).toBeLessThan(EXAMPLE_HTML.length / 4);
    const example = exampleFromBytes(bytes(EXAMPLE_HTML));
    expect(example).toMatchObject({ kind: "html" });
    const prompt = buildReadPrompt(kit, example as { kind: "html"; text: string });
    expect(prompt).toContain("cobalt: #085ede");
    expect(prompt).toMatch(/<example kind="html">[\s\S]*Upcoming sessions[\s\S]*<\/example>/);
  });

  it("tidies Claude's description into the kit's own colors and a sensible order", () => {
    const look = tidyLook(RAW, kit, "html", "lk_test01")!;
    expect(look.name).toBe("Studio announcement");
    expect(look.accent).toBe("cobalt");
    // A color the kit doesn't have follows the starter's.
    expect(look.content).toBe("");
    // The logo band goes to the top, a part shows once, and words go one way only.
    expect(look.parts.map((p) => p.part)).toEqual([
      "header",
      "hero",
      "photo",
      "cards",
      "highlights",
    ]);
    expect(look.parts[0].background).toBe("cobalt");
    expect(look.parts.find((p) => p.part === "photo")?.background).toBe("");
    // Words always have somewhere to go.
    const bare = tidyLook(
      { ...RAW, parts: [{ part: "header", background: "" }] },
      kit,
      "png",
      "lk_test02",
    )!;
    expect(bare.parts.map((p) => p.part)).toEqual(["header", "body"]);
  });

  it("builds an email in the look's order from the builder's blocks, readable on every band", () => {
    const look = tidyLook(RAW, kit, "html", "lk_test01")!;
    const doc = emailFromLook(
      kit,
      SAMPLE_WRITING,
      { photo: { url: "https://cdn.shopify.com/photo.jpg", alt: "At the frame" } },
      look,
    );
    expect(sectionNames(doc)).toEqual([
      "Header",
      "Hero",
      "Photo",
      "Intro",
      "Card",
      "Gap",
      "Card",
      "Highlights",
      "Footer",
    ]);
    const header = doc.sections[0];
    expect(header.styles.contentBg).toBe("#085ede");
    // White words on the blue band.
    expect(header.styles.textColor).toBe("#f5edeb");
    expect(doc.globalStyles.pageBg).toBe("#f5edeb");
    expect(doc.globalStyles.text.h1.font).toBe("georgia");
    expect(doc.globalStyles.text.p.font).toBe("arial");
    expect(doc.globalStyles.button.shape).toBe("square");
    expect(doc.globalStyles.button.bg).toBe("#085ede");
    const highlights = doc.sections.find((s) => s.name === "Highlights")!;
    expect(highlights.rows[0].layout).toBe("3");
    // It survives a save exactly as any other email does.
    const saved = normalizeDoc(JSON.parse(JSON.stringify(doc)));
    expect(sectionNames(saved)).toEqual(sectionNames(doc));
    const html = renderDocHtml(saved);
    expect(html).toContain("Made by hand");
    expect(html).toContain("cdn.shopify.com/photo.jpg");
  });

  it("leaves out a part with nothing to show, and draws an outline pill button", () => {
    const look: EmailLookSpec = {
      ...tidyLook(RAW, kit, "png", "lk_test03")!,
      button_shape: "pill",
      button_style: "outline",
      parts: [
        { part: "photo", background: "" },
        { part: "products", background: "" },
        { part: "body", background: "" },
        { part: "button", background: "" },
      ],
    };
    // No website, so no button: only the words are left.
    const noSite = emailFromLook({ ...kit, site: "" }, SAMPLE_WRITING, {}, look);
    expect(sectionNames(noSite)).toEqual(["Body", "Footer"]);
    const withSite = emailFromLook(kit, SAMPLE_WRITING, {}, look);
    expect(sectionNames(withSite)).toEqual(["Body", "Button", "Footer"]);
    expect(withSite.globalStyles.button.shape).toBe("pill");
    expect(withSite.globalStyles.button.border.style).toBe("solid");
  });

  it("offers the brand's own looks first, then the built-in ones", () => {
    const own = tidyLook(RAW, kit, "html", "lk_test01")!;
    const looks = emailLooks(kit, SAMPLE_WRITING, {}, [own]);
    expect(looks.map((l) => l.look)).toEqual(["saved:lk_test01", "banner", "calm"]);
    expect(looks[0].name).toBe("Studio announcement");
    expect(emailLooks(kit, SAMPLE_WRITING, {}).map((l) => l.look)).toEqual([
      "banner",
      "calm",
      "letter",
    ]);
  });

  it("reads an example with Claude and keeps only what fits", async () => {
    const client = (output: unknown, stop = "end_turn") =>
      ({
        beta: {
          messages: {
            parse: async () => ({
              parsed_output: output,
              stop_reason: stop,
              usage: { input_tokens: 100, output_tokens: 20 },
            }),
          },
        },
      }) as never;
    const example = exampleFromBytes(bytes(EXAMPLE_HTML)) as { kind: "html"; text: string };
    const good = await readEmailExample(kit, example, client(RAW));
    expect(good).toMatchObject({ ok: true, tokens: 120, look: { from: "html", accent: "cobalt" } });
    expect(await readEmailExample(kit, example, client(null, "refusal"))).toMatchObject({
      ok: false,
      reason: "declined",
    });
  });

  it("is kept per brand, and a proposal may only rename a look", () => {
    expect(looksKeyFor("kit")).toBe("email_looks");
    expect(looksKeyFor("kit-11111111-2222-3333-4444-555555555555")).toBe(
      "email_looks-11111111-2222-3333-4444-555555555555",
    );
    const look = tidyLook(RAW, kit, "html", "lk_test01")!;
    const body = { version: 1, items: [look] };
    expect(parseLooks(body)).toEqual([look]);
    expect(parseLooks({ version: 1, items: [{ id: "nope" }] })).toEqual([]);
    const entry = findConfig("brand", "email_looks-11111111-2222-3333-4444-555555555555")!;
    expect(entry).toBeTruthy();
    expect(validateConfig(entry, body)).toMatchObject({ ok: true });
    const renamed = { version: 1, items: [{ ...look, name: "Workshop news" }] };
    expect(entry.refuse!(renamed, body)).toBeNull();
    const changed = { version: 1, items: [{ ...look, parts: [{ part: "body", background: "" }] }] };
    expect(entry.refuse!(changed, body)).toMatch(/Settings → Brand kit/);
    expect(
      entry.refuse!({ version: 1, items: [look, { ...look, id: "lk_test09" }] }, body),
    ).toMatch(/rename/);
  });
});
