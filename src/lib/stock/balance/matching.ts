import { absorbedPayments, type LedgerEntryInput } from "./balance";

/**
 * Payments that plainly paid particular bills (pure, unit-tested).
 *
 * The account is a running balance, and by default a payment clears the
 * oldest bills first. But a payment of exactly one bill's amount, or exactly
 * what a few bills add up to, was almost always meant for those bills, even
 * when older ones are still open. This finds those, so the ageing and the
 * history count them against the bills they were for. It never guesses: when
 * two bills, or two sets of bills, fit a payment equally well, the payment is
 * left to the oldest-first rule.
 *
 * Only payments since the latest statement are matched, and only to bills
 * since it, dated on or before the payment and not already taken by an
 * earlier payment: a statement settles everything before it, so what it says
 * stands. Payments go in date order. A payment seen from both the bank's side and the
 * supplier's counts once, as the balance counts it.
 */

/** How many bills a payment may cover at most when it pays several at once. */
export const MAX_BILLS_PER_PAYMENT = 6;
/** How many of the newest candidate bills are tried for a several-bill match. */
const MAX_CANDIDATES = 18;

/**
 * The same invoice written down twice (same number and amount): only the
 * newest counts, the first written down where two share a day, as the ageing
 * keeps them.
 */
export function duplicateInvoices(entries: LedgerEntryInput[]): Set<string> {
  const duplicates = new Set<string>();
  const seen = new Set<string>();
  const invoices = entries
    .filter((e) => e.type === "INVOICE")
    .map((e, i) => ({ e, i }))
    .sort((a, b) => b.e.entryDate.getTime() - a.e.entryDate.getTime() || a.i - b.i);
  for (const { e } of invoices) {
    const key = `${(e.reference ?? e.id).toUpperCase()}|${e.amount.toFixed(2)}`;
    if (seen.has(key)) duplicates.add(e.id);
    else seen.add(key);
  }
  return duplicates;
}

/**
 * Payment id → the ids of the bills it paid whole. Only payments that plainly
 * paid particular bills are in the map.
 */
export function matchedPayments(entries: LedgerEntryInput[], asOf: Date): Map<string, string[]> {
  const live = entries.filter((e) => e.supersededById === null && e.entryDate <= asOf);
  const absorbed = absorbedPayments(live.filter((e) => e.type !== "STATEMENT"));
  const duplicates = duplicateInvoices(live);
  // A statement closes its day: entries on its day came before it.
  const since = Math.max(
    -Infinity,
    ...live
      .filter((e) => e.type === "STATEMENT" && e.statedBalance !== null)
      .map((e) => e.entryDate.getTime()),
  );
  const invoices = live.filter((e) => e.type === "INVOICE" && !duplicates.has(e.id));
  const payments = live
    .map((e, i) => ({ e, i }))
    .filter(
      ({ e }) =>
        e.type === "PAYMENT" &&
        !absorbed.has(e.id) &&
        e.amount.gt(0) &&
        e.entryDate.getTime() > since,
    )
    .sort((a, b) => a.e.entryDate.getTime() - b.e.entryDate.getTime() || a.i - b.i)
    .map((x) => x.e);

  const taken = new Set<string>();
  const out = new Map<string, string[]>();
  for (const payment of payments) {
    const paidOn = payment.entryDate.getTime();
    const candidates = invoices
      .filter((inv) => {
        const t = inv.entryDate.getTime();
        return !taken.has(inv.id) && t <= paidOn && t > since && inv.amount.gt(0);
      })
      .sort((a, b) => b.entryDate.getTime() - a.entryDate.getTime());
    const bills = billsFor(payment.amount.cents, candidates);
    if (!bills) continue;
    for (const id of bills) taken.add(id);
    out.set(payment.id, bills);
  }
  return out;
}

/** The one bill, else the one set of bills, that adds up to exactly `cents`. */
function billsFor(cents: number, candidates: LedgerEntryInput[]): string[] | null {
  const exact = candidates.filter((c) => c.amount.cents === cents);
  if (exact.length === 1) return [exact[0]!.id];
  if (exact.length > 1) return null;

  const pool = candidates.slice(0, MAX_CANDIDATES);
  let found: string[] | null = null;
  let count = 0;
  const pick: number[] = [];
  const walk = (start: number, left: number): void => {
    if (count > 1) return;
    if (left === 0 && pick.length >= 2) {
      count++;
      found = pick.map((i) => pool[i]!.id);
      return;
    }
    if (pick.length === MAX_BILLS_PER_PAYMENT) return;
    for (let i = start; i < pool.length; i++) {
      const c = pool[i]!.amount.cents;
      if (c > left) continue;
      pick.push(i);
      walk(i + 1, left - c);
      pick.pop();
      if (count > 1) return;
    }
  };
  walk(0, cents);
  return count === 1 ? found : null;
}

/** The ids of every bill a payment plainly paid. */
export function paidBills(matches: Map<string, string[]>): Set<string> {
  return new Set([...matches.values()].flat());
}
