import { localDate, startOfLocalDay } from "@/lib/dashboard/range";

/**
 * Sent's report (`shipping_dashboard`): which stretch of time a range means
 * in the workspace's timezone, and the words that set a figure against the
 * same length of time just before. Pure; the sums are the database's.
 */

export const REPORT_RANGES = ["7", "30", "90", "mtd", "ytd"] as const;
export type ReportRange = (typeof REPORT_RANGES)[number];
export const isReportRange = (value: unknown): value is ReportRange =>
  typeof value === "string" && (REPORT_RANGES as readonly string[]).includes(value);

export const RANGE_NAMES: Record<ReportRange, string> = {
  "7": "7 days",
  "30": "30 days",
  "90": "90 days",
  mtd: "Month to date",
  ytd: "Year to date",
};

/** What "before" means beside a figure, for each range. */
export const BEFORE_WORDS: Record<ReportRange, string> = {
  "7": "the 7 days before",
  "30": "the 30 days before",
  "90": "the 90 days before",
  mtd: "the same number of days before",
  ytd: "the same number of days before",
};

/**
 * The range as instants: from local midnight on its first day to local
 * midnight after today, so today counts. The 7, 30 and 90 days include today.
 */
export function reportRange(
  range: ReportRange,
  now: Date,
  timeZone: string,
): { from: Date; to: Date } {
  const today = localDate(now, timeZone);
  const day = (year: number, month: number, date: number) => {
    const shifted = new Date(Date.UTC(year, month - 1, date));
    return {
      year: shifted.getUTCFullYear(),
      month: shifted.getUTCMonth() + 1,
      day: shifted.getUTCDate(),
    };
  };
  const to = startOfLocalDay(day(today.year, today.month, today.day + 1), timeZone);
  const first =
    range === "mtd"
      ? day(today.year, today.month, 1)
      : range === "ytd"
        ? day(today.year, 1, 1)
        : day(today.year, today.month, today.day - Number(range) + 1);
  return { from: startOfLocalDay(first, timeZone), to };
}

/** One stretch's figures. Money figures are there only for those who see costs. */
export type ReportFigures = {
  labels: number;
  parcels: number;
  orders: number;
  hours: number | null;
  scan_known: number;
  scan_yes: number;
  priced_labels?: number;
  spend?: number;
  paid_orders?: number;
  collected?: number;
  margin?: number;
  savings?: number;
  savings_known?: number;
  compared?: number;
  over_paid?: number;
};

export type ShippingDashboard = {
  now: ReportFigures;
  before: ReportFigures;
  weeks: { week: string; labels: number; orders: number; spend?: number; collected?: number }[];
  services: {
    carrier: string;
    service: string;
    labels: number;
    priced_labels?: number;
    spend?: number;
    collected?: number;
    margin?: number;
  }[];
  destinations: {
    country: string;
    region: string | null;
    labels: number;
    priced_labels?: number;
    spend?: number;
  }[];
  recent: {
    order_name: string | null;
    chose: string | null;
    carrier: string | null;
    service: string | null;
    labels: number | null;
    shipped_at: string;
    imported: boolean;
    paid?: number | null;
    cost?: number | null;
    margin?: number | null;
  }[];
};

/** Numbers come back from the database as numbers or numeric strings. */
export const num = (value: unknown): number | null =>
  value === null || value === undefined || value === "" ? null : Number(value);

/** An average, or null when there is nothing to average. */
export const per = (total: unknown, count: unknown): number | null => {
  const t = num(total);
  const c = num(count);
  return t === null || !c ? null : t / c;
};

/**
 * "up 12% on the 30 days before", "down 3%", "the same as", or "none the 30
 * days before". With `signed`, the change is said as an amount (for margins,
 * which can cross zero) using `format`.
 */
export function changeWords(
  now: number | null,
  before: number | null,
  beforeWords: string,
  options: { format?: (value: number) => string; signed?: boolean } = {},
): string | null {
  if (now === null || before === null) return null;
  if (options.signed && options.format) {
    const diff = now - before;
    if (Math.abs(diff) < 0.005) return `the same as ${beforeWords}`;
    return `${diff > 0 ? "up" : "down"} ${options.format(Math.abs(diff))} on ${beforeWords}`;
  }
  if (before === 0) return now === 0 ? `the same as ${beforeWords}` : `none ${beforeWords}`;
  const change = Math.round(((now - before) / Math.abs(before)) * 100);
  if (change === 0) return `the same as ${beforeWords}`;
  return `${change > 0 ? "up" : "down"} ${Math.abs(change)}% on ${beforeWords}`;
}

/** "9 hours", "1.5 days": how long from order to label, rounded for reading. */
export function hoursWords(hours: number | null): string {
  if (hours === null) return "–";
  if (hours < 1) return "under an hour";
  if (hours < 48) {
    const rounded = Math.round(hours);
    return `${rounded} hour${rounded === 1 ? "" : "s"}`;
  }
  const days = Math.round((hours / 24) * 10) / 10;
  return `${days} days`;
}

/** A Monday-start week (YYYY-MM-DD) as the chart and its table name it. */
export function weekLabels(week: string): { label: string; longLabel: string } {
  const [y, m, d] = week.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  const short = new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC",
    month: "short",
    day: "numeric",
  }).format(date);
  const long = new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC",
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(date);
  return { label: short, longLabel: `Week of ${long}` };
}
