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

  it("lays things side by side as builder columns, with each card's color behind its blocks", () => {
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
    for (const b of words) expect(b.styles.background).toBe("#ffffff");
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
