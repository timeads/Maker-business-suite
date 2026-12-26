import { csvText } from "@/lib/dashboard/export";
import { parseCsv } from "@/lib/stock/import/csv";

/**
 * Your list's spreadsheets: reading a CSV of people to bring across (in the
 * browser, before anything is sent) and writing the list back out. Pure.
 */

/** How many rows one import takes; the database refuses more. */
export const MAX_IMPORT_ROWS = 5000;
/** Tags one person can carry, and how long one tag can be (as the database keeps them). */
export const MAX_TAGS = 30;
export const MAX_TAG_LENGTH = 40;

/** One row to send: what the database's import takes, plus the file line it came from. */
export type ListImportRow = { email: string; name: string; tags: string[]; notes: string };

export type ListCsvRead =
  | {
      ok: true;
      rows: ListImportRow[];
      /** rows[i] came from lines[i] of the file (the heading is line 1). */
      lines: number[];
      /** Columns we didn't use, as the file names them (in plain words). */
      ignored: string[];
      /** Addresses that appear again further down: counted once. */
      duplicates: { line: number; email: string }[];
      columns: { name: boolean; tags: boolean; notes: boolean };
    }
  | { ok: false; error: string };

/** "E-mail Address", "email_address", "Email" → "emailaddress" / "email". */
const loose = (key: string) => key.replace(/[^a-z0-9]/g, "");

const EMAIL_COLUMNS = ["email", "emailaddress", "mail", "emails"];
const NAME_COLUMNS = ["name", "fullname", "yourname"];
const FIRST_COLUMNS = ["firstname", "first", "givenname", "forename"];
const LAST_COLUMNS = ["lastname", "last", "surname", "familyname"];
const TAG_COLUMNS = ["tags", "tag"];
const NOTE_COLUMNS = ["notes", "note"];

const pick = (headers: string[], names: string[]) =>
  headers.find((header) => names.includes(loose(header)));

/**
 * Tags as the database keeps them: lower case, single spaces, up to 40
 * letters each, no repeats, at most 30. Commas and semicolons both separate
 * tags, so "Workshop; Kids" and "workshop, kids" read the same.
 */
export function parseTags(value: string | readonly string[]): string[] {
  const parts =
    typeof value === "string" ? value.split(/[,;]/) : value.flatMap((v) => v.split(/[,;]/));
  const out: string[] = [];
  for (const part of parts) {
    const tag = part.trim().replace(/\s+/g, " ").toLowerCase().slice(0, MAX_TAG_LENGTH).trim();
    if (tag && !out.includes(tag)) out.push(tag);
    if (out.length >= MAX_TAGS) break;
  }
  return out;
}

/**
 * Reads a list of people saved as CSV. It needs an email column; a name (or
 * first and last name, joined), tags and notes are used when they're there,
 * and any other column is left out and named. Headings match loosely
 * ("Email", "E-mail", "Email Address"; "First Name"). Emails are trimmed and
 * lower-cased; the same address twice counts once. A row whose email is
 * empty or isn't an address is still sent, so the preview can say why it was
 * skipped, with its line.
 */
export function readListCsv(text: string): ListCsvRead {
  const file = parseCsv(text);
  if (!file.ok) return file;
  const emailColumn = pick(file.headers, EMAIL_COLUMNS);
  if (!emailColumn) {
    return {
      ok: false,
      error:
        "We couldn't find an email column. Name the columns on the first line: email, name, tags.",
    };
  }
  const nameColumn = pick(file.headers, NAME_COLUMNS);
  const firstColumn = nameColumn ? undefined : pick(file.headers, FIRST_COLUMNS);
  const lastColumn = nameColumn ? undefined : pick(file.headers, LAST_COLUMNS);
  const tagColumn = pick(file.headers, TAG_COLUMNS);
  const noteColumn = pick(file.headers, NOTE_COLUMNS);
  const used = new Set(
    [emailColumn, nameColumn, firstColumn, lastColumn, tagColumn, noteColumn].filter(Boolean),
  );
  const ignored = file.headers.filter((h) => !used.has(h)).map((h) => h.replace(/_/g, " "));

  const rows: ListImportRow[] = [];
  const lines: number[] = [];
  const duplicates: { line: number; email: string }[] = [];
  const seen = new Set<string>();
  for (const row of file.rows) {
    const email = (row.cells[emailColumn] ?? "").trim().toLowerCase().slice(0, 320);
    if (email && seen.has(email)) {
      duplicates.push({ line: row.line, email });
      continue;
    }
    if (email) seen.add(email);
    const name = nameColumn
      ? (row.cells[nameColumn] ?? "")
      : [firstColumn, lastColumn]
          .map((column) => (column ? (row.cells[column] ?? "") : ""))
          .filter(Boolean)
          .join(" ");
    rows.push({
      email,
      name: name.replace(/\s+/g, " ").trim().slice(0, 120),
      tags: tagColumn ? parseTags(row.cells[tagColumn] ?? "") : [],
      notes: noteColumn ? (row.cells[noteColumn] ?? "").trim().slice(0, 500) : "",
    });
    lines.push(row.line);
  }
  if (rows.length === 0) {
    return { ok: false, error: "That file has no people in it." };
  }
  if (rows.length > MAX_IMPORT_ROWS) {
    return {
      ok: false,
      error: `That file has ${rows.length.toLocaleString("en-US")} people. Bring up to ${MAX_IMPORT_ROWS.toLocaleString("en-US")} across at a time: split it into smaller files.`,
    };
  }
  return {
    ok: true,
    rows,
    lines,
    ignored,
    duplicates,
    columns: {
      name: Boolean(nameColumn || firstColumn || lastColumn),
      tags: Boolean(tagColumn),
      notes: Boolean(noteColumn),
    },
  };
}

/** One person as the export writes them. */
export type ListExportRow = {
  email: string;
  name: string;
  status: string;
  source: string;
  tags: readonly string[];
  consent_at: string | null;
  consent_text: string;
  confirmed_at: string | null;
  unsubscribed_at: string | null;
};

export const EXPORT_COLUMNS = [
  "email",
  "name",
  "status",
  "source",
  "tags",
  "consent_at",
  "consent_text",
  "confirmed_at",
  "unsubscribed_at",
] as const;

/**
 * The list as a CSV file's text. Every cell goes through the one CSV writer,
 * which quotes what needs quoting and keeps a cell that a spreadsheet would
 * run as a formula (=, +, -, @ at the start) as plain text.
 */
export function listCsv(rows: readonly ListExportRow[]): string {
  return csvText([
    [...EXPORT_COLUMNS],
    ...rows.map((row) => [
      row.email,
      row.name,
      row.status,
      row.source,
      row.tags.join("; "),
      row.consent_at ?? "",
      row.consent_text,
      row.confirmed_at ?? "",
      row.unsubscribed_at ?? "",
    ]),
  ]);
}

/** What the database's import answers, dry run or real. `row` is 1-based in what was sent. */
export type ImportAnswer = {
  added: number;
  unchanged: number;
  stopped: { row: number; email: string; status: string }[];
  bad: { row: number; reason: "empty" | "not_an_email" | string }[];
  twice: number;
};

const STOPPED_WORDS: Record<string, string> = {
  unsubscribed: "unsubscribed",
  bounced: "bounced",
  complained: "marked you as spam",
};

export type ImportLine = { line: number; email: string; why: string };

/**
 * The preview's details, each row put back on its line in the file: who is
 * skipped because they stopped (and never re-added), and which rows aren't
 * an email address.
 */
export function importDetails(
  answer: ImportAnswer,
  sent: { rows: readonly ListImportRow[]; lines: readonly number[] },
): { stopped: ImportLine[]; bad: ImportLine[] } {
  const lineOf = (row: number) => sent.lines[row - 1] ?? row + 1;
  return {
    stopped: answer.stopped.map((each) => ({
      line: lineOf(each.row),
      email: each.email,
      why: `They ${STOPPED_WORDS[each.status] ?? "stopped"}, so they're never added back.`,
    })),
    bad: answer.bad.map((each) => ({
      line: lineOf(each.row),
      email: sent.rows[each.row - 1]?.email ?? "",
      why: each.reason === "empty" ? "No email address." : "Isn't an email address.",
    })),
  };
}

/** The headline counts in plain words. */
export function importCountLines(
  answer: ImportAnswer,
  duplicates: number,
  done: boolean,
): string[] {
  const n = (count: number, one: string, many: string) =>
    `${count.toLocaleString("en-US")} ${count === 1 ? one : many}`;
  const lines = [
    done
      ? `${n(answer.added, "new person", "new people")} added`
      : `${n(answer.added, "new person", "new people")} to add`,
  ];
  if (answer.unchanged) {
    lines.push(
      `${n(answer.unchanged, "person is", "people are")} already on your list (left as they are)`,
    );
  }
  if (answer.stopped.length) {
    lines.push(
      `${n(answer.stopped.length, "person", "people")} skipped because they unsubscribed, bounced or marked you as spam (never added back)`,
    );
  }
  if (answer.bad.length) {
    lines.push(`${n(answer.bad.length, "row has", "rows have")} an empty or wrong email address`);
  }
  const repeats = duplicates + answer.twice;
  if (repeats)
    lines.push(
      `${n(repeats, "address appears", "addresses appear")} twice in the file (counted once)`,
    );
  return lines;
}

/**
 * The search box's words, made safe to put in a database filter: lower case,
 * letters, numbers and the marks an email or name uses. Null when nothing is left.
 */
export function searchWords(value: string | undefined | null): string | null {
  const clean = (value ?? "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}@.+'\- ]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 100);
  return clean || null;
}
