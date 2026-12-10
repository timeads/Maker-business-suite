import { plural } from "../../stock/import/words";
import type { BookingImportKind } from "./files";

/** What came back from the database for one file. */
export type BookingImportCounts = {
  new: number;
  changed: number;
  same: number;
  /** Rows the database couldn't use, by line and with why. */
  refused: { line: number; reason: string }[];
  ids_not_kept?: number;
  shared_rooms?: number;
  oversold?: number;
  emails_marked?: number;
  texts_marked?: number;
  vendors_added?: number;
  workshops_not_found?: number;
};

const NOUN: Record<BookingImportKind, [string, string]> = {
  workshops: ["workshop", "workshops"],
  dates: ["date", "dates"],
  bookings: ["booking", "bookings"],
  fixed_costs: ["fixed cost", "fixed costs"],
  material_rates: ["material rate", "material rates"],
  other_income: ["income entry", "income entries"],
  workshop_sizes: ["workshop size", "workshop sizes"],
  date_costs: ["date's costs", "dates' costs"],
  vendors: ["vendor", "vendors"],
  supplies: ["supply", "supplies"],
};

/** What the counts mean, in the words on the page. */
export function bookingCountLines(
  kind: BookingImportKind,
  counts: BookingImportCounts,
  done: boolean,
): string[] {
  const [one, many] = NOUN[kind];
  const lines: string[] = [];
  const add = (n: number | undefined, words: (n: number) => string) => {
    if (n && n > 0) lines.push(words(n));
  };
  add(
    counts.new,
    (n) => `${plural(n, `new ${one}`, `new ${many}`)} ${done ? "brought in" : "to bring in"}`,
  );
  add(
    counts.changed,
    (n) => `${plural(n, one, many)} ${done ? "brought up to date" : "to bring up to date"}`,
  );
  add(counts.same, (n) => `${plural(n, one, many)} already here as the file says`);
  add(
    counts.shared_rooms,
    (n) =>
      `${plural(n, "shared room")} ${done ? "set up" : "to set up"} for classes at the same time`,
  );
  add(
    counts.ids_not_kept,
    (n) =>
      `${plural(n, "date was", "dates were")} already here under ${n === 1 ? "its" : "their"} own id: carts carrying the earlier id will show under Needs a date`,
  );
  add(
    counts.oversold,
    (n) =>
      `${plural(n, "booking")} over a limit, kept and marked so you can sort ${n === 1 ? "it" : "them"} out`,
  );
  add(
    counts.emails_marked,
    (n) =>
      `${plural(n, "email")} noted as already sent (or not needed), so ${n === 1 ? "it isn't" : "they aren't"} sent again`,
  );
  add(
    counts.texts_marked,
    (n) =>
      `${plural(n, "text")} noted as already sent (or not needed), so ${n === 1 ? "it isn't" : "they aren't"} sent again`,
  );
  add(counts.vendors_added, (n) => `${plural(n, "vendor")} ${done ? "added" : "to add"} by name`);
  add(
    counts.workshops_not_found,
    (n) =>
      `${plural(n, "workshop link")} to a workshop that isn't here, left off: bring your workshops in first`,
  );
  add(
    counts.refused?.length,
    (n) => `${plural(n, "row")} left out by the check against what's here`,
  );
  if (lines.length === 0) lines.push("Nothing in this file would change anything.");
  return lines;
}
