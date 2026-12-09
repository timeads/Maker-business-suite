import { z } from "zod";
import { UNSUBSCRIBE_PLACEHOLDER } from "./email";
import { UNSUBSCRIBE_TAG, escapeHtml, safeHref, safeUrl } from "./email-doc";

/**
 * An email kept from a design (Google Stitch's, docs/stitch-emails.md) in a
 * model of our own: boxes laid out in columns or rows, words in styled runs,
 * pictures, links. It keeps the design's exact look (sizes, colors, gaps,
 * typefaces) instead of rebuilding it from the builder's blocks. The model is
 * checked here on every save and turned into email HTML only by
 * `renderFixedEmail`: tables with explicit widths, inline styles, every word
 * escaped, links and pictures only on https (or the unsubscribe marker).
 */

export const FIXED_WIDTH = 600;
const MAX_NODES = 2000;
const MAX_DEPTH = 14;

const hex = z.string().regex(/^#[0-9a-f]{6}$/);
/** A CSS font stack with nothing in it but names, commas and single quotes. */
const fontStack = z
  .string()
  .max(200)
  .regex(/^[A-Za-z0-9 ,'-]+$/);
const px = (max: number) => z.number().finite().min(0).max(max);
const id = z.string().regex(/^[a-z][a-z0-9]{0,15}$/);
const link = z
  .string()
  .max(500)
  .refine((v) => v === "" || isUnsubscribe(v) || safeHref(v) === v, "Links must start https://");

export const runSchema = z.object({
  text: z.string().max(4000),
  href: link.optional(),
  weight: z.number().int().min(100).max(900).optional(),
  italic: z.boolean().optional(),
  underline: z.boolean().optional(),
  strike: z.boolean().optional(),
  color: hex.optional(),
  size: px(120).optional(),
  font: fontStack.optional(),
  /** A pill: the run on its own colored background. */
  bg: hex.optional(),
  padX: px(60).optional(),
  padY: px(40).optional(),
  radius: px(200).optional(),
  border: hex.optional(),
  spacing: z.number().finite().min(-5).max(30).optional(),
  upper: z.boolean().optional(),
  /** Space before and after the run on its line. */
  ml: px(200).optional(),
  mr: px(200).optional(),
});
export type FixedRun = z.infer<typeof runSchema>;

const textSchema = z.object({
  t: z.literal("text"),
  id,
  runs: z.array(runSchema).min(1).max(60),
  size: px(120),
  lineHeight: px(200),
  color: hex,
  font: fontStack,
  weight: z.number().int().min(100).max(900),
  align: z.enum(["left", "center", "right"]),
  italic: z.boolean().optional(),
  spacing: z.number().finite().min(-5).max(30).optional(),
  upper: z.boolean().optional(),
  /** One line that never wraps (a name, a link, a button). */
  nowrap: z.boolean().optional(),
  /** Width taken in a row (px, on the 600 scale). */
  w: px(FIXED_WIDTH).optional(),
});
export type FixedText = z.infer<typeof textSchema>;

const imgSchema = z.object({
  t: z.literal("img"),
  id,
  src: z
    .string()
    .max(1000)
    .refine((v) => safeUrl(v) === v && v !== "", "Pictures must be https"),
  alt: z.string().max(300),
  width: px(FIXED_WIDTH).refine((v) => v >= 1),
  height: px(4000).refine((v) => v >= 1),
  radius: px(400).optional(),
  href: link.optional(),
  w: px(FIXED_WIDTH).optional(),
});
export type FixedImg = z.infer<typeof imgSchema>;

export type FixedBox = {
  t: "box";
  id: string;
  dir: "col" | "row";
  children: FixedNode[];
  gap?: number;
  bg?: string;
  /** A picture behind the box (shown where the mail app allows it). */
  bgImage?: string;
  padding?: [number, number, number, number];
  radius?: number;
  borderWidth?: number;
  borderColor?: string;
  /** A border on some sides only: widths top, right, bottom, left (with `borderColor`). */
  borderSides?: [number, number, number, number];
  href?: string;
  /** A box with nothing in it keeps its height (a line, a block of color). */
  height?: number;
  /** Where children sit across the box. */
  align?: "left" | "center" | "right";
  valign?: "top" | "middle" | "bottom";
  w?: number;
};
export type FixedNode = FixedBox | FixedText | FixedImg;

const boxSchema: z.ZodType<FixedBox> = z.lazy(() =>
  z.object({
    t: z.literal("box"),
    id,
    dir: z.enum(["col", "row"]),
    children: z.array(nodeSchema).max(80),
    gap: px(FIXED_WIDTH).optional(),
    bg: hex.optional(),
    bgImage: z
      .string()
      .max(1000)
      .refine((v) => safeUrl(v) === v && v !== "")
      .optional(),
    padding: z.tuple([px(300), px(300), px(300), px(300)]).optional(),
    radius: px(400).optional(),
    borderWidth: px(20).optional(),
    borderColor: hex.optional(),
    borderSides: z.tuple([px(20), px(20), px(20), px(20)]).optional(),
    href: link.optional(),
    height: px(4000).optional(),
    align: z.enum(["left", "center", "right"]).optional(),
    valign: z.enum(["top", "middle", "bottom"]).optional(),
    w: px(FIXED_WIDTH).optional(),
  }),
);
const nodeSchema: z.ZodType<FixedNode> = z.lazy(() => z.union([boxSchema, textSchema, imgSchema]));

const googleFontCss = z
  .string()
  .max(600)
  .regex(/^https:\/\/fonts\.googleapis\.com\/css2?\?[A-Za-z0-9_.,:;@&=+%-]+$/);

export const fixedEmailSchema = z.object({
  v: z.literal(1),
  width: z.literal(FIXED_WIDTH),
  pageBg: hex,
  pageSpace: px(120),
  fonts: z.array(googleFontCss).max(6),
  preheader: z.string().max(300).default(""),
  root: boxSchema,
});
export type FixedEmail = z.infer<typeof fixedEmailSchema>;

function isUnsubscribe(v: string) {
  return v === UNSUBSCRIBE_TAG || v === UNSUBSCRIBE_PLACEHOLDER;
}

export function walkFixed(
  node: FixedNode,
  visit: (n: FixedNode, depth: number) => void,
  depth = 0,
) {
  visit(node, depth);
  if (node.t === "box") for (const c of node.children) walkFixed(c, visit, depth + 1);
}

/** Checks an email from a browser or the database; null when it isn't one. */
export function parseFixedEmail(raw: unknown): FixedEmail | null {
  const parsed = fixedEmailSchema.safeParse(raw);
  if (!parsed.success) return null;
  let count = 0;
  let deep = 0;
  const ids = new Set<string>();
  let dupe = false;
  walkFixed(parsed.data.root, (n, d) => {
    count++;
    deep = Math.max(deep, d);
    if (ids.has(n.id)) dupe = true;
    ids.add(n.id);
  });
  if (count > MAX_NODES || deep > MAX_DEPTH || dupe) return null;
  return parsed.data;
}

/* ---------- Editing helpers ---------- */

export function findNode(email: FixedEmail, nodeId: string): FixedNode | null {
  let found: FixedNode | null = null;
  walkFixed(email.root, (n) => {
    if (n.id === nodeId) found = n;
  });
  return found;
}

/** A copy of the email with one node changed. */
export function updateNode(
  email: FixedEmail,
  nodeId: string,
  change: (n: FixedNode) => FixedNode,
): FixedEmail {
  const map = (n: FixedNode): FixedNode => {
    if (n.id === nodeId) return change(n);
    if (n.t === "box") return { ...n, children: n.children.map(map) };
    return n;
  };
  return { ...email, root: map(email.root) as FixedBox };
}

/** A copy of the email without one node. The outermost box always stays. */
export function removeNode(email: FixedEmail, nodeId: string): FixedEmail {
  const map = (n: FixedBox): FixedBox => ({
    ...n,
    children: n.children.filter((c) => c.id !== nodeId).map((c) => (c.t === "box" ? map(c) : c)),
  });
  return { ...email, root: map(email.root) };
}

/** Every word in reading order, for a summary or a search. */
export function fixedPlainText(email: FixedEmail): string {
  const parts: string[] = [];
  walkFixed(email.root, (n) => {
    if (n.t === "text") parts.push(n.runs.map((r) => r.text).join(""));
  });
  return parts.join("\n");
}

/* ---------- Turning it into email HTML ---------- */

const n0 = (v: number) => Math.round(v * 100) / 100;
const attr = (s: string) => escapeHtml(s);

function textCss(t: {
  size?: number;
  lineHeight?: number;
  color?: string;
  font?: string;
  weight?: number;
  italic?: boolean;
  spacing?: number;
  upper?: boolean;
  underline?: boolean;
  strike?: boolean;
}): string {
  const css: string[] = [];
  if (t.font) css.push(`font-family:${t.font}`);
  if (t.size != null) css.push(`font-size:${n0(t.size)}px`);
  if (t.lineHeight != null) css.push(`line-height:${n0(t.lineHeight)}px`);
  if (t.color) css.push(`color:${t.color}`);
  if (t.weight != null) css.push(`font-weight:${t.weight}`);
  if (t.italic) css.push("font-style:italic");
  if (t.spacing) css.push(`letter-spacing:${n0(t.spacing)}px`);
  if (t.upper) css.push("text-transform:uppercase");
  const deco = [t.underline && "underline", t.strike && "line-through"].filter(Boolean);
  css.push(`text-decoration:${deco.length ? deco.join(" ") : "none"}`);
  return css.join(";");
}

function words(text: string): string {
  return escapeHtml(text).replace(/\r?\n/g, "<br>");
}

function runHtml(run: FixedRun, base: FixedText): string {
  const css = [textCss({ ...run, color: run.color ?? (run.href ? base.color : undefined) })];
  if (run.bg) {
    css.push(`background-color:${run.bg}`, "display:inline-block");
    css.push(`padding:${n0(run.padY ?? 4)}px ${n0(run.padX ?? 10)}px`);
  }
  if (run.radius) css.push(`border-radius:${n0(run.radius)}px`);
  if (run.ml) css.push(`margin-left:${n0(run.ml)}px`);
  if (run.mr) css.push(`margin-right:${n0(run.mr)}px`);
  if (run.bg) css.push("white-space:nowrap");
  if (run.border) css.push(`border:1px solid ${run.border}`);
  const style = css.join(";");
  const inner = words(run.text);
  const href = run.href ?? "";
  if (href) return `<a href="${attr(href)}" target="_blank" style="${style}">${inner}</a>`;
  return `<span style="${style}">${inner}</span>`;
}

type Ctx = { marks: boolean };
const mark = (ctx: Ctx, id: string) => (ctx.marks ? ` data-fx="${id}"` : "");

function textHtml(t: FixedText, ctx: Ctx): string {
  const style = [
    "margin:0",
    textCss({ ...t, underline: false }).replace(/;text-decoration:none$/, ""),
    `text-align:${t.align}`,
    t.nowrap ? "white-space:nowrap" : "",
    "mso-line-height-rule:exactly",
  ]
    .filter(Boolean)
    .join(";");
  return `<div${mark(ctx, t.id)} style="${style}">${t.runs.map((r) => runHtml(r, t)).join("")}</div>`;
}

function imgHtml(img: FixedImg, width: number, ctx: Ctx): string {
  const w = Math.max(1, Math.round(Math.min(img.width, width)));
  const h = Math.max(1, Math.round((img.height * w) / img.width));
  const style = [
    "display:block",
    "border:0",
    "outline:none",
    `width:${w}px`,
    `max-width:100%`,
    `height:${h}px`,
    "object-fit:cover",
    img.radius ? `border-radius:${n0(img.radius)}px` : "",
  ]
    .filter(Boolean)
    .join(";");
  const tag = `<img${mark(ctx, img.id)} class="fx-img" src="${attr(img.src)}" alt="${attr(img.alt)}" width="${w}" height="${h}" style="${style}">`;
  return img.href ? `<a href="${attr(img.href)}" target="_blank">${tag}</a>` : tag;
}

/** Widths for a row's children that add up to no more than the room. */
export function rowWidths(children: FixedNode[], room: number, gap: number): number[] {
  const free = Math.max(0, room - gap * Math.max(0, children.length - 1));
  const asked = children.map((c) => Math.max(0, c.w ?? (c.t === "img" ? c.width : 0)));
  const known = asked.reduce((a, b) => a + b, 0);
  const missing = asked.filter((a) => a === 0).length;
  if (missing > 0) {
    const share = Math.max(0, free - known) / missing;
    for (let i = 0; i < asked.length; i++) if (asked[i] === 0) asked[i] = share;
  }
  const total = asked.reduce((a, b) => a + b, 0);
  const scale = total > free && total > 0 ? free / total : 1;
  return asked.map((a) => Math.floor(a * scale));
}

function nodeHtml(node: FixedNode, width: number, ctx: Ctx): string {
  if (node.t === "text") return textHtml(node, ctx);
  if (node.t === "img") return imgHtml(node, width, ctx);
  return boxHtml(node, width, ctx);
}

/** A child of a column, in its own narrower table when it was narrower on the page. */
function colChild(node: FixedNode, room: number, align: string, ctx: Ctx): string {
  const w = node.w ?? (node.t === "img" ? node.width : room);
  if (node.t === "text" && w < room - 2) {
    const width = Math.max(1, Math.floor(w));
    return `<table role="presentation" class="fx-w" width="${width}" align="${align}" cellpadding="0" cellspacing="0" border="0" style="width:${width}px"><tr><td>${textHtml(node, ctx)}</td></tr></table>`;
  }
  if (node.t === "box") return boxHtml(node, Math.min(room, Math.max(1, Math.floor(w))), ctx);
  return nodeHtml(node, room, ctx);
}

function boxHtml(box: FixedBox, width: number, ctx: Ctx, fillPhone = false): string {
  const [pt, pr, pb, pl] = box.padding ?? [0, 0, 0, 0];
  const sides =
    box.borderColor && box.borderSides
      ? box.borderSides
      : box.borderColor && box.borderWidth
        ? ([box.borderWidth, box.borderWidth, box.borderWidth, box.borderWidth] as const)
        : ([0, 0, 0, 0] as const);
  const inner = Math.max(1, Math.floor(width - pl - pr - sides[1] - sides[3]));
  const gap = box.gap ?? 0;
  const align = box.align ?? "left";
  const valign = box.valign ?? "top";

  let content = "";
  if (box.children.length === 0) {
    const h = Math.max(1, Math.round(box.height ?? 1));
    content = `<tr><td height="${h}" style="height:${h}px;line-height:${h}px;font-size:1px">&nbsp;</td></tr>`;
  } else if (box.dir === "col") {
    content = box.children
      .map((c, i) => {
        const space = i > 0 && gap ? `padding-top:${n0(gap)}px;` : "";
        return `<tr><td align="${align}" style="${space}">${colChild(c, inner, align, ctx)}</td></tr>`;
      })
      .join("");
  } else {
    const widths = rowWidths(box.children, inner, gap);
    const wide = widths.filter((w) => w > 180).length >= 2;
    const cells = box.children
      .map((c, i) => {
        const w = widths[i] ?? 0;
        const space = i > 0 && gap ? `padding-left:${n0(gap)}px;` : "";
        const cls = wide ? ' class="fx-stack"' : "";
        return `<td${cls} width="${w + (i > 0 ? gap : 0)}" valign="${valign}" align="${align}" style="${space}width:${w + (i > 0 ? gap : 0)}px">${
          // A column that stacks on a phone fills the screen there.
          c.t === "box" ? boxHtml(c, w, ctx, wide) : nodeHtml(c, w, ctx)
        }</td>`;
      })
      .join("");
    const justify =
      align === "center" ? ' align="center"' : align === "right" ? ' align="right"' : "";
    content = `<tr><td align="${align}"><table role="presentation" cellpadding="0" cellspacing="0" border="0"${justify}${wide ? ' class="fx-w"' : ""}><tr>${cells}</tr></table></td></tr>`;
  }

  const css = [
    `width:${Math.round(width)}px`,
    "border-collapse:separate",
    box.bg ? `background-color:${box.bg}` : "",
    box.bgImage
      ? `background-image:url('${attr(box.bgImage)}');background-size:cover;background-position:center`
      : "",
    box.radius ? `border-radius:${n0(box.radius)}px` : "",
    ...(["top", "right", "bottom", "left"] as const).map((side, i) =>
      sides[i] ? `border-${side}:${n0(sides[i]!)}px solid ${box.borderColor}` : "",
    ),
  ]
    .filter(Boolean)
    .join(";");
  const pad = `padding:${n0(pt)}px ${n0(pr)}px ${n0(pb)}px ${n0(pl)}px`;
  const minH = box.height && box.children.length > 0 ? `height:${Math.round(box.height)}px;` : "";
  const bgAttr = box.bg ? ` bgcolor="${box.bg}"` : "";
  // Wide boxes fill a phone's screen; small ones (a pill, a button) keep their size.
  const fill = width >= 280 || fillPhone ? ' class="fx-w"' : "";
  const table = `<table${mark(ctx, box.id)} role="presentation"${fill} width="${Math.round(width)}" cellpadding="0" cellspacing="0" border="0"${bgAttr} style="${css}"><tr><td valign="${valign}" style="${minH}${pad}"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${content}</table></td></tr></table>`;
  return box.href
    ? `<a href="${attr(box.href)}" target="_blank" style="text-decoration:none;display:block">${table}</a>`
    : table;
}

/** The whole email, ready to paste into an email tool. */
export function renderFixedEmail(
  email: FixedEmail,
  title = "",
  options: { marks?: boolean } = {},
): string {
  const ctx: Ctx = { marks: options.marks === true };
  const fonts = email.fonts.map((f) => `<link href="${attr(f)}" rel="stylesheet">`).join("");
  const pre = email.preheader
    ? `<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent">${escapeHtml(email.preheader)}</div>`
    : "";
  const space = Math.round(email.pageSpace);
  return `<!DOCTYPE html>
<html lang="en" xmlns="http://www.w3.org/1999/xhtml">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="x-apple-disable-message-reformatting">
<title>${escapeHtml(title)}</title>
${fonts}
<style>
body{margin:0;padding:0;-webkit-text-size-adjust:100%}
table{border-collapse:collapse}
img{-ms-interpolation-mode:bicubic}
@media only screen and (max-width:620px){
.fx-w{width:100%!important;max-width:100%!important}
.fx-stack{display:block!important;width:100%!important;padding-left:0!important;padding-top:16px!important}
img.fx-img{width:100%!important;height:auto!important}
}
</style>
</head>
<body style="margin:0;padding:0;background-color:${email.pageBg}">
${pre}<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${email.pageBg}" style="background-color:${email.pageBg}">
<tr><td align="center" style="padding:${space}px 0">
${boxHtml(email.root, FIXED_WIDTH, ctx)}
</td></tr>
</table>
</body>
</html>`;
}
