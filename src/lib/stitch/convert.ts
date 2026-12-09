import { UNSUBSCRIBE_PLACEHOLDER } from "../design/email";
import { safeHref, safeUrl } from "../design/email-doc";
import {
  FIXED_WIDTH,
  parseFixedEmail,
  type FixedBox,
  type FixedEmail,
  type FixedNode,
  type FixedRun,
  type FixedText,
} from "../design/fixed-email";
import { isText, type MeasuredEl, type MeasuredPage, type MeasuredStyle } from "./measured";

/**
 * Turns a measured Stitch page into our email model, by geometry: wrappers
 * with nothing to see are dropped, and what is left (words, pictures, boxes
 * with a color, border or link) is laid out again in columns and rows by
 * where it actually sat on the page (cuts across the empty space between
 * things, the way a printer would lay out a page). So flex, grid, margins
 * and max-widths all come out as the same plain tables an email can carry.
 * Pure; every number and color is checked as it is read.
 */

type Rect = { x: number; y: number; w: number; h: number };
type Item = { node: FixedNode; rect: Rect };

const TOL = 1.5;

/* ---------- Reading values ---------- */

type Rgba = { r: number; g: number; b: number; a: number };

export function parseColor(v: string): Rgba | null {
  const m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/.exec(
    (v ?? "").trim(),
  );
  if (m) {
    const alpha =
      m[4] == null ? 1 : m[4].endsWith("%") ? Number(m[4].slice(0, -1)) / 100 : Number(m[4]);
    const c = { r: Number(m[1]), g: Number(m[2]), b: Number(m[3]), a: alpha };
    return [c.r, c.g, c.b, c.a].every(Number.isFinite) ? c : null;
  }
  const h = /^#([0-9a-f]{6})$/i.exec((v ?? "").trim());
  if (h) {
    const n = parseInt(h[1]!, 16);
    return { r: n >> 16, g: (n >> 8) & 255, b: n & 255, a: 1 };
  }
  return null;
}

const hex2 = (n: number) =>
  Math.max(0, Math.min(255, Math.round(n)))
    .toString(16)
    .padStart(2, "0");

/** A color as #rrggbb, see-through colors laid over what is behind them. */
export function toHex(v: string, behind = "#ffffff"): string | null {
  const c = parseColor(v);
  if (!c || c.a <= 0.02) return null;
  const b = parseColor(behind) ?? { r: 255, g: 255, b: 255, a: 1 };
  const a = Math.min(1, c.a);
  return `#${hex2(c.r * a + b.r * (1 - a))}${hex2(c.g * a + b.g * (1 - a))}${hex2(c.b * a + b.b * (1 - a))}`;
}

const SERIF = /\bserif\b/i;
const GENERIC = new Set([
  "serif",
  "sans-serif",
  "monospace",
  "cursive",
  "system-ui",
  "ui-sans-serif",
  "ui-serif",
]);

/** A safe font stack from a computed font-family. */
export function fontStackFrom(ff: string): string {
  const names = (ff ?? "")
    .split(",")
    .map((n) => n.trim().replace(/^["']|["']$/g, ""))
    .filter((n) => /^[A-Za-z0-9 -]{1,60}$/.test(n));
  const first = names.find((n) => !GENERIC.has(n.toLowerCase()) && !/^-apple|^BlinkMac/i.test(n));
  const serif =
    names.some((n) => n.toLowerCase() === "serif") ||
    (!names.some((n) => n.toLowerCase() === "sans-serif") && SERIF.test(first ?? ""));
  const fallback = serif ? "Georgia, 'Times New Roman', serif" : "Helvetica, Arial, sans-serif";
  return first ? `'${first}', ${fallback}` : fallback;
}

const finite = (v: unknown, d = 0) => (typeof v === "number" && Number.isFinite(v) ? v : d);
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const round = (v: number) => Math.round(v * 2) / 2;

function rectOf(r: unknown): Rect | null {
  if (!Array.isArray(r) || r.length !== 4) return null;
  const [x, y, w, h] = r.map((n) => finite(n, NaN));
  if (![x, y, w, h].every((n) => Number.isFinite(n!))) return null;
  return { x: x!, y: y!, w: w!, h: h! };
}

function union(rects: Rect[]): Rect {
  const x = Math.min(...rects.map((r) => r.x));
  const y = Math.min(...rects.map((r) => r.y));
  const right = Math.max(...rects.map((r) => r.x + r.w));
  const bottom = Math.max(...rects.map((r) => r.y + r.h));
  return { x, y, w: right - x, h: bottom - y };
}

/* ---------- The conversion ---------- */

export type ConvertResult = { email: FixedEmail; dropped: { icons: number; pictures: number } };

export function convertMeasuredPage(page: MeasuredPage): ConvertResult | null {
  const tree = page?.tree;
  if (!tree || typeof tree !== "object") return null;
  const pageBg = toHex(page.pageBg) ?? "#ffffff";
  const container = findContainer(tree);
  const cRect = rectOf(container.r);
  if (!cRect || cRect.w < 100) return null;
  const scale = FIXED_WIDTH / cRect.w;
  const counters = { t: 0, i: 0, b: 0 };
  const dropped = { icons: 0, pictures: 0 };
  const nextId = (k: "t" | "i" | "b") => `${k}${++counters[k]}`;
  const S = (v: number) => round(v * scale);
  const SR = (r: Rect): Rect => ({
    x: (r.x - cRect.x) * scale,
    y: (r.y - cRect.y) * scale,
    w: r.w * scale,
    h: r.h * scale,
  });

  const ownBg = (el: MeasuredEl, behind: string) => toHex(el.s?.bg ?? "", behind);

  function visual(el: MeasuredEl, behind: string, textish: boolean): boolean {
    const bg = ownBg(el, behind);
    if (bg && bg !== behind) return true;
    if (finite(el.s?.bw) > 0 && toHex(el.s?.bc ?? "", behind)) return true;
    if (el.s?.bgi && safeUrl(el.s.bgi)) return true;
    if (!textish && el.tag === "a" && safeHref(el.href)) return true;
    return false;
  }

  function hidden(el: MeasuredEl): boolean {
    const r = rectOf(el.r);
    return !el.vis || el.d === "none" || !r || r.w < 0.5 || r.h < 0.5 || el.pos === "fixed";
  }

  function hasImg(el: MeasuredEl): boolean {
    return el.k.some(
      (k) => !isText(k) && !hidden(k) && (k.tag === "img" || (!k.icon && hasImg(k))),
    );
  }

  /** Only words (and inline pieces) inside: one text node. */
  function textish(el: MeasuredEl, inlineAncestor = false): boolean {
    if (el.tag === "img" || el.tag === "svg") return false;
    return el.k.every((k) => {
      if (isText(k)) return true;
      if (hidden(k) || k.icon || k.tag === "br") return true;
      if (k.tag === "img" || k.tag === "svg") return false;
      const inline = k.d.startsWith("inline");
      if (!inline && !inlineAncestor) return false;
      return textish(k, inlineAncestor || inline);
    });
  }

  function hasWords(el: MeasuredEl): boolean {
    return el.k.some((k) => (isText(k) ? k.x.trim() !== "" : !hidden(k) && !k.icon && hasWords(k)));
  }

  function styleRun(s: MeasuredStyle, behind: string): Omit<FixedRun, "text"> {
    return {
      color: toHex(s.c, behind) ?? undefined,
      size: S(clamp(finite(s.fs, 16), 6, 120 / scale)),
      font: fontStackFrom(s.ff),
      weight: clamp(Math.round(finite(s.fw, 400) / 100) * 100, 100, 900),
      italic: s.it || undefined,
      underline: s.ul || undefined,
      strike: s.st || undefined,
      spacing: s.ls ? clamp(round(s.ls * scale), -5, 30) : undefined,
      upper: s.up || undefined,
    };
  }

  function runsOf(el: MeasuredEl, behind: string, out: FixedRun[], pre: boolean, href?: string) {
    const link = el.tag === "a" ? safeHref(el.href) || undefined : href;
    for (const k of el.k) {
      if (isText(k)) {
        const text = pre ? k.x : k.x.replace(/\s+/g, " ");
        if (text) out.push({ ...styleRun(el.s, behind), text, href: link });
        continue;
      }
      if (k.tag === "br") {
        out.push({ text: "\n" });
        continue;
      }
      if (hidden(k)) continue;
      if (k.icon) {
        dropped.icons++;
        continue;
      }
      const bg = ownBg(k, behind);
      const border = finite(k.s?.bw) > 0 ? toHex(k.s.bc, behind) : null;
      if (k.d.startsWith("inline-") && ((bg && bg !== behind) || border)) {
        // A pill: its words as one run on its own color.
        const inner: FixedRun[] = [];
        runsOf(k, bg ?? behind, inner, pre || k.s.pre, link);
        const text = inner
          .map((r) => r.text)
          .join("")
          .replace(/\s+/g, " ")
          .trim();
        if (!text) continue;
        const r = rectOf(k.r);
        const tr = rectOf(k.tr) ?? r;
        const first: Partial<FixedRun> = inner.find((x) => x.text.trim()) ?? {};
        out.push({
          ...styleRun(k.s, bg ?? behind),
          ...first,
          text,
          href: first.href ?? link,
          bg: bg && bg !== behind ? bg : undefined,
          border: border ?? undefined,
          padX: r && tr ? clamp(S((r.w - tr.w) / 2), 0, 60) : undefined,
          padY: r && tr ? clamp(S((r.h - tr.h) / 2), 0, 40) : undefined,
          radius: k.s.br ? clamp(S(k.s.br), 0, 200) : undefined,
        });
        continue;
      }
      const from = out.length;
      runsOf(k, behind, out, pre || k.s.pre, link);
      // Space an inline element keeps around itself (links side by side).
      const ml = finite(k.s.ml);
      const mr = finite(k.s.mr);
      if (out.length > from) {
        if (ml > 0) out[from]!.ml = clamp(S(ml), 0, 200);
        if (mr > 0) out[out.length - 1]!.mr = clamp(S(mr), 0, 200);
      }
    }
  }

  function makeText(el: MeasuredEl, behind: string, rect: Rect): Item | null {
    const runs: FixedRun[] = [];
    runsOf(el, behind, runs, el.s.pre);
    // Trim the outer spaces, join neighbours that look the same.
    const merged: FixedRun[] = [];
    for (const r of runs) {
      const last = merged[merged.length - 1];
      const { text: _t, ...a } = r;
      if (last) {
        const { text: _l, ...b } = last;
        if (JSON.stringify(a) === JSON.stringify(b)) {
          last.text += r.text;
          continue;
        }
      }
      merged.push({ ...r });
    }
    if (merged[0]) merged[0].text = merged[0].text.replace(/^\s+/, "");
    const tail = merged[merged.length - 1];
    if (tail) tail.text = tail.text.replace(/\s+$/, "");
    const kept = merged.filter((r) => r.text !== "").slice(0, 60);
    if (kept.length === 0) return null;
    const base = styleRun(el.s, behind);
    const size = base.size ?? 16;
    const lh = finite(el.s.lh) > 0 ? S(el.s.lh) : round(size * 1.3);
    // Runs keep only what differs from the text's own style.
    const runsOut = kept.map((r) => {
      const out: FixedRun = { text: r.text.slice(0, 4000) };
      for (const key of Object.keys(r) as (keyof FixedRun)[]) {
        if (key === "text" || r[key] === undefined) continue;
        if (key in base && (base as Record<string, unknown>)[key] === r[key]) continue;
        (out as Record<string, unknown>)[key] = r[key];
      }
      return out;
    });
    // The unsubscribe link Stitch drew goes nowhere; it becomes the marker the person replaces.
    for (const r of runsOut) {
      if (!r.href && /\bunsubscribe\b/i.test(r.text)) r.href = UNSUBSCRIBE_PLACEHOLDER;
    }
    const align = ["center", "right"].includes(el.s.ta)
      ? (el.s.ta as "center" | "right")
      : el.s.ta === "end"
        ? "right"
        : "left";
    const node: FixedText = {
      t: "text",
      id: nextId("t"),
      runs: runsOut,
      size: clamp(size, 6, 120),
      lineHeight: clamp(lh, 6, 200),
      color: base.color ?? "#000000",
      font: base.font ?? "Helvetica, Arial, sans-serif",
      weight: base.weight ?? 400,
      align,
      italic: base.italic,
      spacing: base.spacing,
      upper: base.upper,
      w: clamp(round(rect.w), 1, FIXED_WIDTH),
    };
    // One line on the page stays one line: email apps measure words a hair wider.
    const words = rectOf(el.tr) ?? rect;
    const oneLine = (rectOf(el.tr) ? words.h * scale : rect.h) < lh * 1.5;
    if (oneLine && !runsOut.some((r) => r.text.includes("\n"))) node.nowrap = true;
    return { node, rect };
  }

  /** A box's own color, picture, corners and border, from the element. */
  function decorate(box: FixedBox, el: MeasuredEl, behind: string) {
    const bg = ownBg(el, behind);
    box.bg = bg && bg !== behind ? bg : undefined;
    const bgi = el.s.bgi ? safeUrl(el.s.bgi) : "";
    if (bgi) box.bgImage = bgi;
    if (el.s.br) box.radius = clamp(S(el.s.br), 0, 400);
    const bc = finite(el.s.bw) > 0 ? toHex(el.s.bc, behind) : null;
    if (bc) {
      const raw = Array.isArray(el.s.bws) ? el.s.bws : [el.s.bw, el.s.bw, el.s.bw, el.s.bw];
      box.borderColor = bc;
      box.borderSides = raw.map((v) =>
        finite(v) > 0 ? Math.max(1, clamp(S(finite(v)), 0, 20)) : 0,
      ) as [number, number, number, number];
    }
  }

  function convert(el: MeasuredEl, behind: string): Item[] {
    if (hidden(el)) return [];
    if (el.icon || el.tag === "svg") {
      dropped.icons++;
      return [];
    }
    const raw = rectOf(el.r)!;
    const rect = SR(raw);
    if (el.tag === "img") {
      const src = safeUrl(el.src);
      if (!src) {
        dropped.pictures++;
        return [];
      }
      return [
        {
          rect,
          node: {
            t: "img",
            id: nextId("i"),
            src,
            alt: (el.alt ?? "").slice(0, 300),
            width: clamp(round(rect.w), 1, FIXED_WIDTH),
            height: clamp(round(rect.h), 1, 4000),
            radius: el.s.br ? clamp(S(el.s.br), 0, 400) : undefined,
            w: clamp(round(rect.w), 1, FIXED_WIDTH),
          },
        },
      ];
    }
    const isTextish = textish(el) && hasWords(el);
    const bgi = el.s.bgi ? safeUrl(el.s.bgi) : "";
    // A picture drawn as a background with nothing on it.
    if (bgi && !hasWords(el) && !hasImg(el)) {
      return [
        {
          rect,
          node: {
            t: "img",
            id: nextId("i"),
            src: bgi,
            alt: "",
            width: clamp(round(rect.w), 1, FIXED_WIDTH),
            height: clamp(round(rect.h), 1, 4000),
            radius: el.s.br ? clamp(S(el.s.br), 0, 400) : undefined,
            w: clamp(round(rect.w), 1, FIXED_WIDTH),
          },
        },
      ];
    }
    const isVisual = visual(el, behind, isTextish);
    const myBg = (isVisual && ownBg(el, behind)) || behind;

    if (isTextish && isVisual) {
      // Words on their own color (a button, a banner line): the element's own
      // padding, the words filling the rest.
      const t = makeText(el, myBg, rect);
      if (!t) return [];
      const text = t.node as FixedText;
      text.w = undefined;
      const pd = Array.isArray(el.s.pd)
        ? (el.s.pd.map((v) => clamp(S(finite(v)), 0, 300)) as [number, number, number, number])
        : undefined;
      const box: FixedBox = {
        t: "box",
        id: nextId("b"),
        dir: "col",
        children: [text],
        padding: pd,
        w: clamp(round(rect.w), 1, FIXED_WIDTH),
      };
      decorate(box, el, behind);
      const href = el.tag === "a" ? safeHref(el.href) : "";
      if (href) text.runs = text.runs.map((r) => ({ ...r, href: r.href ?? href }));
      if (text.align !== "left") box.align = text.align;
      return [{ node: box, rect }];
    }

    let items: Item[];
    if (isTextish) {
      const t = makeText(el, myBg, rect);
      items = t ? [t] : [];
    } else {
      items = [];
      for (const k of el.k) {
        if (isText(k)) {
          if (!k.x.trim()) continue;
          const r = rectOf(k.r);
          if (!r) continue;
          const t = makeText({ ...el, k: [k] }, myBg, SR(r));
          if (t) items.push(t);
        } else {
          items.push(...convert(k, myBg));
        }
      }
    }
    if (!isVisual) return items;
    if (items.length === 0 && !hasWords(el)) {
      // A block of color, a line.
      const box: FixedBox = {
        t: "box",
        id: nextId("b"),
        dir: "col",
        children: [],
        bg: ownBg(el, behind) ?? undefined,
        radius: el.s.br ? clamp(S(el.s.br), 0, 400) : undefined,
        height: clamp(round(rect.h), 1, 4000),
        w: clamp(round(rect.w), 1, FIXED_WIDTH),
      };
      return [{ node: box, rect }];
    }
    const box = layout(items, rect);
    decorate(box, el, behind);
    // The padding measured from the edges includes the border, which draws itself.
    if (box.borderSides && box.padding) {
      const b = box.borderSides;
      box.padding = box.padding.map((p, i) => Math.max(0, round(p - b[i]!))) as FixedBox["padding"];
    }
    const href = el.tag === "a" ? safeHref(el.href) : "";
    if (href) box.href = href;
    return [{ node: box, rect }];
  }

  /** A box around items, laid out by where they sit inside `rect`. */
  function layout(items: Item[], rect: Rect): FixedBox {
    const box: FixedBox = {
      t: "box",
      id: nextId("b"),
      dir: "col",
      children: [],
      w: clamp(round(rect.w), 1, FIXED_WIDTH),
    };
    if (items.length === 0) return box;
    const bb = union(items.map((i) => i.rect));
    const pad: [number, number, number, number] = [
      Math.max(0, round(bb.y - rect.y)),
      Math.max(0, round(rect.x + rect.w - (bb.x + bb.w))),
      Math.max(0, round(rect.y + rect.h - (bb.y + bb.h))),
      Math.max(0, round(bb.x - rect.x)),
    ];
    if (pad.some((p) => p > 0)) box.padding = pad;
    arrange(box, items, bb);
    return box;
  }

  /** Fills `box` with the items, cutting along empty space. */
  function arrange(box: FixedBox, items: Item[], bb: Rect) {
    const rows = cut(items, "y");
    if (rows.length > 1) {
      box.dir = "col";
      placeCol(box, rows, bb);
      return;
    }
    const cols = cut(items, "x");
    if (cols.length > 1) {
      box.dir = "row";
      placeRow(box, cols, bb);
      return;
    }
    if (items.length === 1) {
      box.dir = "col";
      placeCol(box, [items], bb);
      return;
    }
    // Things overlap: stack them top to bottom.
    box.dir = "col";
    placeCol(
      box,
      [...items].sort((a, b) => a.rect.y - b.rect.y).map((i) => [i]),
      bb,
    );
  }

  function groupNode(group: Item[]): Item {
    if (group.length === 1) return group[0]!;
    const bb = union(group.map((g) => g.rect));
    const box: FixedBox = {
      t: "box",
      id: nextId("b"),
      dir: "col",
      children: [],
      w: clamp(round(bb.w), 1, FIXED_WIDTH),
    };
    arrange(box, group, bb);
    return { node: box, rect: bb };
  }

  function placeCol(box: FixedBox, groups: Item[][], bb: Rect) {
    const nodes = groups.map(groupNode).map((n) => inset(n, bb));
    const gaps = nodes.slice(1).map((n, i) => {
      const prev = nodes[i]!.rect;
      return Math.max(0, round(n.rect.y - (prev.y + prev.h)));
    });
    const even = gaps.every((g) => Math.abs(g - (gaps[0] ?? 0)) <= TOL);
    const children: FixedNode[] = [];
    nodes.forEach((n, i) => {
      if (i > 0 && !even && gaps[i - 1]! > 0) {
        children.push({
          t: "box",
          id: nextId("b"),
          dir: "col",
          children: [],
          height: gaps[i - 1]!,
        });
      }
      children.push(n.node);
    });
    box.children = children;
    if (even && gaps[0]) box.gap = gaps[0];
    // How the narrower children sit.
    const votes = { left: 0, center: 0, right: 0 };
    for (const n of nodes) {
      if (n.rect.w >= bb.w - 2) continue;
      const left = n.rect.x - bb.x;
      const right = bb.x + bb.w - (n.rect.x + n.rect.w);
      if (Math.abs(left - right) <= TOL * 2) votes.center++;
      else if (left > right) votes.right++;
      else votes.left++;
    }
    const best = (Object.entries(votes) as [keyof typeof votes, number][]).sort(
      (a, b) => b[1] - a[1],
    )[0]!;
    if (best[1] > 0 && best[0] !== "left") box.align = best[0];
  }

  /**
   * A wide box set in from its column's sides is wrapped in a box with that
   * space as padding, so on a phone (where wide boxes fill the screen) it
   * keeps its margins.
   */
  function inset(n: Item, bb: Rect): Item {
    if (n.rect.w >= bb.w - 4) return n;
    const left = Math.max(0, round(n.rect.x - bb.x));
    // The same space on the right at most, so words aren't squeezed on a phone.
    const right = Math.min(left, Math.max(0, round(bb.x + bb.w - (n.rect.x + n.rect.w))));
    const rightRaw = bb.x + bb.w - (n.rect.x + n.rect.w);
    // Something centered stays centered (the column's alignment does that).
    const centered = Math.abs(left - rightRaw) <= TOL * 3;
    if (left <= 2 || (centered && left > 40 && (n.rect.w < 280 || n.node.t !== "box"))) return n;
    const wrap: FixedBox = {
      t: "box",
      id: nextId("b"),
      dir: "col",
      children: [n.node],
      padding: [0, right, 0, left],
      w: clamp(round(bb.w), 1, FIXED_WIDTH),
    };
    return { node: wrap, rect: { x: bb.x, y: n.rect.y, w: bb.w, h: n.rect.h } };
  }

  function placeRow(box: FixedBox, groups: Item[][], bb: Rect) {
    const nodes = groups.map(groupNode);
    const gaps = nodes.slice(1).map((n, i) => {
      const prev = nodes[i]!.rect;
      return Math.max(0, round(n.rect.x - (prev.x + prev.w)));
    });
    const even = gaps.every((g) => Math.abs(g - (gaps[0] ?? 0)) <= TOL);
    const children: FixedNode[] = [];
    nodes.forEach((n, i) => {
      if (i > 0 && !even && gaps[i - 1]! > 0) {
        children.push({
          t: "box",
          id: nextId("b"),
          dir: "col",
          children: [],
          height: 1,
          w: gaps[i - 1]!,
        });
      }
      n.node.w = clamp(round(n.rect.w), 1, FIXED_WIDTH);
      children.push(n.node);
    });
    box.children = children;
    if (even && gaps[0]) box.gap = gaps[0];
    const tops = nodes.map((n) => n.rect.y - bb.y);
    const mids = nodes.map((n) => n.rect.y + n.rect.h / 2 - (bb.y + bb.h / 2));
    if (!tops.every((t) => Math.abs(t) <= TOL) && mids.every((m) => Math.abs(m) <= TOL * 2)) {
      box.valign = "middle";
    } else if (!tops.every((t) => Math.abs(t) <= TOL)) {
      const bottoms = nodes.map((n) => bb.y + bb.h - (n.rect.y + n.rect.h));
      if (bottoms.every((b) => Math.abs(b) <= TOL)) box.valign = "bottom";
    }
  }

  const rootItems: Item[] = [];
  const rootBg = ownBg(container, pageBg) ?? pageBg;
  for (const k of container.k) {
    if (isText(k)) continue;
    rootItems.push(...convert(k, rootBg));
  }
  if (!rootItems.length) return null;
  const rootRect: Rect = { x: 0, y: 0, w: FIXED_WIDTH, h: cRect.h * scale };
  const root = layout(rootItems, rootRect);
  root.w = undefined;
  if (rootBg !== pageBg) root.bg = rootBg;
  if (container.s.br) root.radius = clamp(S(container.s.br), 0, 400);

  const fonts = (Array.isArray(page.fonts) ? page.fonts : [])
    .filter((f) => typeof f === "string" && /^https:\/\/fonts\.googleapis\.com\/css2?\?/.test(f))
    .filter((f) => !/material/i.test(f))
    .map((f) => f.replace(/&amp;/g, "&"))
    .filter(
      (f) =>
        /^https:\/\/fonts\.googleapis\.com\/css2?\?[A-Za-z0-9_.,:;@&=+%-]+$/.test(f) &&
        f.length <= 600,
    )
    .slice(0, 6);

  const candidate = {
    v: 1,
    width: FIXED_WIDTH,
    pageBg,
    pageSpace: clamp(round(Math.max(0, cRect.y) * scale), 0, 80),
    fonts,
    preheader: "",
    root,
  };
  const email = parseFixedEmail(candidate);
  return email ? { email, dropped } : null;
}

/**
 * The email's own column: the tallest element between 480 and 700 pixels
 * wide (Stitch draws a centered column of about 600). Without one, the body.
 */
function findContainer(tree: MeasuredEl): MeasuredEl {
  let best: MeasuredEl | null = null;
  let bestH = 0;
  const visit = (el: MeasuredEl, depth: number) => {
    if (depth > 12) return;
    const r = rectOf(el.r);
    if (r && el.vis && r.w >= 480 && r.w <= 700 && r.h > bestH * 1.05) {
      best = el;
      bestH = r.h;
    }
    for (const k of el.k) if (!isText(k)) visit(k, depth + 1);
  };
  visit(tree, 0);
  return best ?? tree;
}

/** Splits items into runs along one direction wherever empty space crosses the whole set. */
function cut(items: Item[], axis: "x" | "y"): Item[][] {
  const start = (i: Item) => (axis === "y" ? i.rect.y : i.rect.x);
  const size = (i: Item) => (axis === "y" ? i.rect.h : i.rect.w);
  const sorted = [...items].sort((a, b) => start(a) - start(b));
  const groups: Item[][] = [];
  let end = -Infinity;
  for (const item of sorted) {
    if (groups.length === 0 || start(item) >= end - TOL) {
      groups.push([item]);
      end = start(item) + size(item);
    } else {
      groups[groups.length - 1]!.push(item);
      end = Math.max(end, start(item) + size(item));
    }
  }
  return groups;
}
