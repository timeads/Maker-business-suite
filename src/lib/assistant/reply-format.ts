/**
 * The assistant's replies, read into a few kinds of block so they can be
 * drawn with some shape: headings, paragraphs, lists and tables. Claude
 * writes them in Markdown; only the handful of marks below are read, and
 * everything else stays plain text. Links are kept only when they point
 * inside the app. Pure: the page draws the blocks as
 * React nodes (never as HTML), so nothing in a reply can become markup.
 */

export type Inline = {
  text: string;
  bold?: boolean;
  italic?: boolean;
  code?: boolean;
  /** A link inside this app (a help article, a page in the workspace). Never another site. */
  href?: string;
};

export type ReplyBlock =
  | { kind: "heading"; text: Inline[] }
  | { kind: "paragraph"; lines: Inline[][] }
  | { kind: "list"; ordered: boolean; start: number; items: Inline[][] }
  | {
      kind: "table";
      head: Inline[][];
      rows: { cells: Inline[][]; sub: boolean }[];
      numeric: boolean[];
    };

/** Only a path in this app: one slash, then plain path characters. */
const IN_APP = /^\/(?!\/)[\w\-./#?=&%]*$/;

/** `[words](/help/slug)`, `**bold**`, `*italic*` / `_italic_` and `` `code` `` within a line. */
export function readInline(line: string): Inline[] {
  const out: Inline[] = [];
  const marks =
    /\[([^\]\n]+)\]\(([^)\s]+)\)|\*\*(.+?)\*\*|`([^`]+)`|(?<![\w*])\*(?!\s)(.+?)(?<!\s)\*(?![\w*])|(?<!\w)_(?!\s)(.+?)(?<!\s)_(?!\w)/g;
  let at = 0;
  for (const match of line.matchAll(marks)) {
    const index = match.index ?? 0;
    if (index > at) out.push({ text: line.slice(at, index) });
    if (match[1] !== undefined) {
      // A link elsewhere stays as its words: replies only ever point inside the app.
      const href = IN_APP.test(match[2]) ? match[2] : undefined;
      out.push(...readInline(match[1]).map((p) => (href ? { ...p, href } : p)));
    } else if (match[3] !== undefined)
      out.push(...readInline(match[3]).map((p) => ({ ...p, bold: true })));
    else if (match[4] !== undefined) out.push({ text: match[4], code: true });
    else out.push(...readInline(match[5] ?? match[6]).map((p) => ({ ...p, italic: true })));
    at = index + match[0].length;
  }
  if (at < line.length) out.push({ text: line.slice(at) });
  return out.filter((p) => p.text !== "");
}

const HEADING = /^#{1,6}\s+(.+?)\s*#*\s*$/;
/** A line that is all bold, with nothing after it but a colon: a heading. */
const BOLD_LINE = /^\*\*([^*]+?)\*\*:?\s*$/;
const BULLET = /^\s*[-*•]\s+(.*)$/;
const NUMBERED = /^\s*(\d{1,3})[.)]\s+(.*)$/;
const TABLE_ROW = /^\s*\|.*\|\s*$/;
const TABLE_RULE = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;

const cellsOf = (row: string) =>
  row
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((cell) => cell.trim());

/** A cell that is a figure: a sum, a count or a share, maybe "about" one. */
const FIGURE = /^(about |around |roughly |~|≈)?[-−]?[$€£]?\d[\d,.]*\s*(k|m|%)?$/i;

function readTable(lines: string[]): ReplyBlock {
  const [headRow, , ...bodyRows] = lines;
  const head = cellsOf(headRow);
  const width = head.length;
  const rows = bodyRows.map((row) => {
    const cells = cellsOf(row);
    while (cells.length < width) cells.push("");
    return cells.slice(0, width);
  });
  const numeric = head.map((_, col) => {
    const filled = rows.map((r) => r[col]).filter((c) => c !== "");
    return filled.length > 0 && filled.every((c) => FIGURE.test(c));
  });
  return {
    kind: "table",
    head: head.map(readInline),
    rows: rows.map((cells) => {
      // "– Mini-tuft" under a row above: a part of it, drawn indented.
      const sub = /^[–—-]\s+/.test(cells[0]);
      return {
        sub,
        cells: cells.map((c, i) => readInline(i === 0 && sub ? c.replace(/^[–—-]\s+/, "") : c)),
      };
    }),
    numeric,
  };
}

export function readReply(text: string): ReplyBlock[] {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const blocks: ReplyBlock[] = [];
  let paragraph: Inline[][] = [];
  const flush = () => {
    if (paragraph.length > 0) blocks.push({ kind: "paragraph", lines: paragraph });
    paragraph = [];
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.trim() === "") {
      flush();
      continue;
    }
    if (TABLE_ROW.test(line) && i + 1 < lines.length && TABLE_RULE.test(lines[i + 1])) {
      flush();
      const table = [line, lines[i + 1]];
      i += 2;
      while (i < lines.length && TABLE_ROW.test(lines[i])) table.push(lines[i++]);
      i -= 1;
      blocks.push(readTable(table));
      continue;
    }
    const heading = HEADING.exec(line) ?? BOLD_LINE.exec(line.trim());
    if (heading) {
      flush();
      blocks.push({ kind: "heading", text: readInline(heading[1].replace(/:$/, "")) });
      continue;
    }
    const bullet = BULLET.exec(line);
    const numbered = bullet ? null : NUMBERED.exec(line);
    if (bullet || numbered) {
      flush();
      const ordered = numbered !== null;
      const item = readInline(bullet ? bullet[1] : numbered![2]);
      const last = blocks.at(-1);
      if (last?.kind === "list" && last.ordered === ordered) last.items.push(item);
      else
        blocks.push({
          kind: "list",
          ordered,
          start: numbered ? Number(numbered[1]) : 1,
          items: [item],
        });
      continue;
    }
    // A line under a list item that isn't a new item carries it on.
    const last = blocks.at(-1);
    if (paragraph.length === 0 && last?.kind === "list" && /^\s{2,}\S/.test(line)) {
      last.items[last.items.length - 1].push({ text: " " }, ...readInline(line.trim()));
      continue;
    }
    paragraph.push(readInline(line));
  }
  flush();
  return blocks;
}
