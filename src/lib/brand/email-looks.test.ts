import { describe, expect, it } from "vitest";
import { normalizeDoc, renderDocHtml, type EmailDoc } from "../design";
import { findConfig, validateConfig } from "../assistant/registry";
import { brandKitSchema, luminance } from "./kit";
import {
  buildReadPrompt,
  emailFromTemplate,
  exampleFromBytes,
  exampleHtmlText,
  kitColor,
  lookFromDoc,
  lookPreview,
  looksForPrompt,
  looksKeyFor,
  parseLooks,
  readEmailExample,
  sniffExample,
  templateFromReading,
  type LookReadingRaw,
} from "./email-looks";
import { emailLooks, type WrittenEmail } from "./write-email";
import { tidyPicks } from "./email-catalog";
import { newWorkspaceEmail } from "./email";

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

const block = (
  over: Partial<
    LookReadingRaw["sections"][number]["rows"][number]["columns"][number]["blocks"][number]
  >,
) => ({
  type: "text" as const,
  slot: "",
  words: "",
  hint: "",
  level: "2" as const,
  align: "left" as const,
  color: "",
  background: "",
  size: 0,
  bold: false,
  italic: false,
  uppercase: false,
  picture: "none" as const,
  height: 0,
  ...over,
});
const section = (
  name: string,
  background: string,
  rows: { layout: "1" | "2" | "3" | "1:2" | "2:1"; columns: ReturnType<typeof block>[][] }[],
) => ({
  name,
  background,
  border: "",
  padding_top: 12,
  padding_bottom: 12,
  rows: rows.map((r) => ({ layout: r.layout, columns: r.columns.map((blocks) => ({ blocks })) })),
});

// What Claude reads out of a sale email like the owner's: an announcement bar, the logo with nav
// links, a hero with a pill badge and a button with a note beside it, a tinted band of product
// cards, a story beside a photo, and a dark footer.
const RAW: LookReadingRaw = {
  name: "  Sale with product cards ",
  about: "A bold sale hero, product cards on a soft band, and a story beside a photo.",
  page_bg: "#f4eeec",
  content_bg: "#ffffff",
  text_color: "#223737",
  heading_color: "#0a5fdc",
  link_color: "#0a5fdc",
  heading_font: "serif",
  body_font: "sans",
  headline_size: 48,
  button_shape: "pill",
  button_bg: "#0a5fdc",
  button_text: "#ffffff",
  button_outline: false,
  footer_bg: "#213838",
  footer_text: "#f5edeb",
  sections: [
    section("Announcement", "#213838", [
      {
        layout: "1",
        columns: [
          [
            block({
              slot: "announcement",
              words: "Free shipping over $75 this week",
              uppercase: true,
              bold: true,
              align: "center",
              color: "#ffffff",
              size: 12,
            }),
          ],
        ],
      },
    ]),
    section("Header", "", [
      {
        layout: "2",
        columns: [
          [block({ type: "logo" })],
          [
            block({
              type: "nav",
              words: "Shop | Workshops | Kits",
              align: "right",
              color: "#213838",
            }),
          ],
        ],
      },
    ]),
    section("Hero", "#f5edeb", [
      {
        layout: "1",
        columns: [
          [
            block({
              type: "badge",
              slot: "badge",
              words: "Sale ends Sunday",
              background: "#5ce1c6",
              color: "#213838",
              uppercase: true,
            }),
            block({
              type: "heading",
              level: "1",
              slot: "headline",
              words: "Twenty percent off every kit",
              hint: "the offer",
            }),
            block({ slot: "intro", words: "Our biggest sale of the year, for a few days only." }),
          ],
        ],
      },
      {
        layout: "2",
        columns: [
          [block({ type: "button", slot: "cta", words: "Shop the sale" })],
          [block({ slot: "cta_note", words: "Ends Sunday at midnight", italic: true })],
        ],
      },
    ]),
    section("Products", "#e9f9f5", [
      {
        layout: "1",
        columns: [
          [
            block({
              type: "heading",
              slot: "products_heading",
              words: "Picked for you",
              uppercase: true,
            }),
            block({ type: "products", background: "#ffffff", color: "#d0d0d0" }),
          ],
        ],
      },
    ]),
    section("Story", "", [
      {
        layout: "2",
        columns: [
          [block({ type: "image", picture: "photo" })],
          [
            block({ type: "heading", level: "2", slot: "story_heading", words: "From the studio" }),
            block({
              slot: "story",
              words:
                "A longer story about how the kits are put together by hand, one at a time, in the studio. ".repeat(
                  2,
                ),
            }),
          ],
        ],
      },
    ]),
    section("Empty", "", [{ layout: "1", columns: [[]] }]),
  ],
};

const names = (doc: EmailDoc) => doc.sections.map((s) => s.name);
const blocksOf = (doc: EmailDoc) =>
  doc.sections.flatMap((s) => s.rows.flatMap((r) => r.columns.flatMap((c) => c.blocks)));

const WRITTEN: WrittenEmail = {
  subject: "New kits are here",
  preview: "Three colorways, ready to ship",
  banner: {
    layout: "statement",
    color: "",
    kicker: "Just in",
    headline: "New kits are here",
    body: "Three colorways.",
    badge: "",
  },
  sections: [
    { heading: "", body: "Our new kits arrived this week." },
    { heading: "What's inside", body: "Everything you need to start." },
  ],
  highlights: [],
  button: { label: "See the kits", url: "https://wildthread.com/kits" },
  signoff: "",
  products: [],
  product_badges: [],
  looks: [
    {
      look: "L1",
      slots: [
        { name: "headline", text: "New kits, three colorways" },
        { name: "badge", text: "Just in" },
        { name: "cta", text: "See the kits" },
        { name: "cta_note", text: "" },
        { name: "intro", text: "Fresh from the studio this week." },
        { name: "story", text: "How we chose the colors." },
        { name: "story_heading", text: "Behind the colors" },
        { name: "products_heading", text: "The new kits" },
        { name: "announcement", text: "New kits are in" },
        { name: "not_a_slot", text: "ignored" },
      ],
    },
  ],
};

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

  it("draws the example's colors toward the kit's", () => {
    // A near match becomes the kit's own; white and greys stay.
    expect(kitColor("#0a5fdc", kit)).toBe("#085ede");
    expect(kitColor("#FFFFFF", kit)).toBe("#ffffff");
    expect(kitColor("#777", kit)).toBe("#777777");
    expect(kitColor("not a color", kit)).toBe("");
    // A pale tint keeps its lightness, in the kit color closest in hue (mint, not cobalt).
    const tint = kitColor("#e9f9f5", kit);
    expect(tint).not.toBe("#5ce1c6");
    expect(Math.abs(luminance(tint) - luminance("#e9f9f5"))).toBeLessThan(0.02);
  });

  it("rebuilds the example as a template of the builder's blocks, with slots for new words", () => {
    const look = templateFromReading(RAW, kit, "png", "lk_test01")!;
    expect(look.name).toBe("Sale with product cards");
    // Every band in order, an empty one left out, the footer always last.
    expect(names(look.doc)).toEqual([
      "Announcement",
      "Header",
      "Hero",
      "Products",
      "Story",
      "Footer",
    ]);
    const doc = look.doc;
    expect(doc.globalStyles.text.h1.font).toBe("georgia");
    expect(doc.globalStyles.text.h1.desktop.size).toBe(48);
    expect(doc.globalStyles.button.shape).toBe("pill");
    expect(doc.globalStyles.button.bg).toBe("#085ede");
    expect(doc.sections[0].styles.contentBg).toBe("#213838");
    // Columns side by side, as the example has them.
    expect(doc.sections[1].rows[0].layout).toBe("2");
    expect(doc.sections[4].rows[0].layout).toBe("2");
    // The nav goes to the brand's own site; the badge is a pill.
    const all = blocksOf(doc);
    const nav = all.find((b) => b.type === "paragraph" && b.html.includes("Workshops"));
    expect(nav && nav.type === "paragraph" && nav.html).toContain('href="https://wildthread.com"');
    expect(doc.sections[1].styles.linkColor).toBe("#213838");
    const badge = all.find((b) => b.type === "paragraph" && b.pill);
    expect(badge && badge.type === "paragraph" && badge.pill?.bg).toBe("#5ce1c6");
    const products = all.find((b) => b.type === "products");
    expect(products && products.type === "products" && products.cards?.bg).toBe("#ffffff");
    expect(look.slots.map((s) => s.name)).toEqual([
      "announcement",
      "badge",
      "headline",
      "intro",
      "cta",
      "cta_note",
      "products_heading",
      "products",
      "photo",
      "story_heading",
      "story",
    ]);
    const announcement = look.slots[0];
    expect(announcement).toMatchObject({ kind: "line", upper: true, bold: true });
    expect(look.slots.find((s) => s.name === "story")?.kind).toBe("text");
    // It reads back exactly as stored, like any saved email.
    const stored = JSON.parse(JSON.stringify({ version: 1, items: [look] }));
    const [back] = parseLooks(stored);
    expect(names(back.doc)).toEqual(names(look.doc));
    expect(back.slots).toEqual(look.slots);
    // Nothing usable: no bands, or no words to write.
    expect(templateFromReading({ ...RAW, sections: [] }, kit, "png")).toBeNull();
  });

  it("previews a look with its example's words, and fills it with an email's own", () => {
    const look = templateFromReading(RAW, kit, "png", "lk_test01")!;
    const preview = renderDocHtml(lookPreview(kit, look));
    expect(preview).toContain("FREE SHIPPING OVER $75 THIS WEEK");
    expect(preview).toContain("Twenty percent off every kit");
    // Nothing to show where the products and photo go, so those parts are left out, and the
    // story's words take the whole width.
    expect(preview).not.toContain('<td width="50%" valign="top"');
    expect(preview).not.toContain("<img");
    expect(preview).not.toContain("PICKED FOR YOU");

    const doc = emailFromTemplate(
      kit,
      look,
      {
        subject: WRITTEN.subject,
        preview: WRITTEN.preview,
        slots: { headline: "New kits, three colorways", cta: "See the kits", cta_note: "" },
        buttonUrl: "https://elsewhere.example/buy",
      },
      {
        photo: { url: "https://cdn.shopify.com/photo.jpg", alt: "At the frame" },
        products: [
          {
            title: "Kit",
            price: "$40",
            url: "https://wildthread.com/k",
            image: "https://cdn.shopify.com/k.jpg",
            badge: "New",
          },
        ],
      },
    );
    const html = renderDocHtml(normalizeDoc(JSON.parse(JSON.stringify(doc))));
    expect(html).toContain("New kits, three colorways");
    expect(html).toContain("cdn.shopify.com/photo.jpg");
    expect(html).toContain(">New</td>");
    // The example's words never reach a real email; a button only goes to the brand's site.
    expect(html).not.toContain("Twenty percent");
    expect(html).not.toContain("Ends Sunday");
    expect(html).toContain('href="https://wildthread.com"');
    expect(html).not.toContain("elsewhere.example");
    // A band whose words were all left empty goes.
    expect(names(doc)).not.toContain("Announcement");
    expect(doc.meta.subject).toBe("New kits are here");
  });

  it("offers the brand's own looks first, written for by Claude, then the built-in ones", () => {
    const own = templateFromReading(RAW, kit, "html", "lk_test01")!;
    const looks = emailLooks(kit, WRITTEN, {}, [own]);
    expect(looks.map((l) => l.look)).toEqual(["saved:lk_test01", "banner", "calm"]);
    const html = renderDocHtml(looks[0].doc);
    expect(html).toContain("Behind the colors");
    expect(html).toContain("NEW KITS ARE IN");
    expect(html).not.toContain("ignored");
    // With no words written for a look, the email's own words go where each kind of slot goes.
    const fallback = renderDocHtml(emailLooks(kit, { ...WRITTEN, looks: [] }, {}, [own])[0].doc);
    expect(fallback).toContain("New kits are here");
    expect(fallback).toContain("Our new kits arrived this week.");
    expect(fallback).not.toContain("Twenty percent");
    // The slots, as Claude is shown them.
    const prompt = looksForPrompt([own]);
    expect(prompt).toMatch(/^L1:/);
    expect(prompt).toContain("headline (the main headline");
    expect(prompt).toContain('the example said: "Twenty percent off every kit"');
    expect(prompt).not.toContain("products (");
  });

  it("puts a badge only on a product that was picked", () => {
    const items = [
      {
        ref: "P1",
        title: "Kit",
        price: "$40",
        image: "https://cdn.shopify.com/a.jpg",
        url: "https://wildthread.com/a",
      },
      {
        ref: "P2",
        title: "Yarn",
        price: "$9",
        image: "https://cdn.shopify.com/b.jpg",
        url: "https://wildthread.com/b",
      },
    ] as never[];
    const picked = tidyPicks(["P1", "P2"], items, [
      { product: "p1", badge: "  New   in stock today " },
      { product: "P9", badge: "Gone" },
    ]);
    expect(picked.map((p) => p.badge)).toEqual(["New in stock", undefined]);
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
    expect(good).toMatchObject({ ok: true, tokens: 120, look: { from: "html" } });
    expect(await readEmailExample(kit, example, client(null, "refusal"))).toMatchObject({
      ok: false,
      reason: "declined",
    });
    expect(await readEmailExample(kit, example, client({ ...RAW, sections: [] }))).toMatchObject({
      ok: false,
      reason: "unusable",
    });
  });

  it("is kept per brand, an earlier parts-only look is let go, and a proposal may only rename", () => {
    expect(looksKeyFor("kit")).toBe("email_looks");
    expect(looksKeyFor("kit-11111111-2222-3333-4444-555555555555")).toBe(
      "email_looks-11111111-2222-3333-4444-555555555555",
    );
    const look = templateFromReading(RAW, kit, "html", "lk_test01")!;
    const body = JSON.parse(JSON.stringify({ version: 1, items: [look] }));
    expect(parseLooks(body)).toHaveLength(1);
    const old = {
      id: "lk_old001",
      name: "Old",
      from: "png",
      parts: [{ part: "body", background: "" }],
    };
    expect(parseLooks({ version: 1, items: [old, ...body.items] }).map((l) => l.id)).toEqual([
      "lk_test01",
    ]);
    const entry = findConfig("brand", "email_looks-11111111-2222-3333-4444-555555555555")!;
    expect(entry).toBeTruthy();
    expect(validateConfig(entry, body)).toMatchObject({ ok: true });
    const renamed = { version: 1, items: [{ ...body.items[0], name: "Sale news" }] };
    expect(entry.refuse!(renamed, body)).toBeNull();
    const changed = { version: 1, items: [{ ...body.items[0], slots: [] }] };
    expect(entry.refuse!(changed, body)).toMatch(/Settings → Brand kit/);
  });

  it("keeps an email made in the builder as a look, its words as slots and the rest fixed", () => {
    const doc = newWorkspaceEmail(kit, null);
    // A row of menu links at the top, which belongs to the brand.
    const first = doc.sections[0].rows[0].columns[0].blocks;
    first.unshift({
      id: "navlinks",
      type: "paragraph",
      html: '<a href="https://wildthread.example/shop">Shop</a> | <a href="https://wildthread.example/classes">Classes</a>',
    } as never);
    const look = lookFromDoc(doc, "Our news")!;
    expect(look).not.toBeNull();
    expect(look.from).toBe("builder");
    expect(look.name).toBe("Our news");
    expect(look.slots.filter((s) => s.kind === "headline")).toHaveLength(1);
    expect(look.slots.some((s) => s.block === "navlinks")).toBe(false);
    const footer = look.doc.sections.find((s) => /footer/i.test(s.name));
    const footerIds = new Set(
      footer?.rows.flatMap((r) => r.columns.flatMap((c) => c.blocks.map((b) => b.id))) ?? [],
    );
    expect(look.slots.some((s) => footerIds.has(s.block))).toBe(false);
    expect(new Set(look.slots.map((s) => s.name)).size).toBe(look.slots.length);

    // Kept and read back like a look from an example, then filled with an email's own words.
    const [back] = parseLooks({ version: 1, items: [look] });
    expect(back.slots).toEqual(look.slots);
    const headline = look.slots.find((s) => s.kind === "headline")!;
    const filled = emailFromTemplate(kit, back, {
      subject: "Spring classes",
      preview: "New dates",
      slots: { [headline.name]: "Spring classes are open" },
      buttonUrl: "https://wildthread.example/classes",
    });
    const html = renderDocHtml(filled);
    expect(html).toContain("Spring classes are open");
    expect(html).toContain("Classes</a>");
    expect(html).not.toContain(headline.sample);
  });

  it("won't keep an email with nothing to write in as a look", () => {
    const doc = newWorkspaceEmail(kit, null);
    doc.sections = doc.sections.filter((s) => /footer/i.test(s.name));
    expect(lookFromDoc(doc, "Empty")).toBeNull();
  });
});
