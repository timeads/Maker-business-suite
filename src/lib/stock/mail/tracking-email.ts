import { senderMatches } from "./query";
import {
  clearWinner,
  itemsOnPo,
  parseItems,
  scorePos,
  splitByPo,
  vocabulary,
  type PoLineLite,
  type ShipmentItem,
} from "./tracking-items";

/**
 * A supplier's shipping emails → tracking numbers on the right purchase
 * order (pure, tested). Ported from TuftStock's karida-email.ts, made
 * general: who to read is the workspace's own email sources, and the code
 * knows no supplier.
 *
 * What such mail looks like: a reply in the thread the order went out in,
 * one block per parcel, the items above the tracking line and an estimated
 * arrival below it. Several parcels per email; a parcel can carry two
 * orders' goods; every reply quotes the history, so only the message's OWN
 * text is read, never a quoted number.
 *
 * Which order is never guessed. A parcel is added by itself only when:
 *  - its own block names exactly one open order, or
 *  - the thread is the one our app emailed an order in, or the thread's
 *    attachments (from anyone but the supplier) name exactly one open order,
 *    and the items agree (or say nothing), or
 *  - the items clearly belong to one open order, or split cleanly across two.
 * Everything else waits for a person to pick the order, with suggestions.
 */

export interface ThreadFile {
  name: string;
  /** Sender of the message it came on. */
  from: string;
}

export interface TrackingEmail {
  messageId: string;
  threadId: string;
  /** ISO. */
  sentAt: string;
  from: string;
  subject: string;
  /** Plain text, quoted history included. */
  body: string;
  /** Files on every message in the thread (our order PDFs carry the reference). */
  threadFiles: ThreadFile[];
}

export interface FoundParcel {
  tracking: string;
  /** "UPS", "FedEx", "DHL", "USPS", a name the supplier wrote, or "". */
  carrier: string;
  mode: "sea" | "air" | null;
  /** The supplier's estimate, YYYY-MM-DD. */
  eta: string | null;
  /** Order references written in this parcel's own block. */
  refsInBlock: string[];
  /** The lines describing what's in it, for a person to read. */
  summary: string;
  items: ShipmentItem[];
}

/** The message's own text: everything above the first quoted-history marker. */
export function ownText(raw: string): string {
  const body = raw.replace(/\r\n?/g, "\n");
  const markers = [
    /^\s*(?:From|发件人)\s*[:：]\s*\S/m,
    /^\s*On .{4,200}wrote:\s*$/m,
    /^\s*>/m,
    /^\s*-{2,}\s*(?:Original|Forwarded) Message/im,
  ];
  let cut = body.length;
  for (const m of markers) {
    const hit = m.exec(body);
    if (hit && hit.index < cut) cut = hit.index;
  }
  return body.slice(0, cut);
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** "Dec. 7" in an email sent 2026-11-10 → 2026-12-07; "Jan. 5" sent in December → next year. */
export function etaDate(month: string, day: string, sentAt: string): string | null {
  const m = MONTHS.indexOf(month.toLowerCase().slice(0, 3));
  const d = Number(day);
  if (m < 0 || d < 1 || d > 31) return null;
  const sent = new Date(sentAt);
  let year = sent.getUTCFullYear();
  if (Date.UTC(year, m, d) < sent.getTime() - 60 * 86400000) year++;
  const date = new Date(Date.UTC(year, m, d));
  if (date.getUTCDate() !== d) return null;
  return date.toISOString().slice(0, 10);
}

// UPS: "1Z" + 16 letters/digits. Everything else needs the words "tracking number".
const UPS = /\b1Z[0-9A-Z]{16}\b/gi;
const LABELED = /tracking\s*(?:number|no\.?|#)\s*[:：]?\s*([A-Z]{0,4}\d[0-9A-Z]{7,30})/gi;
const ETA =
  /Estimated\s+arrival(?:\s+date)?\s*[:：]?\s*(?:around|about|approx\.?)?\s*([A-Za-z]{3,9})\.?\s*(\d{1,2})\b/i;
/** An order reference: two to four letters, a year and month, a code ("XX-202611-D1BC76"). */
const PO_REF = /\b[A-Za-z]{2,4}\s*-\s*\d{6,7}-[0-9A-Za-z]+(?:-[0-9A-Za-z]+)?/g;

/** Every order reference written in some text, once each. */
export function writtenOrderRefs(text: string): string[] {
  return [...new Set([...text.matchAll(PO_REF)].map((m) => m[0]))];
}

function carrierFor(context: string): string {
  if (/fed\s*ex/i.test(context)) return "FedEx";
  if (/\busps\b/i.test(context)) return "USPS";
  const named =
    /shipped\s+by\s+(?:air\s*[（(]\s*)?([A-Za-z][A-Za-z0-9 ]{1,20}?)\s*[）)]?\s*[,，]/i.exec(
      context,
    );
  const name = named?.[1]?.trim() ?? "";
  if (/^ups$/i.test(name)) return "UPS";
  if (/^dhl$/i.test(name)) return "DHL";
  if (/^(air|sea)$/i.test(name)) return "";
  return name.slice(0, 40);
}

function summarize(before: string): string {
  return before
    .split("\n")
    .map((l) => l.trim())
    .filter(
      (l) =>
        l &&
        !/^(hi|hello|dear)\b|hope you|you can track|tracking link|estimated arrival|^best|^b\.?rgds|^[（(]/i.test(
          l,
        ),
    )
    .slice(-8)
    .join(" · ")
    .slice(0, 400);
}

/** Every parcel announced in the email's own text, in order, each with its own block. */
export function findParcels(email: Pick<TrackingEmail, "body" | "sentAt">): FoundParcel[] {
  const text = ownText(email.body);
  const hits: { index: number; end: number; number: string; ups: boolean }[] = [];
  for (const m of text.matchAll(UPS)) {
    hits.push({
      index: m.index,
      end: m.index + m[0].length,
      number: m[0].toUpperCase(),
      ups: true,
    });
  }
  for (const m of text.matchAll(LABELED)) {
    const number = m[1]!.toUpperCase();
    if (/^1Z/.test(number)) continue;
    const at = m.index + m[0].lastIndexOf(m[1]!);
    hits.push({ index: at, end: at + m[1]!.length, number, ups: false });
  }
  hits.sort((a, b) => a.index - b.index);

  const out: FoundParcel[] = [];
  const seen = new Set<string>();
  hits.forEach((h, i) => {
    if (seen.has(h.number)) return;
    seen.add(h.number);
    const prevEnd = i > 0 ? hits[i - 1]!.end : 0;
    const nextStart = i + 1 < hits.length ? hits[i + 1]!.index : text.length;
    const before = text.slice(prevEnd, h.index);
    const after = text.slice(h.end, Math.min(nextStart, h.end + 250)).split(/\n[ \t]*\n/)[0]!;
    const line =
      before.slice(before.lastIndexOf("\n") + 1) +
      text.slice(h.index, h.end) +
      after.split("\n")[0];
    const eta = ETA.exec(after);
    const block = before + after;
    out.push({
      tracking: h.number,
      carrier: h.ups ? "UPS" : carrierFor(line),
      mode: /by\s+sea/i.test(line) ? "sea" : /by\s+air/i.test(line) ? "air" : null,
      eta: eta ? etaDate(eta[1]!, eta[2]!, email.sentAt) : null,
      refsInBlock: [...new Set([...block.matchAll(PO_REF)].map((m) => m[0]))],
      summary: summarize(before),
      items: parseItems(before),
    });
  });
  return out;
}

// ---------------------------------------------------------------------------
// Matching to a purchase order

export interface PoCandidate {
  id: string;
  reference: string;
  /** draft, ordered, partial, closed, cancelled. */
  status: string;
  lines: PoLineLite[];
}

/** Upper-case, no spaces, no ".pdf" / " (1)" / an "order_…_" file prefix. */
export function normalizeRef(s: string): string {
  return s
    .replace(/\.(pdf|csv|xlsx?)$/i, "")
    .replace(/\s*\(\d+\)\s*$/, "")
    .replace(/^order_[a-z0-9_]*?_(?=[A-Za-z]{2,4}\s*-\s*\d)/i, "")
    .replace(/\s+/g, "")
    .toUpperCase();
}

function hexCode(normalized: string): string | null {
  const m = /^[A-Z]{2,4}-\d{6,7}-([0-9A-F]{6})(?:$|[-+])/.exec(normalized);
  return m ? m[1]! : null;
}

/**
 * Does a file name / written reference point at this order? Exact, the same
 * with a suffix on either side, or the same six-character code when the date
 * part is mistyped.
 */
export function refMatches(written: string, poReference: string): boolean {
  const w = normalizeRef(written);
  const r = normalizeRef(poReference);
  if (!w || !r) return false;
  if (w === r) return true;
  if (w.startsWith(r + "-") || w.startsWith(r + "+") || r.startsWith(w + "-")) return true;
  const hw = hexCode(w);
  const hr = hexCode(r);
  return hw !== null && hw === hr;
}

const OPEN = new Set(["draft", "ordered", "partial"]);
const SENT = new Set(["ordered", "partial"]);

export function posNamed(written: string[], pos: PoCandidate[]): PoCandidate[] {
  return pos.filter(
    (po) => OPEN.has(po.status) && written.some((w) => refMatches(w, po.reference)),
  );
}

export interface PlannedParcel extends FoundParcel {
  /** message id + tracking number: never handled twice. */
  key: string;
  messageId: string;
  threadId: string;
  sentAt: string;
  subject: string;
}

export type MatchedBy = "block" | "thread" | "items";

export interface TrackingPlan {
  add: (PlannedParcel & {
    poId: string;
    poReference: string;
    matchedBy: MatchedBy;
    /** What's in it, as lines of that order (only items that clearly match). */
    lines: { lineId: string; quantity: number }[];
  })[];
  review: (PlannedParcel & { suggestions: PoCandidate[]; reason: string })[];
  skipped: { key: string; tracking: string; reason: string }[];
}

export interface TrackingContext {
  /** The supplier's orders (any status; only open ones are matched). */
  pos: PoCandidate[];
  /** The supplier's sender as set in the email source: files from it aren't ours. */
  supplierFrom: string;
  /** Gmail threads our app emailed an order in → that order. */
  threadOrders: Map<string, string>;
  /** Tracking numbers already on some order, upper-case → the orders. */
  existingOn: Map<string, Set<string>>;
  /** Keys handled before (added, placed, dismissed, skipped): never again. */
  handled: Set<string>;
}

export function planTracking(emails: TrackingEmail[], ctx: TrackingContext): TrackingPlan {
  const plan: TrackingPlan = { add: [], review: [], skipped: [] };
  const taken = new Set<string>();
  const byId = new Map(ctx.pos.map((p) => [p.id, p]));
  const ordered = ctx.pos.filter((p) => SENT.has(p.status) && p.lines.length > 0);
  const orderedLines = ordered.map((p) => ({ id: p.id, lines: p.lines }));
  const vocab = vocabulary(ctx.pos.flatMap((p) => p.lines));
  const sorted = [...emails].sort((a, b) => a.sentAt.localeCompare(b.sentAt));

  for (const email of sorted) {
    const ourFiles = email.threadFiles.filter((f) => !senderMatches(f.from, ctx.supplierFrom));
    const threadRefs = ourFiles.map((f) => f.name);
    const emailedPo = byId.get(ctx.threadOrders.get(email.threadId) ?? "");
    const threadPos =
      emailedPo && OPEN.has(emailedPo.status) ? [emailedPo] : posNamed(threadRefs, ctx.pos);

    for (const s of findParcels(email)) {
      const key = `${email.messageId}:${s.tracking}`;
      const base: PlannedParcel = {
        ...s,
        key,
        messageId: email.messageId,
        threadId: email.threadId,
        sentAt: email.sentAt,
        subject: email.subject,
      };
      const add = (p: PoCandidate, matchedBy: MatchedBy) =>
        plan.add.push({
          ...base,
          poId: p.id,
          poReference: p.reference,
          matchedBy,
          lines: itemsOnPo(s.items, p, vocab),
        });
      if (ctx.handled.has(key)) {
        plan.skipped.push({ key, tracking: s.tracking, reason: "handled before" });
        continue;
      }
      const blockPos = posNamed(s.refsInBlock, ctx.pos);
      const split = splitByPo(s.items, orderedLines, vocab);
      const splitPos =
        split && blockPos.every((p) => split.some((g) => g.poId === p.id))
          ? split.map((g) => g.poId)
          : null;

      const on = ctx.existingOn.get(s.tracking);
      if (on || taken.has(s.tracking)) {
        // Already on one order of a two-order parcel: add it to the other.
        const missing =
          splitPos && on && !taken.has(s.tracking) ? splitPos.filter((id) => !on.has(id)) : [];
        if (missing.length > 0 && missing.length < splitPos!.length) {
          taken.add(s.tracking);
          for (const id of missing) add(byId.get(id)!, "items");
          continue;
        }
        plan.skipped.push({ key, tracking: s.tracking, reason: "already on an order" });
        continue;
      }
      taken.add(s.tracking);

      const scores = scorePos(s.items, orderedLines, vocab);
      const winner = clearWinner(s.items, scores);
      if (splitPos) {
        for (const id of splitPos) add(byId.get(id)!, "items");
        continue;
      }
      const share = (p: PoCandidate) =>
        s.items.length && p.lines.length
          ? (scorePos(s.items, [{ id: p.id, lines: p.lines }], vocab)[0]?.matched ?? 0) /
            s.items.length
          : null;
      const t = blockPos.length === 0 && threadPos.length === 1 ? threadPos[0]! : null;
      const tShare = t ? share(t) : null;

      if (blockPos.length === 1) {
        add(blockPos[0]!, "block");
      } else if (t && (tShare === null || tShare >= 0.25)) {
        add(t, "thread");
      } else if (t && winner && winner.poId !== t.id) {
        add(byId.get(winner.poId)!, "items");
      } else if (t) {
        plan.review.push({
          ...base,
          suggestions: [
            t,
            ...scores.map((x) => byId.get(x.poId)!).filter((p) => p.id !== t.id),
          ].slice(0, 3),
          reason: `the items listed don't match ${t.reference}, the order in this email thread`,
        });
      } else if (
        winner &&
        (blockPos.length + threadPos.length === 0 ||
          [...blockPos, ...threadPos].some((p) => p.id === winner.poId))
      ) {
        add(byId.get(winner.poId)!, "items");
      } else if (
        blockPos.length + threadPos.length === 0 &&
        s.items.length > 0 &&
        scores.length === 0 &&
        !threadRefs.some((n) => /\.pdf$/i.test(n))
      ) {
        plan.skipped.push({
          key,
          tracking: s.tracking,
          reason: "none of its items are on an open order (sent straight to a customer?)",
        });
      } else {
        const ranked = scores.map((x) => byId.get(x.poId)!).slice(0, 3);
        const suggestions =
          blockPos.length > 0 ? blockPos : threadPos.length > 0 ? threadPos : ranked;
        const closed = ctx.pos.filter(
          (p) =>
            !OPEN.has(p.status) &&
            [...threadRefs, ...s.refsInBlock].some((w) => refMatches(w, p.reference)),
        );
        plan.review.push({
          ...base,
          suggestions,
          reason:
            suggestions.length > 1
              ? `this email covers ${suggestions.length} open orders (${suggestions.map((p) => p.reference).join(", ")})`
              : closed.length > 0
                ? `its order (${closed.map((p) => p.reference).join(", ")}) is already closed: dismiss it if that's all here`
                : threadRefs.length > 0
                  ? `couldn't tell which order from the files in this thread (${threadRefs.slice(0, 3).join(", ")})`
                  : "no order is attached in this email thread (sent straight to a customer?)",
        });
      }
    }
  }
  return plan;
}
