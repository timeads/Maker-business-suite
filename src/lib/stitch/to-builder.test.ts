import { describe, expect, it } from "vitest";
import { UNSUBSCRIBE_TAG, defaultDoc, type Block, type EmailDoc } from "@/lib/design/email-doc";
import { renderDocHtml } from "@/lib/design/email-doc-html";
import { normalizeDoc } from "@/lib/design/email-doc-read";
import {
  parseFixedEmail,
  type FixedBox,
  type FixedNode,
  type FixedText,
} from "@/lib/design/fixed-email";
import { docFromFixed, fontOf, layoutFor } from "./to-builder";

let n = 0;
const id = () => `n${++n}`;
const SANS = "'Inter', Helvetica, Arial, sans-serif";
const SERIF = "'Fraunces', Georgia, serif";
const text = (words: string, over: Partial<FixedText> = {}, href?: string): FixedText => ({
  t: "text",
  id: id(),
  runs: [{ text: words, ...(href ? { href } : {}) }],
  size: 16,
  lineHeight: 24,
  color: "#2a2a2a",
  font: SANS,
  weight: 400,
  align: "left",
  ...over,
});
const box = (children: FixedNode[], over: Partial<FixedBox> = {}): FixedBox => ({
  t: "box",
  id: id(),
  dir: "col",
  children,
  ...over,
});
const space = (h: number) => box([], { height: h });

function wildThread() {
  const email = {
    v: 1 as const,
    width: 600 as const,
    pageBg: "#f3efe8",
    pageSpace: 24,
    fonts: [],
    preheader: "New colors are in",
    root: box(
      [
        box([text("Free shipping over $50", { color: "#ffffff", align: "center", size: 12 })], {
          bg: "#1d3557",
          padding: [8, 24, 8, 24],
        }),
        box(
          [
            box([], { w: 90, height: 36 }),
            text("Yarn", { size: 12, weight: 700 }, "https://wildthread.example/yarn"),
            text("Kits", { size: 12, weight: 700 }, "https://wildthread.example/kits"),
            text("Classes", { size: 12, weight: 700 }, "https://wildthread.example/classes"),
          ],
          { dir: "row", padding: [16, 24, 16, 24] },
        ),
        box(
          [
            {
              t: "img",
              id: id(),
              src: "https://cdn.wildthread.example/hero.jpg",
              alt: "Skeins in a basket",
              width: 552,
              height: 300,
            },
          ],
          { padding: [0, 24, 0, 24] },
        ),
        space(24),
        box(
          [
            box([text("Spring sale", { size: 13, weight: 700 })], {
              bg: "#ffd166",
              radius: 400,
              padding: [4, 12, 4, 12],
            }),
          ],
          { padding: [0, 24, 0, 24] },
        ),
        space(16),
        box([text("Colors for the new season.", { size: 48, lineHeight: 52, font: SERIF })], {
          padding: [0, 24, 0, 24],
        }),
        space(12),
        box(
          [
            text(
              "Forty new shades, dyed in small batches in our studio. Take 20% off any skein this week.",
            ),
          ],
          { padding: [0, 24, 0, 24] },
        ),
        space(20),
        box(
          [
            box(
              [
                box([text("Shop the sale", { color: "#ffffff" })], {
                  bg: "#e63946",
                  radius: 6,
                  padding: [12, 24, 12, 24],
                  href: "https://wildthread.example/sale",
                  w: 160,
                }),
                text("Ends Sunday", { size: 14, color: "#666666", w: 120 }),
              ],
              { dir: "row", gap: 16 },
            ),
          ],
          { padding: [0, 24, 0, 24] },
        ),
        space(32),
        box(
          [
            box(
              [
                box(
                  [text("Merino skein", { weight: 700 }), space(4), text("$12.00", { size: 14 })],
                  { bg: "#ffffff", padding: [16, 16, 16, 16], radius: 8, w: 268 },
                ),
                box(
                  [text("Starter kit", { weight: 700 }), space(4), text("$40.00", { size: 14 })],
                  { bg: "#ffffff", padding: [16, 16, 16, 16], radius: 8, w: 268 },
                ),
              ],
              { dir: "row", gap: 16 },
            ),
          ],
          { bg: "#f3efe8", padding: [32, 24, 32, 24] },
        ),
        box(
          [
            text("Wild Thread · 12 Loom Lane", { color: "#ffffff", align: "center", size: 14 }),
            {
              ...text("", { color: "#ffffff", align: "center", size: 14 }),
              runs: [
                { text: "You're getting this because you signed up. " },
                { text: "Unsubscribe", href: UNSUBSCRIBE_TAG, underline: true },
              ],
            },
          ],
          { bg: "#1d3557", padding: [24, 24, 24, 24], gap: 8 },
        ),
      ],
      { bg: "#ffffff" },
    ),
  };
  const parsed = parseFixedEmail(email);
  if (!parsed) throw new Error("fixture isn't a kept email");
  return parsed;
}

const blocks = (doc: EmailDoc): Block[] =>
  doc.sections.flatMap((s) => s.rows.flatMap((r) => r.columns.flatMap((c) => c.blocks)));
const base = () => defaultDoc("ttw", "other");

describe("docFromFixed", () => {
  const doc = docFromFixed(wildThread(), base(), "Spring sale");

  it("comes out as a complete builder email that stays the same when read back", () => {
    expect(doc.v).toBe(2);
    expect(doc.title).toBe("Spring sale");
    expect(doc.meta.previewText).toBe("New colors are in");
    expect(normalizeDoc(doc)).toEqual(doc);
    const html = renderDocHtml(doc);
    expect(html).toContain("Colors for the new season.");
    expect(html).toContain("Merino skein");
  });

  it("keeps the design's page, column and band colors", () => {
    expect(doc.globalStyles.pageBg).toBe("#f3efe8");
    expect(doc.globalStyles.contentBg).toBe("#ffffff");
    expect(doc.sections[0].styles.contentBg).toBe("#1d3557");
    expect(doc.sections.at(-1)!.styles.contentBg).toBe("#1d3557");
    expect(doc.sections.some((s) => s.styles.contentBg === "#f3efe8")).toBe(true);
  });

  it("makes the biggest words the main heading, in the nearest safe typeface", () => {
    const h1 = blocks(doc).find((b) => b.type === "heading");
    expect(h1).toMatchObject({ type: "heading", level: 1, html: "Colors for the new season." });
    expect(doc.globalStyles.text.h1.font).toBe("georgia");
    expect(doc.globalStyles.text.h1.desktop.size).toBe(48);
    expect(doc.globalStyles.text.h1.mobile.size).toBeLessThan(48);
    expect(doc.globalStyles.text.p.font).toBe("arial");
    expect(doc.globalStyles.text.p.color).toBe("#2a2a2a");
  });

  it("turns rounded colored words into a pill and a colored link into a button", () => {
    const pill = blocks(doc).find((b) => b.type === "paragraph" && b.pill);
    expect(pill).toMatchObject({ pill: { bg: "#ffd166", color: "#2a2a2a" } });
    const button = blocks(doc).find((b) => b.type === "button");
    expect(button).toMatchObject({
      label: "Shop the sale",
      url: "https://wildthread.example/sale",
      fill: "#e63946",
      corners: 6,
    });
    expect(button!.styles.color).toBe("#ffffff");
    expect(doc.globalStyles.button.bg).toBe("#e63946");
  });

  it("joins a header's links on one line, on the side they were pushed to", () => {
    const nav = blocks(doc).find(
      (b) => b.type === "paragraph" && b.html.includes("wildthread.example/yarn"),
    );
    expect(nav).toBeTruthy();
    expect(nav!.type === "paragraph" && nav!.html).toContain(
      'href="https://wildthread.example/kits"',
    );
    expect(nav!.styles.align).toBe("right");
  });

  it("lays things side by side as builder columns, each card a color box", () => {
    const rows = doc.sections.flatMap((s) => s.rows);
    expect(rows.some((r) => r.layout === "2:1" || r.layout === "2")).toBe(true);
    const cards = rows.find((r) =>
      r.columns.some((c) =>
        c.blocks.some((b) => b.type === "paragraph" && b.html.includes("Merino")),
      ),
    )!;
    expect(cards.layout).toBe("2");
    const words = cards.columns.flatMap((c) => c.blocks).filter((b) => b.type === "paragraph");
    expect(words.length).toBe(4);
    for (const c of cards.columns) expect(c.styles?.background).toBe("#ffffff");
    // Cards this wide still stack on a phone.
    expect(cards.stackOnMobile).toBe(true);
  });

  it("keeps pictures as wide as they were and spacing on the blocks", () => {
    const img = blocks(doc).find((b) => b.type === "image");
    expect(img).toMatchObject({ src: "https://cdn.wildthread.example/hero.jpg", width: 100 });
    const heading = blocks(doc).find((b) => b.type === "heading")!;
    expect(heading.styles.desktop.padding).toMatchObject({ top: 16, left: 24, right: 24 });
  });

  it("keeps the unsubscribe link, written for Shopify", () => {
    expect(doc.platform).toBe("shopify");
    const footer = doc.sections.at(-1)!;
    expect(footer.name).toBe("Footer");
    expect(renderDocHtml(doc)).toContain(`href="${UNSUBSCRIBE_TAG}"`);
    // Links in a dark band take the band's own link color, so they read.
    expect(footer.styles.linkColor).toBe("#ffffff");
  });

  it("brings nothing in that isn't allowed in a builder email", () => {
    const evil = wildThread();
    const t = evil.root.children[2] as FixedBox;
    (t.children[0] as { alt: string }).alt = '"><script>alert(1)</script>';
    const first = evil.root.children[0] as FixedBox;
    (first.children[0] as FixedText).runs[0].text = "<img src=x onerror=alert(1)>";
    const out = renderDocHtml(docFromFixed(evil, base(), "x"));
    expect(out).not.toContain("<script>alert");
    expect(out).not.toContain("<img src=x");
  });
});

describe("fontOf", () => {
  it("picks the nearest safe typeface", () => {
    expect(fontOf("'Instrument Serif', serif")).toBe("georgia");
    expect(fontOf("'Playfair Display', Georgia, serif")).toBe("georgia");
    expect(fontOf("'Roboto', Helvetica, Arial, sans-serif")).toBe("arial");
    expect(fontOf("'Noto Sans', sans-serif")).toBe("arial");
    expect(fontOf("'Space Mono', monospace")).toBe("courier");
    expect(fontOf("Georgia, serif")).toBe("georgia");
  });
});

describe("layoutFor", () => {
  it("shares the width the way the design did", () => {
    expect(layoutFor([300])).toBe("1");
    expect(layoutFor([270, 270])).toBe("2");
    expect(layoutFor([380, 150])).toBe("2:1");
    expect(layoutFor([150, 380])).toBe("1:2");
    expect(layoutFor([0, 0])).toBe("2");
    expect(layoutFor([1, 1, 1])).toBe("3");
  });
});

/** A class listing shaped like a studio's workshop email: made-up words throughout. */
function classes() {
  const session = (month: string, day: string, title: string) =>
    box(
      [
        box(
          [
            text(month, { size: 11, weight: 700, color: "#ffffff", align: "center", w: 48 }),
            text(day, { size: 22, weight: 700, color: "#ffffff", align: "center", w: 48 }),
          ],
          { bg: "#1f2a44", radius: 10, padding: [8, 8, 8, 8], w: 64 },
        ),
        box(
          [
            box([text("BEGINNER", { size: 10, weight: 700, color: "#1f2a44" })], {
              bg: "#dde6f5",
              radius: 400,
              padding: [2, 8, 2, 8],
            }),
            text(title, { size: 17, weight: 700, color: "#1c1c1c", w: 280 }),
            text("6–9 PM · 3 seats left", { size: 13, color: "#5a5a5a", w: 280 }),
          ],
          { w: 300, gap: 4 },
        ),
        box([], { w: 74, height: 1 }),
        text(
          "Reserve spot",
          { size: 13, weight: 700, color: "#2f4fd8", w: 96 },
          "https://studio.example/book",
        ),
      ],
      {
        dir: "row",
        bg: "#f2eeeb",
        borderColor: "#e3dbd2",
        borderWidth: 1,
        radius: 16,
        padding: [16, 16, 16, 16],
        gap: 16,
        valign: "middle",
        w: 552,
      },
    );
  return parseFixedEmail({
    v: 1,
    width: 600,
    pageBg: "#ece8e3",
    pageSpace: 24,
    fonts: [],
    preheader: "",
    root: box(
      [
        box(
          [
            box(
              [
                {
                  t: "img",
                  id: id(),
                  src: "https://cdn.studio.example/logo.png",
                  alt: "Studio",
                  width: 36,
                  height: 36,
                  w: 36,
                },
                text("RIVER STREET STUDIO", { size: 11, weight: 700, w: 200 }),
              ],
              { dir: "row", gap: 10, valign: "middle", w: 246 },
            ),
            box([], { w: 226, height: 1 }),
            text("ALL DATES", { size: 11, weight: 700, w: 80 }, "https://studio.example/dates"),
          ],
          { dir: "row", padding: [20, 24, 20, 24], valign: "middle" },
        ),
        box(
          [
            box(
              [
                box([text("WINTER CLASSES", { size: 11, weight: 700, color: "#ffffff" })], {
                  bg: "#2f4fd8",
                  radius: 400,
                  padding: [4, 12, 4, 12],
                  w: 140,
                }),
                text("come make with us!", { size: 18, color: "#2f4fd8", w: 170 }),
              ],
              { dir: "row", gap: 12, valign: "middle" },
            ),
            space(16),
            text("Make a rug this winter", {
              size: 44,
              weight: 700,
              font: SERIF,
              color: "#1c1c1c",
            }),
            space(20),
            box(
              [
                box([text("Book a workshop", { size: 15, weight: 700, color: "#ffffff" })], {
                  bg: "#2f4fd8",
                  radius: 400,
                  padding: [12, 22, 12, 22],
                  href: "https://studio.example/book",
                  w: 170,
                }),
                box([text("Open studio hours", { size: 15, weight: 700, color: "#1c1c1c" })], {
                  borderColor: "#1c1c1c",
                  borderWidth: 2,
                  radius: 400,
                  padding: [12, 22, 12, 22],
                  href: "https://studio.example/open",
                  w: 180,
                }),
                box([], { w: 190, height: 1 }),
              ],
              { dir: "row", gap: 12 },
            ),
            space(32),
            box(
              [
                text("Upcoming sessions", { size: 24, weight: 700, font: SERIF, w: 260 }),
                box([], { w: 162, height: 1 }),
                text("SMALL GROUPS · MAX 8", { size: 11, weight: 700, color: "#5a5a5a", w: 130 }),
              ],
              { dir: "row", valign: "bottom" },
            ),
            space(16),
            session("DEC", "12", "Intro to tufting"),
            space(12),
            session("DEC", "19", "Tufted mirror"),
          ],
          { padding: [0, 24, 32, 24] },
        ),
      ],
      { bg: "#fbf8f4" },
    ),
  })!;
}

describe("docFromFixed: rows of the design's own shape", () => {
  const doc = docFromFixed(classes(), defaultDoc("ttw"), "Winter classes");
  const rows = doc.sections.flatMap((s) => s.rows);
  const rowWith = (words: string) =>
    rows.find((r) =>
      r.columns.some((c) =>
        c.blocks.some(
          (b) =>
            ((b.type === "paragraph" || b.type === "heading") && b.html.includes(words)) ||
            (b.type === "button" && b.label === words),
        ),
      ),
    )!;

  it("keeps the header's two sides apart, the logo beside the name, at their own widths", () => {
    const header = rowWith("ALL DATES");
    // The logo and the name sat in a row of their own: they take their places in this one.
    expect(header.columns.length).toBe(3);
    expect(header.columns[0].blocks[0].type).toBe("image");
    expect(header.columns[1].blocks[0].type).toBe("paragraph");
    const widths = header.styles?.widths ?? [];
    expect(widths.length).toBe(3);
    // The empty space before ALL DATES goes to the name, so ALL DATES ends at the right.
    expect(widths[1]).toBeGreaterThan(55);
    expect(widths[2]).toBeLessThan(22);
    expect(header.styles?.gap).toBe(10);
    expect(header.styles?.valign).toBe("middle");
  });

  it("puts a pill and words beside it side by side, as wide as they were and lined up", () => {
    const row = rowWith("come make with us!");
    expect(row.columns.length).toBe(2);
    expect(row.styles?.widths?.reduce((a, b) => a + b, 0)).toBeLessThan(70);
    expect(row.styles?.valign).toBe("middle");
    expect(row.styles?.gap).toBe(12);
    const pill = row.columns[0].blocks[0];
    expect(pill.type === "paragraph" && pill.pill?.bg).toBe("#2f4fd8");
  });

  it("sets two buttons next to each other, the second outlined", () => {
    const row = rowWith("Book a workshop");
    expect(row.columns.length).toBe(2);
    expect(row.styles?.align ?? "left").toBe("left");
    expect(row.styles?.widths?.reduce((a, b) => a + b, 0)).toBeLessThan(80);
    expect(row.styles?.gap).toBe(12);
    // Too wide for a phone side by side, so they go one under the other there.
    expect(row.stackOnMobile).toBe(true);
    const [first, second] = row.columns.map((c) => c.blocks[0]);
    expect(first.type === "button" && first.fill).toBe("#2f4fd8");
    expect(first.type === "button" && first.outline).toBeUndefined();
    expect(second.type === "button" && second.outline).toEqual({ width: 2, color: "#1c1c1c" });
    // Its fill is the color behind it, so it reads as an outline.
    expect(second.type === "button" && second.fill).toBe("#fbf8f4");
  });

  it("makes each session a card row: a date tile, the words, and the link, lined up", () => {
    const card = rowWith("Intro to tufting");
    expect(card.columns.length).toBe(3);
    expect(card.styles).toMatchObject({
      background: "#f2eeeb",
      border: { style: "solid", width: 1, color: "#e3dbd2" },
      radius: 16,
      valign: "middle",
      gap: 16,
      padding: { top: 16, right: 16, bottom: 16, left: 16 },
    });
    const tile = card.columns[0];
    expect(tile.styles).toEqual({ background: "#1f2a44", radius: 10, padding: 8 });
    expect(tile.blocks.map((b) => b.type)).toEqual(["paragraph", "heading"]);
    expect(card.stackOnMobile).toBe(false);
    // The second card sits under the first with the design's space between, not a spacer.
    const second = rowWith("Tufted mirror");
    expect(second.styles?.margin?.top).toBe(12);
    expect(rows.some((r) => r.columns.some((c) => c.blocks.some((b) => b.type === "spacer")))).toBe(
      false,
    );
  });

  it("survives tidying and writes the cards out as tables", () => {
    expect(normalizeDoc(doc)).toEqual(doc);
    const html = renderDocHtml(doc);
    expect(html).toContain("border-radius:16px");
    expect(html).toContain('valign="middle"');
    expect(html).toContain("border:2px solid #1c1c1c");
    expect(html).toContain("background:#1f2a44;border-radius:10px;padding:8px;");
  });
});
