/**
 * Bank deposits in the books that are payouts from another shop the business
 * runs: the ones whose memo (or a line's description) carries the word the
 * workspace chose in its revenue setting (`payout_deposits`). Pure: the
 * question to ask and how to read the answer. Read-only.
 *
 * A deposit's positive lines are what came in, its negative lines what was
 * taken off on the way (the platform's fees, typed into the deposit); the
 * total is what reached the bank. Money → Revenue counts what came in.
 */

export const DEPOSIT_PAGE = 500;
export const DEPOSIT_PAGES = 6;

export type DepositPayoutRow = {
  external_id: string;
  day: string;
  charges_cents: number;
  /** A minus, or 0. */
  fees_cents: number;
  total_cents: number;
};

export function depositsQuery(since: string, page: number): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(since)) throw new Error("since must be a plain day");
  const start = Math.max(0, Math.trunc(page)) * DEPOSIT_PAGE + 1;
  return `select * from Deposit where TxnDate >= '${since}' orderby TxnDate startposition ${start} maxresults ${DEPOSIT_PAGE}`;
}

type Deposit = {
  Id?: unknown;
  TxnDate?: unknown;
  TotalAmt?: unknown;
  PrivateNote?: unknown;
  Line?: unknown;
};
export type DepositsResponse = { QueryResponse?: Record<string, unknown> | null };

const text = (value: unknown) => (typeof value === "string" ? value : "");
const cents = (value: unknown) => {
  const n = Number(value);
  return Number.isFinite(n) ? Math.round(n * 100) : null;
};

/** The word on its own (any capitals), not inside a longer word. */
export function carriesWord(words: string, word: string): boolean {
  const wanted = word.trim().toLowerCase();
  if (!wanted) return false;
  const escaped = wanted.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|[^\\p{L}\\p{N}])${escaped}($|[^\\p{L}\\p{N}])`, "u").test(
    words.toLowerCase(),
  );
}

/** The deposits in an answer whose memo carries the word, as payouts. */
export function parseDepositPayouts(response: DepositsResponse, word: string): DepositPayoutRow[] {
  const list = response.QueryResponse?.Deposit;
  if (!Array.isArray(list)) return [];
  const rows: DepositPayoutRow[] = [];
  for (const deposit of list as Deposit[]) {
    if (!deposit || typeof deposit !== "object") continue;
    const lines = Array.isArray(deposit.Line)
      ? (deposit.Line as { Amount?: unknown; Description?: unknown }[])
      : [];
    const memo = [text(deposit.PrivateNote), ...lines.map((l) => text(l?.Description))].join(" ");
    if (!carriesWord(memo, word)) continue;
    const id = text(deposit.Id).trim();
    const day = text(deposit.TxnDate).slice(0, 10);
    const total = cents(deposit.TotalAmt);
    if (!id || !/^\d{4}-\d{2}-\d{2}$/.test(day) || total === null || total <= 0) continue;
    let incoming = 0;
    let off = 0;
    for (const line of lines) {
      const amount = cents(line?.Amount);
      if (amount === null) continue;
      if (amount >= 0) incoming += amount;
      else off += -amount;
    }
    // Lines that don't add up to the deposit: trust the total, no fees known.
    const whole = incoming - off === total;
    rows.push({
      external_id: id.slice(0, 60),
      day,
      charges_cents: whole ? incoming : total,
      // Fees are kept as a minus, as a payouts export has them.
      fees_cents: whole && off > 0 ? -off : 0,
      total_cents: total,
    });
  }
  return rows;
}

export const depositAnswerSize = (response: DepositsResponse) => {
  const list = response.QueryResponse?.Deposit;
  return Array.isArray(list) ? list.length : 0;
};
