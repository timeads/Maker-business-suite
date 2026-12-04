import type { BookPaymentRow } from "../connections/types";

/**
 * Why payments in the books didn't reach a supplier's balance, supplier by
 * supplier. Pure: the same name rule `import_book_payments` uses (the books'
 * name for the supplier, else its own name, capitals and outer spaces
 * aside), plus the near misses that rule can't take: a payee that is almost
 * a supplier's name ("Mill Supply Inc." for "Mill Supply"). Only names,
 * dates and counts; it files nothing.
 */

export type SupplierForCheck = {
  name: string;
  booksName: string | null;
  /** The first invoice or statement on its account (YYYY-MM-DD), if any. */
  accountFrom: string | null;
};

export type SupplierPaymentCheck = {
  supplier: string;
  /** Payments whose payee is exactly this supplier's name. */
  matched: number;
  /** Of those, dated before the account's first invoice or statement: never filed. */
  beforeAccount: number;
  latestMatched: string | null;
  accountFrom: string | null;
  /** Payee names in the books that look like this supplier but aren't its name, with counts. */
  nearMisses: { payee: string; payments: number; latest: string }[];
};

const exact = (value: string) => value.trim().toLowerCase();

const SUFFIXES = new Set([
  "inc",
  "incorporated",
  "llc",
  "ltd",
  "limited",
  "co",
  "corp",
  "corporation",
  "company",
  "the",
]);

/** Letters and digits only, common company endings dropped. */
export function looseName(value: string): string {
  return value
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9 ]+/g, " ")
    .split(/\s+/)
    .filter((word) => word && !SUFFIXES.has(word))
    .join(" ");
}

/** Is `payee` almost `name`: the same once loosened, or one inside the other, or the same first word? */
export function nearlySame(payee: string, name: string): boolean {
  const a = looseName(payee);
  const b = looseName(name);
  if (a.length < 3 || b.length < 3) return false;
  if (a === b) return true;
  const squash = (s: string) => s.replace(/ /g, "");
  if (squash(a).includes(squash(b)) || squash(b).includes(squash(a))) return true;
  const first = (s: string) => s.split(" ")[0];
  return first(a).length >= 4 && first(a) === first(b);
}

export function checkBookPayments(
  rows: BookPaymentRow[],
  suppliers: SupplierForCheck[],
): SupplierPaymentCheck[] {
  const exactNames = new Map<string, SupplierForCheck>();
  for (const s of suppliers) {
    if (s.booksName) exactNames.set(exact(s.booksName), s);
  }
  for (const s of suppliers) {
    if (!exactNames.has(exact(s.name))) exactNames.set(exact(s.name), s);
  }
  return suppliers.map((s) => {
    const matched = rows.filter((r) => exactNames.get(exact(r.payee)) === s);
    const near = new Map<string, { payee: string; payments: number; latest: string }>();
    for (const r of rows) {
      if (exactNames.has(exact(r.payee))) continue;
      if (!nearlySame(r.payee, s.booksName ?? s.name) && !nearlySame(r.payee, s.name)) continue;
      const entry = near.get(r.payee) ?? { payee: r.payee, payments: 0, latest: r.date };
      entry.payments += 1;
      if (r.date > entry.latest) entry.latest = r.date;
      near.set(r.payee, entry);
    }
    return {
      supplier: s.name,
      matched: matched.length,
      beforeAccount: matched.filter((r) => !s.accountFrom || r.date < s.accountFrom).length,
      latestMatched: matched.reduce<string | null>(
        (latest, r) => (!latest || r.date > latest ? r.date : latest),
        null,
      ),
      accountFrom: s.accountFrom,
      nearMisses: [...near.values()].sort((a, b) => b.payments - a.payments).slice(0, 5),
    };
  });
}
