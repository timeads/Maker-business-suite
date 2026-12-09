import { describe, expect, it } from "vitest";
import {
  FIXED_WIDTH,
  findNode,
  fixedPlainText,
  parseFixedEmail,
  removeNode,
  renderFixedEmail,
  rowWidths,
  updateNode,
  walkFixed,
  type FixedEmail,
  type FixedText,
} from "../design/fixed-email";
import { UNSUBSCRIBE_PLACEHOLDER } from "../design/email";
import { convertMeasuredPage, fontStackFrom, parseColor, toHex } from "./convert";
import fixture from "./fixtures/wild-thread-measured.json";
import type { MeasuredPage } from "./measured";

/**
 * A page measured by the walker in a real browser (a made-up yarn shop's
 * sale email: header with links, a hero with a badge, a grid of four
 * product cards, a button, a picture beside words, a footer).
 */
const page = fixture as unknown as MeasuredPage;

describe("reading the browser's values", () => {
  it("reads colors, blends see-through ones over what's behind, keeps font names", () => {
    expect(parseColor("rgb(255, 0, 0)")).toMatchObject({ r: 255, g: 0, b: 0 });
    expect(toHex("rgba(0, 0, 0, 0.5)", "#ffffff")).toBe("#808080");
    expect(toHex("rgba(0, 0, 0, 0)")).toBeNull();
    expect(fontStackFrom('"Playfair Display", Georgia, serif')).toMatch(/^'Playfair Display'/);
    // Nothing but names gets through.
    expect(fontStackFrom("x;}</style><script>")).not.toMatch(/[;}<>]/);
  });
});

describe("converting a measured Stitch page", () => {
  const result = convertMeasuredPage(page)!;

  it("gives an email our model accepts, 600 wide", () => {
    expect(result).not.toBeNull();
    expect(parseFixedEmail(result.email)).not.toBeNull();
    expect(result.email.width).toBe(FIXED_WIDTH);
    expect(result.email.root.w ?? FIXED_WIDTH).toBeLessThanOrEqual(FIXED_WIDTH);
  });

  it("keeps every word, in reading order", () => {
    const text = fixedPlainText(result.email);
    const order = ["Wild Thread", "SPRING SALE", "rug", "New colors just landed", "Marigold"];
    let at = -1;
    for (const word of order) {
      const i = text.indexOf(word);
      expect(i, word).toBeGreaterThan(at);
      at = i;
    }
    expect(text).toContain("Shop the sale");
    expect(text).toMatch(/Unsubscribe/i);
  });

  it("keeps the links and lays the cards out two to a row", () => {
    const links = new Set<string>();
    let rowsOfTwoCards = 0;
    walkFixed(result.email.root, (n) => {
      if (n.t === "text") for (const r of n.runs) if (r.href) links.add(r.href);
      if (n.t === "box" && n.href) links.add(n.href);
      if (n.t === "img" && n.href) links.add(n.href);
      if (n.t === "box" && n.dir === "row" && n.children.length === 2) {
        if (n.children.every((c) => c.t === "box" && c.borderColor)) rowsOfTwoCards++;
      }
    });
    expect(links).toContain("https://wildthread.example/sale");
    expect(links).toContain("https://wildthread.example/p/1");
    expect(rowsOfTwoCards).toBe(2);
    // A footer "Unsubscribe" with nowhere to go gets the marker to paste over.
    expect(links).toContain(UNSUBSCRIBE_PLACEHOLDER);
  });

  it("returns nothing for a page with no email in it", () => {
    expect(convertMeasuredPage({ ...page, tree: { ...page.tree, k: [] } })).toBeNull();
  });
});

const tiny = (over: Partial<FixedEmail> = {}): FixedEmail => ({
  v: 1,
  width: 600,
  pageBg: "#f4f4f4",
  pageSpace: 20,
  fonts: [],
  preheader: "",
  root: {
    t: "box",
    id: "b1",
    dir: "col",
    bg: "#ffffff",
    padding: [10, 10, 10, 10],
    children: [
      {
        t: "text",
        id: "t1",
        size: 16,
        lineHeight: 24,
        color: "#111111",
        font: "Arial, sans-serif",
        weight: 400,
        align: "left",
        runs: [{ text: "Hello <b>there</b> & welcome" }],
      },
      {
        t: "img",
        id: "i1",
        src: "https://example.com/a.jpg",
        alt: 'A "rug"',
        width: 580,
        height: 300,
      },
    ],
  },
  ...over,
});

describe("the email model", () => {
  it("refuses links and pictures that aren't https, and repeated ids", () => {
    const e = tiny();
    expect(parseFixedEmail(e)).not.toBeNull();
    const badImg = updateNode(e, "i1", (n) => ({ ...n, src: "http://example.com/a.jpg" }));
    expect(parseFixedEmail(badImg)).toBeNull();
    const badLink = updateNode(e, "t1", (n) =>
      n.t === "text" ? { ...n, runs: [{ text: "x", href: "javascript:alert(1)" }] } : n,
    );
    expect(parseFixedEmail(badLink)).toBeNull();
    const dupe = updateNode(e, "i1", (n) => ({ ...n, id: "t1" }));
    expect(parseFixedEmail(dupe)).toBeNull();
    const badFont = updateNode(e, "t1", (n) =>
      n.t === "text" ? { ...n, font: "x;}</style>" } : n,
    );
    expect(parseFixedEmail(badFont)).toBeNull();
  });

  it("finds, changes and takes out a node", () => {
    const e = tiny();
    expect(findNode(e, "i1")?.t).toBe("img");
    expect(findNode(removeNode(e, "i1"), "i1")).toBeNull();
    expect(findNode(removeNode(e, "b1"), "b1")).not.toBeNull();
  });

  it("shares a row's room by the widths it was given", () => {
    const words = tiny().root.children[0] as FixedText;
    const a = { ...words, id: "a", w: 200 };
    const b = { ...words, id: "b", w: undefined };
    expect(rowWidths([a, b], 600, 20)).toEqual([200, 380]);
  });
});

describe("the email HTML", () => {
  it("escapes every word and attribute and draws tables with widths", () => {
    const html = renderFixedEmail(tiny(), "Sale <now>");
    expect(html).toContain("Hello &lt;b&gt;there&lt;/b&gt; &amp; welcome");
    expect(html).toContain("A &quot;rug&quot;");
    expect(html).toContain("<title>Sale &lt;now&gt;</title>");
    expect(html).not.toContain("<b>there</b>");
    expect(html).toMatch(/<table[^>]*width="600"/);
    expect(html).not.toContain("data-fx");
    expect(renderFixedEmail(tiny(), "t", { marks: true })).toContain('data-fx="t1"');
  });

  it("hides the preheader and keeps the unsubscribe marker", () => {
    const e = updateNode(tiny({ preheader: "Up to 30% off" }), "t1", (n) =>
      n.t === "text" ? { ...n, runs: [{ text: "Unsubscribe", href: UNSUBSCRIBE_PLACEHOLDER }] } : n,
    );
    const html = renderFixedEmail(e, "t");
    expect(html).toMatch(/display:none[^>]*>Up to 30% off/);
    expect(html).toContain(`href="${UNSUBSCRIBE_PLACEHOLDER}"`);
  });
});
