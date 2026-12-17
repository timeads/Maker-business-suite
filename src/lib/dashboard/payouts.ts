/**
 * Payouts from another shop the business runs (one whose sales never reach
 * the connected shop), read from that shop's own payouts export so they can
 * count in one business line on Money → Revenue. Pure: the file is read in
 * the browser, only these rows are sent, and the file is never kept.
 *
 * A payout counts on its payout day at what was charged plus the refunds
 * (which the export writes as negatives), before the platform's fees, the
 * same way the shop's own sales count before fees. Only paid payouts are
 * read: one still on its way or one that failed may never arrive.
 */

import { parseCsv } from "@/lib/stock/import/csv";

export type PayoutRow = {
  day: string;
  charges_cents: number;
  refunds_cents: number;
  fees_cents: number;
  total_cents: number;
  reference: string | null;
};

export type PayoutFile =
  | { ok: true; rows: PayoutRow[]; skipped: number; problems: string[] }
  | { ok: false; error: string };

const NEEDED = ["payout_date", "charges", "total"] as const;

/** "1,234.50", "-250.00", "$12" → whole cents; anything else is null. */
export function moneyCents(text: string): number | null {
  const clean = text.replace(/[$,\s]/g, "");
  if (clean === "") return 0;
  if (!/^-?\d+(\.\d{1,2})?$/.test(clean)) return null;
  const negative = clean.startsWith("-");
  const [whole, part = ""] = clean.replace("-", "").split(".");
  const cents = Number(whole) * 100 + Number(part.padEnd(2, "0"));
  return negative ? -cents : cents;
}

function dayOf(text: string): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(text.trim());
  if (!match) return null;
  const date = new Date(`${match[1]}-${match[2]}-${match[3]}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== match[0]) return null;
  return match[0];
}

/** What a payout adds to its line: charges plus refunds, before fees. */
export const payoutRevenueCents = (p: Pick<PayoutRow, "charges_cents" | "refunds_cents">) =>
  p.charges_cents + p.refunds_cents;

export function readPayoutsFile(text: string): PayoutFile {
  const file = parseCsv(text);
  if (!file.ok) return file;
  const missing = NEEDED.filter((h) => !file.headers.includes(h));
  if (missing.length > 0) {
    return {
      ok: false,
      error:
        "That doesn't look like a payouts export. It needs Payout Date, Charges and Total columns: in the shop's admin, open Payouts and export them as CSV.",
    };
  }
  const rows: PayoutRow[] = [];
  const problems: string[] = [];
  let skipped = 0;
  for (const row of file.rows) {
    const c = row.cells;
    if (Object.values(c).every((v) => v === "")) continue;
    const status = (c.status ?? "paid").toLowerCase();
    if (status !== "" && status !== "paid") {
      skipped += 1;
      continue;
    }
    const day = dayOf(c.payout_date ?? "");
    const charges = moneyCents(c.charges ?? "");
    const refunds = moneyCents(c.refunds ?? "");
    const fees = moneyCents(c.fees ?? "");
    const total = moneyCents(c.total ?? "");
    if (!day || charges === null || refunds === null || fees === null || total === null) {
      problems.push(`Line ${row.line} has a date or amount we can't read, so it's left out.`);
      continue;
    }
    if ((c.currency ?? "").trim() !== "" && c.currency.trim().toUpperCase() !== "USD") {
      problems.push(`Line ${row.line} isn't in US dollars, so it's left out.`);
      continue;
    }
    rows.push({
      day,
      charges_cents: charges,
      // Refunds are negatives in the export; a file that writes them as
      // positives still takes them away.
      refunds_cents: refunds === 0 ? 0 : -Math.abs(refunds),
      fees_cents: Math.abs(fees),
      total_cents: total,
      reference: (c.bank_reference ?? "").trim().slice(0, 60) || null,
    });
  }
  rows.sort((a, b) => a.day.localeCompare(b.day));
  return { ok: true, rows, skipped, problems };
}

/** Adds payouts up by month ("YYYY-MM-01") and line, for the Revenue page. */
export function payoutsByMonth(
  payouts: { payout_day: string; line_id: string; charges_cents: number; refunds_cents: number }[],
): Map<string, Map<string, number>> {
  const out = new Map<string, Map<string, number>>();
  for (const p of payouts) {
    const month = `${p.payout_day.slice(0, 7)}-01`;
    const lines = out.get(month) ?? new Map<string, number>();
    lines.set(
      p.line_id,
      (lines.get(p.line_id) ?? 0) +
        payoutRevenueCents({ charges_cents: p.charges_cents, refunds_cents: p.refunds_cents }),
    );
    out.set(month, lines);
  }
  return out;
}
