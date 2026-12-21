/**
 * The month review screen (Social → Your month): the month's posts laid on a
 * calendar, and the drafts gone through one at a time. Pure: the page reads
 * the posts, these decide where each sits and which comes next.
 */

/** Where a post stands, as the month screen shows it. */
export type ReviewState = "to_review" | "sent_back" | "scheduled" | "out" | "failed";

export type ReviewRow = {
  id: string;
  status: string;
  review: string | null;
  planned_for: string | null;
  scheduled_for: string | null;
};

export function reviewState(row: Pick<ReviewRow, "status" | "review">): ReviewState {
  if (row.status === "draft") return row.review === "sent_back" ? "sent_back" : "to_review";
  if (row.status === "scheduled" || row.status === "publishing") return "scheduled";
  if (row.status === "failed") return "failed";
  return "out";
}

/** When a post is meant to go: its scheduled time, else the time it's pencilled in for. */
export const whenOf = (row: Pick<ReviewRow, "planned_for" | "scheduled_for">) =>
  row.scheduled_for ?? row.planned_for;

function parts(iso: string, timeZone: string) {
  const got = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date(iso));
  const part = (type: string) => got.find((p) => p.type === type)?.value ?? "";
  return { year: part("year"), month: part("month"), day: part("day") };
}

/** "2027-01" for a moment, on the workspace's clocks. */
export function monthKeyOf(iso: string, timeZone: string): string {
  const { year, month } = parts(iso, timeZone);
  return `${year}-${month}`;
}

/** "2027-01-14" for a moment, on the workspace's clocks. */
export function dayKeyOf(iso: string, timeZone: string): string {
  const { year, month, day } = parts(iso, timeZone);
  return `${year}-${month}-${day}`;
}

export const MONTH_KEY = /^\d{4}-(0[1-9]|1[0-2])$/;

/** The month `by` months after (or before) this one. */
export function shiftMonth(key: string, by: number): string {
  const [year, month] = key.split("-").map(Number);
  const index = year * 12 + (month - 1) + by;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}`;
}

/** "January 2027". */
export function monthLabel(key: string): string {
  const [year, month] = key.split("-").map(Number);
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC",
    month: "long",
    year: "numeric",
  }).format(new Date(Date.UTC(year, month - 1, 1)));
}

/** The month as weeks, Sunday first; days outside the month are null. */
export function monthWeeks(key: string): (string | null)[][] {
  const [year, month] = key.split("-").map(Number);
  const first = new Date(Date.UTC(year, month - 1, 1));
  const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const cells: (string | null)[] = Array.from({ length: first.getUTCDay() }, () => null);
  for (let day = 1; day <= days; day += 1) {
    cells.push(`${key}-${String(day).padStart(2, "0")}`);
  }
  while (cells.length % 7 !== 0) cells.push(null);
  const weeks: (string | null)[][] = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
  return weeks;
}

/**
 * The month to open on: the first month from this one with a draft waiting,
 * so the review day (late in the month, for the month ahead) lands on the
 * drafts it made. With none waiting, this month.
 */
export function startingMonth(thisMonth: string, waitingMonths: string[]): string {
  const ahead = waitingMonths.filter((key) => key >= thisMonth).sort();
  return ahead[0] ?? thisMonth;
}

/** The drafts to go through, in the order they'd go out; ones with no time last. */
export function reviewOrder<T extends ReviewRow>(rows: T[]): T[] {
  return rows
    .filter((row) => reviewState(row) === "to_review")
    .sort((a, b) => {
      const at = whenOf(a);
      const bt = whenOf(b);
      if (at && bt) return at.localeCompare(bt) || a.id.localeCompare(b.id);
      if (at) return -1;
      if (bt) return 1;
      return a.id.localeCompare(b.id);
    });
}

/**
 * The next draft to look at after this one: the first after it not yet dealt
 * with, going round to the start; null once every one is dealt with.
 */
export function nextToReview(
  order: string[],
  current: string | null,
  dealtWith: ReadonlySet<string>,
): string | null {
  if (order.length === 0) return null;
  const from = current ? order.indexOf(current) : -1;
  for (let step = 1; step <= order.length; step += 1) {
    const id = order[(from + step + order.length) % order.length];
    if (!dealtWith.has(id)) return id;
  }
  return null;
}

/** The draft before this one in the order, whatever its state; null at the start. */
export function previousInOrder(order: string[], current: string | null): string | null {
  if (!current) return null;
  const at = order.indexOf(current);
  return at > 0 ? order[at - 1] : null;
}
