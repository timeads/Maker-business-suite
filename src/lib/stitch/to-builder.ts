import {
  LINE_HEIGHTS,
  UNSUBSCRIBE_TAG,
  columnWidths,
  docId,
  escapeHtml,
  plainSectionStyles,
  plainStyles,
  type Align,
  type Block,
  type BlockStyles,
  type EmailDoc,
  type FontId,
  type Row,
  type RowLayout,
  type Section,
  type TextStyle,
} from "@/lib/design/email-doc";
import { normalizeDoc } from "@/lib/design/email-doc-read";
import {
  FIXED_WIDTH,
  walkFixed,
  type FixedBox,
  type FixedEmail,
  type FixedNode,
  type FixedRun,
  type FixedText,
} from "@/lib/design/fixed-email";

/**
 * An email kept from a Stitch design (`emails.fixed`) rebuilt from the builder's own blocks
 * (`emails.doc`), so it can be changed in the full editor and kept as a template or a look for
 * "Write with Claude". Pure, no model: a coloured band becomes a section, a row becomes a row of up
 * to three columns, words become headings and paragraphs, a rounded coloured run of words a pill,
 * a coloured link box a button, a picture an image. The design's own colours, sizes, alignment and
 * spacing are kept on each block; what the builder has no setting for (web typefaces, rounded
 * corners on cards, borders inside a band) gives way to the nearest it has.
 *
 * `base` is a new email of the workspace (its brand, logo and brand typefaces); its sections are
 * replaced.
 */
export function docFromFixed(input: FixedEmail, base: EmailDoc, title: string): EmailDoc {
  const email = { ...input, root: settled(input.root) as FixedBox };
  const texts: FixedText[] = [];
  let unsubscribeTag = false;
  walkFixed(email.root, (n) => {
    if (n.t === "text") {
      texts.push(n);
      if (n.runs.some((r) => r.href === UNSUBSCRIBE_TAG)) unsubscribeTag = true;
    }
  });

  // The email's usual type: the words there are most of, and the largest headline.
  const bodyText = mostWords(texts.filter((t) => !isHeading(t))) ?? texts[0];
  const headline = [...texts].filter(isHeading).sort((a, b) => b.size - a.size)[0];
  const g = structuredClone(base.globalStyles);
  g.pageBg = email.pageBg;
  g.contentBg = email.root.bg ?? "#ffffff";
  g.pageSpace = Math.round(Math.min(120, email.pageSpace));
  if (bodyText) g.text.p = typeFrom(g.text.p, bodyText);
  if (headline) {
    const h1 = typeFrom(g.text.h1, headline);
    g.text.h1 = h1;
    // The smaller headings share the headline's typeface and colour at their own sizes.
    for (const [kind, size] of [
      ["h2", 24],
      ["h3", 19],
    ] as const) {
      g.text[kind] = {
        ...h1,
        desktop: { ...h1.desktop, size },
        mobile: { ...h1.mobile, size },
      };
    }
  }
  const firstButton = findButton(email.root);
  if (firstButton) {
    const label = onlyText(firstButton)!;
    const p = firstButton.padding ?? [12, 24, 12, 24];
    const padding = { top: px(p[0]), right: px(p[1]), bottom: px(p[2]), left: px(p[3]) };
    g.button = {
      ...g.button,
      shape: "custom",
      radius: Math.round(Math.min(60, firstButton.radius ?? 0)),
      bg: firstButton.bg!,
      color: label.color,
      border: { ...g.button.border, style: "none" },
      font: fontOf(label.font),
      bold: label.weight >= 600,
      desktop: { ...g.button.desktop, align: "left", padding },
      mobile: { ...g.button.mobile, align: "left", padding: { ...padding } },
    };
  }
  const linkRun = texts.flatMap((t) => t.runs.map((r) => ({ r, t }))).find(({ r }) => r.href);
  if (linkRun) g.link = { ...g.link, color: linkRun.r.color ?? linkRun.t.color };

  const doc: EmailDoc = {
    ...base,
    platform: unsubscribeTag ? "shopify" : base.platform,
    title: title.trim().slice(0, 120) || "Untitled email",
    meta: { subject: "", previewText: email.preheader.slice(0, 160) },
    globalStyles: g,
    sections: [],
  };
  const maker = new Maker(doc);
  doc.sections = maker.sections(email.root);
  return normalizeDoc(doc);
}

/* ---------- Reading the design ---------- */

/**
 * Words whose every run has the same size, weight or color as each other carry that on the words
 * themselves, since the builder sets them for a whole block (Stitch often puts them on the runs).
 */
function settled(node: FixedNode): FixedNode {
  if (node.t === "box") return { ...node, children: node.children.map(settled) };
  if (node.t !== "text") return node;
  const runs = node.runs.filter((r) => r.text.trim());
  const same = <K extends "size" | "weight" | "color">(key: K) => {
    const first = runs[0]?.[key];
    return first !== undefined && runs.every((r) => r[key] === first) ? first : undefined;
  };
  const size = same("size");
  const weight = same("weight");
  const color = same("color");
  return {
    ...node,
    ...(size !== undefined
      ? {
          size: size as number,
          lineHeight: node.lineHeight * ((size as number) / (node.size || 1)),
        }
      : {}),
    ...(weight !== undefined ? { weight: weight as number } : {}),
    ...(color !== undefined && !runs.some((r) => r.bg) ? { color: color as string } : {}),
  };
}

const px = (n: number) => Math.round(Math.max(0, Math.min(80, n)));
const isHeading = (t: FixedText) => t.size >= 22 || (t.size >= 19 && t.weight >= 600);
const levelOf = (t: FixedText): 1 | 2 | 3 => (t.size >= 34 ? 1 : t.size >= 24 ? 2 : 3);

function mostWords(list: FixedText[]): FixedText | undefined {
  const counts = new Map<string, { n: number; t: FixedText }>();
  for (const t of list) {
    const key = `${t.size}|${t.color}|${t.font}`;
    const n = t.runs.reduce((a, r) => a + r.text.length, 0);
    const was = counts.get(key);
    counts.set(key, { n: (was?.n ?? 0) + n, t: was?.t ?? t });
  }
  return [...counts.values()].sort((a, b) => b.n - a.n)[0]?.t;
}

/** The builder's nearest safe typeface to a design's own. */
export function fontOf(stack: string): FontId {
  const s = stack.toLowerCase();
  const first = s.split(",")[0] ?? "";
  if (/mono|courier/.test(s)) return "courier";
  if (/narrow|condensed/.test(first)) return "narrow";
  if (/georgia/.test(first)) return "georgia";
  if (/times/.test(first)) return "times";
  if (/verdana/.test(first)) return "verdana";
  if (/trebuchet/.test(first)) return "trebuchet";
  if (/tahoma/.test(first)) return "tahoma";
  // A web serif (or a stack that ends in serif and not sans-serif) reads nearest as Georgia.
  if (/serif|garamond|baskerville|playfair|lora|merriweather|caslon|didot|bodoni/.test(first)) {
    return /sans/.test(first) ? "arial" : "georgia";
  }
  if (/(^|[\s,])serif\s*$/.test(s)) return "georgia";
  return "arial";
}

const nearestLineHeight = (ratio: number) =>
  LINE_HEIGHTS.reduce((a, b) => (Math.abs(b - ratio) < Math.abs(a - ratio) ? b : a));

function typeFrom(style: TextStyle, t: FixedText): TextStyle {
  const size = Math.round(Math.max(10, Math.min(72, t.size)));
  const lineHeight = nearestLineHeight(t.size > 0 ? t.lineHeight / t.size : 1.5);
  const mobileSize = size > 30 ? Math.max(24, Math.round(size * 0.7)) : size;
  return {
    ...style,
    font: fontOf(t.font),
    color: t.color,
    align: t.align,
    bold: t.weight >= 600,
    italic: !!t.italic,
    uppercase: false,
    letterSpacing: 0,
    sameForMobile: mobileSize === size,
    desktop: { size, lineHeight, spacing: 0 },
    mobile: { size: mobileSize, lineHeight, spacing: 0 },
  };
}

/** The one piece of words inside a box, through boxes that hold only it. */
function onlyText(box: FixedBox): FixedText | null {
  const kids = box.children.filter((c) => !isFiller(c));
  if (kids.length !== 1) return null;
  const only = kids[0];
  if (only.t === "text") return only;
  return only.t === "box" && !only.bg ? onlyText(only) : null;
}

/** An empty box that only holds space open. */
const isFiller = (n: FixedNode): boolean =>
  n.t === "box" && n.children.length === 0 && !n.bg && !n.bgImage && !n.borderWidth;

const isButton = (n: FixedNode): boolean =>
  n.t === "box" && !!n.href && !!n.bg && !n.bgImage && onlyText(n) !== null;

/** Words on their own rounded colour: a badge. */
const isPill = (n: FixedNode): boolean => {
  if (n.t !== "box" || !n.bg || n.href || n.bgImage) return false;
  const t = onlyText(n);
  return !!t && (n.radius ?? 0) >= 12 && t.runs.reduce((a, r) => a + r.text.length, 0) <= 60;
};

function findButton(node: FixedNode): FixedBox | null {
  if (isButton(node)) return node as FixedBox;
  if (node.t !== "box") return null;
  for (const c of node.children) {
    const found = findButton(c);
    if (found) return found;
  }
  return null;
}

/** Words with their bold, italic, underline and links, as the builder keeps them. */
function htmlOf(t: FixedText): string {
  return t.runs
    .map((r: FixedRun) => {
      const upper = r.upper ?? t.upper;
      let s = escapeHtml(upper ? r.text.toUpperCase() : r.text).replace(/\n/g, "<br>");
      if (!s) return "";
      const weight = r.weight ?? t.weight;
      // A run on its own colour inside a line (a code, a price) keeps standing out as bold.
      if ((weight >= 600 && t.weight < 600) || (r.bg && t.weight < 600)) s = `<b>${s}</b>`;
      if (r.italic && !t.italic) s = `<i>${s}</i>`;
      if (r.underline && !r.href) s = `<u>${s}</u>`;
      if (r.href) s = `<a href="${escapeHtml(r.href)}">${s}</a>`;
      return s;
    })
    .join("");
}

/* ---------- Building the document ---------- */

interface Place {
  /** Width of the column the blocks sit in. */
  width: number;
  left: number;
  right: number;
  /** A card's colour behind its blocks. */
  bg?: string;
  /** Where a box's link goes, for the pictures in it. */
  href?: string;
  align?: Align;
}

/** Blocks laid down one under another, with the space above the next one held until it comes. */
class Column {
  blocks: Block[] = [];
  gap = 0;
  add(block: Block, place: Place) {
    block.styles.desktop = {
      padding: {
        top: px(this.gap),
        right: px(place.right),
        bottom: 0,
        left: px(place.left),
      },
    };
    if (place.bg) block.styles.background = place.bg;
    this.gap = 0;
    this.blocks.push(block);
  }

  /** The space held so far, as a spacer of its own (before a card, so the card's colour starts where it did). */
  flush() {
    if (this.gap >= 4) {
      this.blocks.push({
        id: docId("b"),
        type: "spacer",
        height: Math.round(this.gap),
        styles: plainStyles(),
      });
    } else if (this.gap > 0 && this.blocks.length) {
      this.addBelow(this.gap);
    }
    this.gap = 0;
  }

  addBelow(space: number) {
    const last = this.blocks[this.blocks.length - 1];
    if (!last) {
      this.gap += space;
      return;
    }
    if (last.type === "spacer") {
      last.height = Math.round(last.height + space);
      return;
    }
    const p = last.styles.desktop.padding;
    if (p) p.bottom = px(p.bottom + space);
  }
}

class Maker {
  constructor(readonly doc: EmailDoc) {}

  sections(root: FixedBox): Section[] {
    const out: Section[] = [];
    let plain: { rows: Row[]; col: Column } | null = null;
    const closePlain = () => {
      if (!plain) return;
      this.endRow(plain.rows, plain.col);
      const leftover = plain.col.gap;
      if (plain.rows.length) {
        const s = this.section(`Part ${out.length + 1}`, plain.rows);
        s.styles.padding.bottom = px(leftover);
        out.push(s);
      }
      plain = null;
    };
    const kids = root.children;
    const width = FIXED_WIDTH;
    kids.forEach((band, i) => {
      const banded =
        band.t === "box" &&
        ((!!band.bg && band.bg !== root.bg) || !!band.bgImage || hasBorder(band));
      if (!banded) {
        if (!plain) plain = { rows: [], col: new Column() };
        if (i > 0 && root.gap) plain.col.gap += root.gap;
        this.place(band, { width, left: 0, right: 0 }, plain.rows, plain.col);
        return;
      }
      closePlain();
      const box = band as FixedBox;
      const rows: Row[] = [];
      const col = new Column();
      const pad = box.padding ?? [0, 0, 0, 0];
      const inner: Place = { width, left: pad[3], right: pad[1], align: box.align };
      if (box.dir === "row") this.row(box, inner, rows, col);
      else this.children(box, inner, rows, col);
      this.endRow(rows, col);
      if (!rows.length) return;
      const s = this.section(box.href ? "Link" : `Part ${out.length + 1}`, rows);
      s.styles.padding = { top: px(pad[0]), right: 0, bottom: px(pad[2] + col.gap), left: 0 };
      if (box.bg) s.styles.contentBg = box.bg;
      // Links in the band's own color, so they read on it as they did.
      const link = firstLink(box);
      if (link) s.styles.linkColor = link;
      if (box.bgImage) s.styles.image = box.bgImage;
      const sides = box.borderSides;
      const width1 = box.borderWidth ?? (sides ? Math.max(...sides) : 0);
      if (box.borderColor && width1 > 0 && (!sides || sides.every((w) => w > 0))) {
        s.styles.border = { style: "solid", color: box.borderColor, width: Math.round(width1) };
      }
      out.push(s);
    });
    closePlain();
    return out.slice(0, 20).map((s, i) => ({ ...s, name: nameFor(s, i, out.length) }));
  }

  section(name: string, rows: Row[]): Section {
    return { id: docId("s"), name, styles: plainSectionStyles(), rows: rows.slice(0, 60) };
  }

  /** The blocks gathered so far become a one-column row. */
  endRow(rows: Row[], col: Column) {
    if (!col.blocks.length) return;
    rows.push({
      id: docId("r"),
      layout: "1",
      stackOnMobile: true,
      columns: [{ id: docId("c"), blocks: col.blocks }],
    });
    col.blocks = [];
  }

  children(box: FixedBox, place: Place, rows: Row[] | null, col: Column) {
    const kids = box.children;
    kids.forEach((kid, i) => {
      if (i > 0 && box.gap) col.gap += box.gap;
      this.place(kid, place, rows, col);
    });
  }

  /** One node of the design, laid down in a column. `rows` is null inside a column of a row. */
  place(node: FixedNode, place: Place, rows: Row[] | null, col: Column) {
    if (node.t === "text") {
      col.add(this.textBlock(node), place);
      return;
    }
    if (node.t === "img") {
      const room = Math.max(40, place.width - place.left - place.right);
      col.add(
        {
          id: docId("b"),
          type: "image",
          src: node.src,
          alt: node.alt,
          link: node.href ?? place.href ?? "",
          width: Math.max(10, Math.min(100, Math.round((node.width / room) * 100))),
          styles: { ...plainStyles(), align: place.align ?? "center" },
        },
        place,
      );
      return;
    }
    const box = node;
    if (box.children.length === 0) {
      const h = box.height ?? 0;
      if (box.bg && h > 0) {
        // A bar of colour.
        col.flush();
        col.add(
          {
            id: docId("b"),
            type: "spacer",
            height: Math.max(4, Math.round(h)),
            styles: plainStyles(),
          },
          { ...place, bg: box.bg },
        );
      } else col.gap += h;
      return;
    }
    if (isButton(box)) {
      const t = onlyText(box)!;
      const block: Block = {
        id: docId("b"),
        type: "button",
        label: (t.upper
          ? t.runs
              .map((r) => r.text)
              .join("")
              .toUpperCase()
          : t.runs.map((r) => r.text).join("")
        )
          .replace(/\s+/g, " ")
          .trim()
          .slice(0, 60),
        url: box.href ?? "",
        fill: box.bg,
        corners: Math.round(Math.min(60, box.radius ?? 0)),
        styles: {
          ...plainStyles(),
          align: place.align ?? "left",
          color: t.color,
          ...(Math.round(t.size) !== 16 ? { size: Math.round(t.size) } : {}),
        },
      };
      col.add(block, place);
      return;
    }
    if (isPill(box)) {
      const t = onlyText(box)!;
      const block = this.textBlock(t);
      if (block.type === "paragraph") block.pill = { bg: box.bg!, color: t.color };
      block.styles.align = place.align ?? t.align;
      col.add(block, place);
      return;
    }
    const pad = box.padding ?? [0, 0, 0, 0];
    const card = !!box.bg && box.bg !== place.bg;
    const inner: Place = {
      ...place,
      left: place.left + pad[3],
      right: place.right + pad[1],
      ...(card ? { bg: box.bg } : {}),
      ...(box.href ? { href: box.href } : {}),
      ...(box.align ? { align: box.align } : {}),
    };
    if (card) col.flush();
    if (box.bgImage) {
      // A picture behind a card becomes a picture at its top, as wide as the card.
      col.add(
        {
          id: docId("b"),
          type: "image",
          src: box.bgImage,
          alt: "",
          link: box.href ?? place.href ?? "",
          width: 100,
          styles: plainStyles(),
        },
        { ...inner, left: place.left, right: place.right },
      );
      col.gap += Math.min(pad[0], 24);
    } else col.gap += pad[0];

    if (box.dir === "row") this.row(box, inner, rows, col);
    else this.children(box, inner, rows, col);

    col.addBelow(pad[2]);
  }

  /** Things side by side: a row of up to three columns, or words joined on one line. */
  row(box: FixedBox, place: Place, rows: Row[] | null, col: Column) {
    const kids = box.children.filter((c) => !isFiller(c));
    if (kids.length <= 1) {
      kids.forEach((k) => this.place(k, place, rows, col));
      return;
    }
    // Several short pieces of words side by side (links along the top): one line of words.
    const short = (k: FixedNode) =>
      k.t === "text" && k.runs.reduce((a, r) => a + r.text.length, 0) <= 24 && !isHeading(k);
    if (
      (kids.length > 3 && kids.every((k) => k.t === "text")) ||
      (kids.length === 3 && kids.every(short))
    ) {
      const texts = kids as FixedText[];
      const block = this.textBlock(texts[0]);
      if (block.type === "paragraph" || block.type === "heading") {
        block.html = texts.map(htmlOf).join(" &nbsp;&nbsp;&nbsp; ");
        // Pushed to the far side by an empty space before them (a header's links): on that side.
        const before = box.children.slice(0, box.children.indexOf(kids[0]));
        const pushed = before.reduce((a, k) => a + (k.t === "box" ? (k.w ?? 0) : 0), 0) >= 40;
        block.styles.align = pushed ? "right" : (place.align ?? box.align ?? "left");
      }
      col.add(block, place);
      return;
    }
    // Inside a column of a row, the builder can't put columns again: one under another.
    if (!rows) {
      kids.forEach((k, i) => {
        if (i > 0) col.gap += Math.min(box.gap ?? 0, 24);
        this.place(k, place, rows, col);
      });
      return;
    }
    const groups = kids.length <= 3 ? kids.map((k) => [k]) : [[kids[0]], [kids[1]], kids.slice(2)];
    const widths = groups.map((g) =>
      g.reduce(
        (a, k) => a + (k.t === "text" ? (k.w ?? 0) : (k.w ?? (k.t === "img" ? k.width : 0))),
        0,
      ),
    );
    const layout = layoutFor(widths);
    const total = place.width;
    const cols = columnWidths(layout, total);
    const gap = box.gap ?? 0;
    const above = col.gap;
    col.gap = 0;
    this.endRow(rows, col);
    const columns = groups.map((group, i) => {
      const c = new Column();
      c.gap = above;
      const p: Place = {
        ...place,
        width: cols[i],
        left: i === 0 ? place.left : gap / 2,
        right: i === groups.length - 1 ? place.right : gap / 2,
      };
      group.forEach((k, j) => {
        if (j > 0) c.gap += gap;
        this.place(k, p, null, c);
      });
      return { id: docId("c"), blocks: c.blocks };
    });
    if (columns.some((c) => c.blocks.length)) {
      rows.push({ id: docId("r"), layout, stackOnMobile: true, columns });
    }
  }

  textBlock(t: FixedText): Block {
    const heading = isHeading(t);
    const level = levelOf(t);
    const kind = heading ? (`h${level}` as const) : "p";
    const g = this.doc.globalStyles.text[kind];
    const styles: BlockStyles = { ...plainStyles() };
    if (t.align !== g.align) styles.align = t.align;
    if (t.color !== g.color) styles.color = t.color;
    const size = Math.round(Math.max(10, Math.min(72, t.size)));
    if (size !== g.desktop.size) {
      styles.size = size;
      if (size > 30) {
        styles.sameForMobile = false;
        styles.mobile = { size: Math.max(24, Math.round(size * 0.7)) };
      }
    }
    let html = htmlOf(t);
    // Bold that isn't the kind's own stays bold; a heading drawn light stays as the email's headings are.
    if (!heading && t.weight >= 600 && !g.bold) html = `<b>${html}</b>`;
    if (t.italic && !g.italic) html = `<i>${html}</i>`;
    return heading
      ? { id: docId("b"), type: "heading", level, html, styles }
      : { id: docId("b"), type: "paragraph", html, styles };
  }
}

/** The color of the first link in a part of the design. */
function firstLink(node: FixedNode): string | null {
  let found: string | null = null;
  walkFixed(node, (n) => {
    if (found || n.t !== "text") return;
    const run = n.runs.find((r) => r.href);
    if (run) found = run.color ?? n.color;
  });
  return found;
}

const hasBorder = (b: FixedBox) =>
  !!b.borderColor && ((b.borderWidth ?? 0) > 0 || (b.borderSides ?? []).some((w) => w > 0));

/** The builder's arrangement nearest to how the design shares the width. */
export function layoutFor(widths: number[]): RowLayout {
  if (widths.length >= 3) return "3";
  if (widths.length < 2) return "1";
  const [a, b] = widths;
  if (a > 0 && b > 0) {
    if (a / b >= 1.6) return "2:1";
    if (b / a >= 1.6) return "1:2";
  }
  return "2";
}

/** Sections named for what they hold, so the builder's list reads. */
function nameFor(s: Section, i: number, count: number): string {
  const blocks = s.rows.flatMap((r) => r.columns.flatMap((c) => c.blocks));
  const words = blocks
    .map((b) => (b.type === "heading" || b.type === "paragraph" ? b.html : ""))
    .join(" ")
    .toLowerCase();
  if (/unsubscribe/.test(words)) return "Footer";
  if (i === 0 && blocks.length <= 2 && blocks.every((b) => b.type === "paragraph"))
    return "Top bar";
  if (blocks.some((b) => b.type === "heading" && b.level === 1)) return "Headline";
  if (i === count - 1) return "Ending";
  return `Section ${i + 1}`;
}
