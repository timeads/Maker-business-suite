/**
 * Which purchase order a supplier's parcel belongs to, from the items the
 * supplier lists above its tracking number (pure, tested). Ported from
 * TuftStock's karida-items.ts, made general: the code knows no product,
 * supplier or trade word. A supplier writes, say:
 *
 *   Polyester Yarn                ← a heading (no quantity)
 *   #50 Blueberry 24 cones        ← one item, 24 of them
 *   Frame 75*75 cm 24
 *   6 pcs AK-V (PO XX-202607-835CB5)
 *
 * Each item is matched to an order line by its DISTINCTIVE words: words that
 * appear in this supplier's own order lines, but not in most of them (so a
 * colour name or a model counts, and "yarn" on every line doesn't). A word
 * no line has says nothing either way. An order scores one point per item it
 * still waits for (half if that line has all arrived), plus a quarter when
 * the quantity is exactly what was ordered or what's left.
 */

export interface PoLineLite {
  id: string;
  title: string;
  sku: string | null;
  supplierSku: string | null;
  qtyOrdered: number;
  qtyReceived: number;
}

export interface ShipmentItem {
  /** Heading + line, e.g. "Polyester Yarn #50 Blueberry". */
  text: string;
  qty: number | null;
}

/** Units and filler, in any trade: they count something, they don't name it. */
const FILLER = new Set([
  "the",
  "and",
  "of",
  "for",
  "with",
  "in",
  "to",
  "a",
  "an",
  "new",
  "per",
  "po",
  "pcs",
  "pc",
  "piece",
  "pieces",
  "set",
  "sets",
  "unit",
  "units",
  "pair",
  "pairs",
  "box",
  "boxes",
  "roll",
  "rolls",
  "cone",
  "cones",
  "yard",
  "yards",
  "cm",
  "mm",
  "kg",
  "kgs",
  "color",
  "colors",
  "colour",
  "colours",
]);
// A weight or size ("500g", "3kg", "75cm") describes the item, it doesn't name it.
const MEASURE = /^\d+(?:g|kg|kgs|m|cm|mm|yd|yds|ml|l|in|ft)$/;

/** Lower-case words and numbers; "AK-V" also as "akv", "#50" as "50", "75*75" as "75". */
export function tokens(s: string): Set<string> {
  const out = new Set<string>();
  for (const word of s.toLowerCase().split(/[^a-z0-9-]+/)) {
    if (!word) continue;
    const joined = word.replace(/-/g, "");
    if (joined.length >= 2 && /[a-z]/.test(joined) && /\d/.test(joined)) out.add(joined);
    if (word.includes("-") && joined.length >= 2 && /^[a-z]+$/.test(joined)) out.add(joined);
    for (const part of word.split("-")) {
      if (part.length >= 2 || /^\d+$/.test(part)) out.add(part);
    }
  }
  return out;
}

const QTY_AT_END =
  /^(.*?)[\s,:：-]*\b(\d{1,5})\s*(?:cones?|pcs?|pieces?|rolls?|yards?|sets?|units?|pairs?|boxes)?\s*[.。]?\s*$/i;
const QTY_AT_START = /^(\d{1,5})\s*(?:pcs?|pieces?|sets?|rolls?|units?)\s+(.+)$/i;
const NOT_ITEM =
  /total shipment|weight|kgs?\b|tracking|estimated arrival|https?:|^(hi|hello|dear)\b|hope you|best regards|^b\.?rgds|whatsapp|[（(]\s*ship by/i;

/** The item lines in the text above a tracking line, each with the heading it sits under. */
export function parseItems(before: string): ShipmentItem[] {
  const items: ShipmentItem[] = [];
  let heading = "";
  for (const raw of before.split("\n")) {
    const line = raw
      .trim()
      .replace(/^["“”']+|["“”']+$/g, "")
      .trim();
    if (!line) {
      heading = "";
      continue;
    }
    if (NOT_ITEM.test(line)) continue;
    const start = QTY_AT_START.exec(line);
    const end = start ? null : QTY_AT_END.exec(line);
    const text = start ? start[2]! : end ? end[1]! : null;
    const qty = start ? Number(start[1]) : end ? Number(end[2]) : null;
    if (text && text.trim() && qty !== null) {
      items.push({ text: `${heading} ${text.replace(/\(\s*PO[^)]*\)/i, "")}`.trim(), qty });
    } else {
      heading = line;
    }
  }
  return items;
}

const lineWords = (line: PoLineLite) =>
  tokens(`${line.title} ${line.sku ?? ""} ${line.supplierSku ?? ""}`);

/**
 * The words that can tell one of these lines from another: in at least one
 * line, and (with four or more lines) in no more than half of them.
 */
export function vocabulary(lines: PoLineLite[]): Set<string> {
  const count = new Map<string, number>();
  for (const line of lines) {
    for (const t of lineWords(line)) count.set(t, (count.get(t) ?? 0) + 1);
  }
  const out = new Set<string>();
  for (const [t, n] of count) {
    if (FILLER.has(t) || MEASURE.test(t)) continue;
    if (lines.length >= 4 && n / lines.length > 0.5) continue;
    out.add(t);
  }
  return out;
}

/** How well one item matches one order line: 0 (no), else 0.5–1.25. */
function itemLineScore(item: ShipmentItem, line: PoLineLite, vocab: Set<string>): number {
  const want = [...tokens(item.text)].filter((t) => vocab.has(t));
  const words = want.filter((t) => /[a-z]/.test(t));
  if (words.length === 0) return 0;
  const have = lineWords(line);
  const hit = want.filter((t) => have.has(t));
  const wordsHit = hit.filter((t) => /[a-z]/.test(t));
  // Words must carry it (a colour name, a model), not just a number.
  if (wordsHit.length === 0 || wordsHit.length / words.length < 0.6) return 0;
  // A number the item gives that the line has a different one of ("#50" against "-36").
  const numbers = want.filter((t) => /^\d+$/.test(t));
  if (numbers.length > 0 && !numbers.some((n) => have.has(n))) {
    const lineNumbers = [...have].filter((t) => /^\d+$/.test(t) && vocab.has(t));
    if (lineNumbers.length > 0) return 0;
  }
  const remaining = line.qtyOrdered - line.qtyReceived;
  const base = remaining > 0 ? 1 : 0.5;
  const exactQty = item.qty !== null && (item.qty === remaining || item.qty === line.qtyOrdered);
  return base + (exactQty ? 0.25 : 0);
}

export interface PoItemScore {
  poId: string;
  score: number;
  /** Items with a matching line on this order. */
  matched: number;
}

type PoLines = { id: string; lines: PoLineLite[] };

const vocabOf = (pos: PoLines[]) => vocabulary(pos.flatMap((p) => p.lines));

/** Score each order against the parcel's items (best line per item), highest first. */
export function scorePos(
  items: ShipmentItem[],
  pos: PoLines[],
  vocab = vocabOf(pos),
): PoItemScore[] {
  return pos
    .map((po) => {
      let score = 0;
      let matched = 0;
      for (const item of items) {
        const best = Math.max(0, ...po.lines.map((l) => itemLineScore(item, l, vocab)));
        if (best > 0) matched++;
        score += best;
      }
      return { poId: po.id, score, matched };
    })
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score);
}

/**
 * The order the items clearly point to: at least half the items are on it,
 * and it is at least half an item ahead of the next. Null on a tie.
 */
export function clearWinner(items: ShipmentItem[], scores: PoItemScore[]): PoItemScore | null {
  const [first, second] = scores;
  if (!first || items.length === 0) return null;
  if (first.matched / items.length < 0.5) return null;
  if (second && first.score - second.score < 0.5) return null;
  return first;
}

/**
 * One tracking number carrying two orders' goods (a supplier consolidating):
 * each item goes to the order whose line it matches best (a tie to nobody);
 * it's a split when two or more orders get two items or more each and
 * together they account for 75% of the items. Most items first, or null.
 */
export function splitByPo(
  items: ShipmentItem[],
  pos: PoLines[],
  vocab = vocabOf(pos),
): { poId: string; matched: number }[] | null {
  if (items.length < 4 || pos.length < 2) return null;
  const count = new Map<string, number>();
  for (const item of items) {
    let best = 0;
    let owner: string | null = null;
    for (const po of pos) {
      const s = Math.max(0, ...po.lines.map((l) => itemLineScore(item, l, vocab)));
      if (s > best) {
        best = s;
        owner = po.id;
      } else if (s === best && s > 0) {
        owner = null;
      }
    }
    if (owner) count.set(owner, (count.get(owner) ?? 0) + 1);
  }
  const groups = [...count]
    .filter(([, n]) => n >= 2)
    .map(([poId, matched]) => ({ poId, matched }))
    .sort((a, b) => b.matched - a.matched);
  const covered = groups.reduce((n, g) => n + g.matched, 0);
  return groups.length >= 2 && covered / items.length >= 0.75 ? groups : null;
}

/**
 * What is in the parcel, as lines of one order: each item with a quantity
 * that clearly matches one line (no tie). Quantities on the same line add up.
 */
export function itemsOnPo(
  items: ShipmentItem[],
  po: PoLines,
  vocab: Set<string>,
): { lineId: string; quantity: number }[] {
  const out = new Map<string, number>();
  for (const item of items) {
    if (item.qty === null || item.qty < 1) continue;
    let best = 0;
    let lineId: string | null = null;
    for (const line of po.lines) {
      const s = itemLineScore(item, line, vocab);
      if (s > best) {
        best = s;
        lineId = line.id;
      } else if (s === best && s > 0) {
        lineId = null;
      }
    }
    if (lineId) out.set(lineId, (out.get(lineId) ?? 0) + item.qty);
  }
  return [...out].map(([lineId, quantity]) => ({ lineId, quantity }));
}
