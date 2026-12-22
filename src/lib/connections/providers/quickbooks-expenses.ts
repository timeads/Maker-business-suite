import { toCents } from "../../dashboard/lines";
import type { BookExpenseRow } from "../types";

/**
 * Money going out, as QuickBooks records it, for Money's expense inbox and
 * profit by line. Pure: the questions to ask and how to read the answers.
 * Read-only: nothing is ever written to the books.
 *
 * Read the way the earlier finance dashboard reads them:
 * - purchases (cash, cheque and card): the whole purchase, filed under the
 *   account of its first line; a card refund (`Credit`) is money back, so it
 *   is kept as a negative amount;
 * - bills: the whole bill on its own date;
 * - journal entries: one row per account the entry touches, so each amount
 *   sits under its own account. Debits count; a credit counts (as money
 *   back) only on an account the chart of accounts calls an expense (cost of
 *   goods and other expenses included), so an entry that lowers a cost, such
 *   as a month-end stock adjustment, takes it back off. Credits to the bank,
 *   cards, loans and the like are the other side of a cost, never spending.
 *   The first account debited keeps the entry's own id (so choices made on
 *   it stay), the others add the account's id. Without the chart (it
 *   couldn't be read), credits are left out as before;
 * - transfers and card payments: money moving between the business's own
 *   accounts (paying down a card or a loan, say). They are NOT expenses: kept
 *   marked as moves, never in the inbox and never counted, for the later debt
 *   work.
 *
 * Each expense keeps the books' id for its account (the first line's), so a
 * choice made for an account follows it through a rename, and the books' own
 * tracking where there is one: a class on each line (or one for the whole
 * record) and the record's location. Both come in the answers already asked
 * for (`select *`), so reading them costs no extra question.
 */

export const EXPENSE_ENTITIES = [
  "Purchase",
  "Bill",
  "JournalEntry",
  "Transfer",
  "CreditCardPayment",
] as const;
export type ExpenseEntity = (typeof EXPENSE_ENTITIES)[number];

/** How many records one question asks for, and the most questions per kind in one sync. */
export const EXPENSE_PAGE = 500;
export const EXPENSE_PAGES = 40;

/** Kept short: a memo or line description is a note, not a document. */
const MAX_TEXT = 300;
const MAX_LINES = 50;

/**
 * How far back the books are read: from the first of January last year,
 * as the earlier dashboard reads from the start of the year before this one.
 */
export function expensesSince(today: Date): string {
  return `${today.getUTCFullYear() - 1}-01-01`;
}

/** QuickBooks' query language: records of one kind dated on or after a day, a page at a time. */
export function expensesQuery(entity: ExpenseEntity, since: string, page: number): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(since)) throw new Error("since must be a plain day");
  if (!(EXPENSE_ENTITIES as readonly string[]).includes(entity)) throw new Error("unknown kind");
  const start = Math.max(0, Math.trunc(page)) * EXPENSE_PAGE + 1;
  return `select * from ${entity} where TxnDate >= '${since}' orderby TxnDate startposition ${start} maxresults ${EXPENSE_PAGE}`;
}

/** The most accounts one question about the chart asks for. */
export const CHART_PAGE = 1000;

/** The chart's expense accounts, in use or not: whose credits are money back. */
export const EXPENSE_CHART_QUERY = `select * from Account where Classification = 'Expense' and Active IN (true, false) startposition 1 maxresults ${CHART_PAGE}`;

/**
 * The ids of the chart's expense accounts, or null when the answer can't be
 * trusted to be whole (nothing listed, or a full page).
 */
export function parseExpenseAccountIds(answer: unknown): Set<string> | null {
  const listed = (answer as { QueryResponse?: { Account?: unknown } } | null)?.QueryResponse
    ?.Account;
  if (!Array.isArray(listed) || listed.length >= CHART_PAGE) return null;
  const ids = new Set<string>();
  for (const account of listed as { Id?: unknown }[]) {
    const id = typeof account?.Id === "string" ? account.Id.trim() : "";
    if (/^[A-Za-z0-9_-]{1,60}$/.test(id)) ids.add(id);
  }
  return ids;
}

type Ref = { value?: unknown; name?: unknown; type?: unknown } | null | undefined;
type QboLine = {
  Amount?: unknown;
  Description?: unknown;
  DetailType?: unknown;
  AccountBasedExpenseLineDetail?: { AccountRef?: Ref; ClassRef?: Ref } | null;
  ItemBasedExpenseLineDetail?: { ItemAccountRef?: Ref; ClassRef?: Ref } | null;
  JournalEntryLineDetail?: {
    PostingType?: unknown;
    AccountRef?: Ref;
    ClassRef?: Ref;
    DepartmentRef?: Ref;
    Entity?: { EntityRef?: Ref } | null;
  } | null;
};
type QboRecord = {
  Id?: unknown;
  TxnDate?: unknown;
  TotalAmt?: unknown;
  Amount?: unknown;
  PrivateNote?: unknown;
  Memo?: unknown;
  PaymentType?: unknown;
  Credit?: unknown;
  EntityRef?: Ref;
  VendorRef?: Ref;
  FromAccountRef?: Ref;
  ToAccountRef?: Ref;
  BankAccountRef?: Ref;
  CreditCardAccountRef?: Ref;
  /** One class for the whole record, where the books track classes that way. */
  ClassRef?: Ref;
  /** QuickBooks calls a location a department. */
  DepartmentRef?: Ref;
  Line?: unknown;
};
export type ExpensesResponse = { QueryResponse?: Record<string, unknown> | null };

const text = (value: unknown, max = 200) =>
  typeof value === "string" ? value.trim().replace(/\s+/g, " ").slice(0, max) : "";
const name = (ref: Ref) => text(ref?.name) || null;
/** The books' own id in a reference, when it looks like one. */
const refId = (ref: Ref) => {
  const value = typeof ref?.value === "string" ? ref.value.trim() : "";
  return /^[A-Za-z0-9_-]{1,60}$/.test(value) ? value : null;
};
const amountCents = (value: unknown) =>
  typeof value === "number" || typeof value === "string" ? toCents(value) : 0;

function expenseLines(record: QboRecord) {
  const lines = Array.isArray(record.Line) ? (record.Line as QboLine[]) : [];
  return lines
    .filter(
      (line) =>
        line &&
        (line.DetailType === "AccountBasedExpenseLineDetail" ||
          line.DetailType === "ItemBasedExpenseLineDetail"),
    )
    .map((line) => {
      const accountRef =
        line.AccountBasedExpenseLineDetail?.AccountRef ??
        line.ItemBasedExpenseLineDetail?.ItemAccountRef;
      return {
        account: name(accountRef),
        account_ref: refId(accountRef),
        amount_cents: amountCents(line.Amount),
        description: text(line.Description, MAX_TEXT),
        class:
          name(line.AccountBasedExpenseLineDetail?.ClassRef) ??
          name(line.ItemBasedExpenseLineDetail?.ClassRef) ??
          name(record.ClassRef),
      };
    });
}

function journalLines(record: QboRecord, spending: ReadonlySet<string> | null) {
  const lines = Array.isArray(record.Line) ? (record.Line as QboLine[]) : [];
  return lines
    .filter((line) => line && line.DetailType === "JournalEntryLineDetail")
    .map((line) => {
      const detail = line.JournalEntryLineDetail;
      const ref = refId(detail?.AccountRef);
      const debit = detail?.PostingType === "Debit";
      const credit = detail?.PostingType === "Credit";
      // A credit is money back only on an expense account.
      const counted = debit || (credit && spending !== null && ref !== null && spending.has(ref));
      const cents = amountCents(line.Amount);
      return {
        debit,
        counted,
        account: name(detail?.AccountRef),
        account_ref: ref,
        payee: name(detail?.Entity?.EntityRef),
        amount_cents: debit ? cents : -cents,
        description: text(line.Description, MAX_TEXT),
        class: name(detail?.ClassRef),
        location: name(detail?.DepartmentRef),
      };
    })
    .filter((line) => line.counted);
}

/**
 * A journal entry as one row per account it touches (see the top of this
 * file). Accounts are told apart by the books' id, else the name; an account
 * whose debits and counted credits cancel out has no row.
 */
export function parseJournalEntry(
  record: QboRecord,
  spending: ReadonlySet<string> | null = null,
): BookExpenseRow[] {
  if (!record || typeof record !== "object") return [];
  const id = text(record.Id, 40);
  const date = text(record.TxnDate).slice(0, 10);
  if (!id || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return [];
  const memo = text(record.PrivateNote, MAX_TEXT) || text(record.Memo, MAX_TEXT);
  const lines = journalLines(record, spending);
  const keyOf = (line: { account_ref: string | null; account: string | null }) =>
    line.account_ref ? `r:${line.account_ref}` : `n:${line.account ?? ""}`;
  const groups = new Map<string, typeof lines>();
  for (const line of lines) {
    const key = keyOf(line);
    groups.set(key, [...(groups.get(key) ?? []), line]);
  }
  // The entry's own id goes to the first account debited (as it did when an
  // entry was one row under that account), else the first account.
  const firstDebit =
    lines.find((line) => line.debit && line.account) ??
    lines.find((line) => line.debit) ??
    lines[0];
  const mainKey = firstDebit ? keyOf(firstDebit) : null;
  const rows: BookExpenseRow[] = [];
  let index = 0;
  for (const [key, group] of groups) {
    index += 1;
    const total = group.reduce((sum, line) => sum + line.amount_cents, 0);
    if (total === 0) continue;
    const ref = group[0].account_ref;
    const suffix = ref && id.length + 1 + ref.length <= 60 ? ref : `n${index}`;
    rows.push({
      entity: "JournalEntry",
      external_id: key === mainKey ? id : `${id}:${suffix}`,
      kind: "journal",
      date,
      memo,
      payment_type: null,
      amount_cents: total,
      account: group[0].account,
      account_ref: ref,
      payee: group.find((line) => line.payee)?.payee ?? null,
      from_account: null,
      location: group.find((line) => line.location)?.location ?? null,
      lines: group.slice(0, MAX_LINES).map(keptLine),
    });
  }
  return rows;
}

/** What a row keeps of a line: its account, amount, description and class. */
const keptLine = (line: {
  account: string | null;
  amount_cents: number;
  description: string;
  class: string | null;
}) => ({
  account: line.account,
  amount_cents: line.amount_cents,
  description: line.description,
  class: line.class,
});

const KINDS: Record<ExpenseEntity, BookExpenseRow["kind"]> = {
  Purchase: "purchase",
  Bill: "bill",
  JournalEntry: "journal",
  Transfer: "transfer",
  CreditCardPayment: "card_payment",
};

/** One record as a row for Money, or null when it isn't one (or isn't clear). */
export function parseExpense(entity: ExpenseEntity, record: QboRecord): BookExpenseRow | null {
  if (!record || typeof record !== "object") return null;
  const id = text(record.Id, 40);
  const date = text(record.TxnDate).slice(0, 10);
  if (!id || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const memo = text(record.PrivateNote, MAX_TEXT) || text(record.Memo, MAX_TEXT);
  const base = { entity, external_id: id, kind: KINDS[entity], date, memo };

  switch (entity) {
    case "Purchase":
    case "Bill": {
      const lines = expenseLines(record).slice(0, MAX_LINES);
      const total = amountCents(record.TotalAmt);
      // A card refund is money coming back.
      const refund = entity === "Purchase" && record.Credit === true;
      const first = lines.find((line) => line.account);
      return {
        ...base,
        payment_type: entity === "Purchase" ? text(record.PaymentType, 40) || null : null,
        amount_cents: refund ? -Math.abs(total) : total,
        account: first?.account ?? null,
        account_ref: first?.account_ref ?? null,
        payee: name(entity === "Bill" ? record.VendorRef : record.EntityRef),
        from_account: null,
        location: name(record.DepartmentRef),
        lines: lines.map(keptLine),
      };
    }
    case "JournalEntry":
      // One row per account: read with `parseJournalEntry`. Here, the first.
      return parseJournalEntry(record)[0] ?? null;
    case "Transfer":
    case "CreditCardPayment": {
      const toRef = entity === "Transfer" ? record.ToAccountRef : record.CreditCardAccountRef;
      const to = name(toRef);
      if (!to) return null;
      return {
        ...base,
        payment_type: null,
        amount_cents: amountCents(record.Amount),
        account: to,
        // The books' id for the account paid into: a renamed account keeps its payments.
        account_ref: refId(toRef),
        payee: null,
        from_account: name(entity === "Transfer" ? record.FromAccountRef : record.BankAccountRef),
        lines: [],
      };
    }
  }
}

/** The records of one kind in an answer, as rows. Anything unclear is left out. */
export function parseExpenses(
  entity: ExpenseEntity,
  response: ExpensesResponse,
  spending: ReadonlySet<string> | null = null,
): BookExpenseRow[] {
  const list = response.QueryResponse?.[entity];
  if (!Array.isArray(list)) return [];
  if (entity === "JournalEntry") {
    return (list as QboRecord[]).flatMap((record) => parseJournalEntry(record, spending));
  }
  return (list as QboRecord[])
    .map((record) => parseExpense(entity, record))
    .filter((row): row is BookExpenseRow => row !== null);
}

/** How many records an answer held, to know whether to ask for another page. */
export const expenseAnswerSize = (entity: ExpenseEntity, response: ExpensesResponse) => {
  const list = response.QueryResponse?.[entity];
  return Array.isArray(list) ? list.length : 0;
};
