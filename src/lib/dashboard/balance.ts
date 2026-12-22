import { z } from "zod";
import { DASHBOARD_MODULE } from "./schema";

/**
 * "Time and money against revenue" (Money → Revenue): a rough, back-pocket
 * check of whether each business line takes about as much as it brings in.
 * A person types in a snapshot once (hours worked and money spent on each
 * line over one stretch they kept track of, a month or so); the page sets
 * each line's share of those against its share of revenue for the range
 * shown. Nothing is worked out from the books and nothing is stored but the
 * snapshot (`dashboard` / `balance`). Pure: no network, no database.
 */
export const BALANCE_MODULE = DASHBOARD_MODULE;
export const BALANCE_KEY = "balance";

const lineId = z.string().regex(/^[a-z0-9-]{1,40}$/);

export const balanceSettingsSchema = z.object({
  version: z.literal(1).default(1),
  /** What stretch the snapshot covers, in the person's words ("May 2026"). */
  tracked: z.string().trim().max(60).default(""),
  /** The calendar month it was, YYYY-MM, so revenue that same month can be set beside it. */
  month: z
    .string()
    .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
    .nullable()
    .default(null),
  /** How many days it covers, so hours and spending compare with a month of revenue. */
  days: z.number().int().min(1).max(366).default(30),
  /** Hours worked on each line over that stretch. */
  hours: z.record(lineId, z.number().min(0).max(10_000)).default({}),
  /** Money spent on each line over that stretch, whole cents. */
  spend_cents: z.record(lineId, z.number().int().min(0).max(1_000_000_000)).default({}),
  /** Floor space each line uses, in square feet (or any one unit). */
  space: z.record(lineId, z.number().min(0).max(10_000_000)).default({}),
  /** Space the lines share (aisles, a packing table both use), left out of the shares. */
  shared_space: z.number().min(0).max(10_000_000).default(0),
  note: z.string().trim().max(500).default(""),
});
export type BalanceSettings = z.infer<typeof balanceSettingsSchema>;

export const DEFAULT_BALANCE: BalanceSettings = balanceSettingsSchema.parse({});

export function parseBalanceSettings(body: unknown): BalanceSettings {
  const parsed = balanceSettingsSchema.safeParse(body ?? {});
  if (!parsed.success) return DEFAULT_BALANCE;
  return parsed.data.month
    ? parsed.data
    : { ...parsed.data, month: monthFromWords(parsed.data.tracked) };
}

const MONTH_NAMES = [
  "jan",
  "feb",
  "mar",
  "apr",
  "may",
  "jun",
  "jul",
  "aug",
  "sep",
  "oct",
  "nov",
  "dec",
];

/** "April 2026", "apr 2026", "2026-04" → "2026-04"; anything else null. */
export function monthFromWords(words: string): string | null {
  const text = words.trim().toLowerCase();
  const iso = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(text);
  if (iso) return `${iso[1]}-${iso[2]}`;
  const named = /^([a-z]{3})[a-z]*\.?,?\s+(\d{4})$/.exec(text);
  if (!named) return null;
  const index = MONTH_NAMES.indexOf(named[1]);
  return index < 0 ? null : `${named[2]}-${String(index + 1).padStart(2, "0")}`;
}

/** How far a line's load may sit from its revenue share and still read as "about even". */
export const EVEN_POINTS = 0.1;
export const EVEN_RATIO = 1.5;

export type Verdict = "heavy" | "light" | "even";

export const VERDICT_WORDS: Record<Verdict, string> = {
  heavy: "Takes more than it brings in",
  light: "Brings in more than it takes",
  even: "About in balance",
};

export type Trend = "growing" | "shrinking" | "steady";

export const TREND_WORDS: Record<Trend, string> = {
  growing: "Growing",
  shrinking: "Shrinking",
  steady: "Steady",
};

export type BalanceRow = {
  id: string;
  name: string;
  revenueCents: number;
  revenueShare: number;
  timeShare: number | null;
  spendShare: number | null;
  spaceShare: number | null;
  /** Revenue in an average 30-day month of the range, per hour of a 30-day month. */
  revenuePerHourCents: number | null;
  /** The same, from revenue in the month the hours were kept track of. */
  monthPerHourCents: number | null;
  /** Revenue for every dollar spent, on the same 30-day footing. */
  revenuePerDollar: number | null;
  /** Its share of revenue in the earlier and later half of the range's months. */
  trend: { earlier: number; later: number; direction: Trend } | null;
  verdict: Verdict;
  /** One plain sentence, only for a line that's out of balance. */
  sentence: string | null;
};

export type BalanceCheck = {
  rows: BalanceRow[];
  hasHours: boolean;
  hasSpend: boolean;
  hasSpace: boolean;
  hasMonth: boolean;
  hasTrend: boolean;
  totalHours: number;
  totalSpendCents: number;
  totalSpace: number;
  /** What the figures add up to, in plain sentences, most telling first. */
  insights: string[];
};

/** A line's revenue month by month over the range (one value per month, null where unknown). */
export type LineMonths = Record<string, (number | null)[]>;

const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
const pct = (share: number) => `${Math.round(share * 1000) / 10}%`;
const dollars = (cents: number) =>
  `$${Math.round(cents / 100).toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
const hoursWords = (hours: number) => {
  const rounded = Math.round(hours);
  return `${rounded} hour${rounded === 1 ? "" : "s"}`;
};
const timesWords = (times: number) =>
  times >= 10 ? `${Math.round(times)} times` : `${Math.round(times * 10) / 10} times`;

/** Out of balance when the load is both 10 points and half again away from revenue. */
export function verdictFor(revenueShare: number, load: number | null): Verdict {
  if (load === null) return "even";
  if (load - revenueShare >= EVEN_POINTS && load >= revenueShare * EVEN_RATIO) return "heavy";
  if (revenueShare - load >= EVEN_POINTS && revenueShare >= load * EVEN_RATIO) return "light";
  return "even";
}

/**
 * Each line's share of revenue in the earlier half of the months against the
 * later half (an odd middle month is left out). Needs four months with
 * revenue; a change under 2 points or a quarter of the earlier share is
 * steady.
 */
export function lineTrends(
  months: LineMonths,
): Map<string, { earlier: number; later: number; direction: Trend }> {
  const ids = Object.keys(months);
  const length = Math.min(...ids.map((id) => months[id].length));
  const out = new Map<string, { earlier: number; later: number; direction: Trend }>();
  if (ids.length === 0 || !Number.isFinite(length) || length < 4) return out;
  const half = Math.floor(length / 2);
  const total = (id: string, from: number, to: number) =>
    sum(months[id].slice(from, to).map((v) => Math.max(0, v ?? 0)));
  const early = new Map(ids.map((id) => [id, total(id, 0, half)]));
  const late = new Map(ids.map((id) => [id, total(id, length - half, length)]));
  const earlyAll = sum([...early.values()]);
  const lateAll = sum([...late.values()]);
  if (earlyAll <= 0 || lateAll <= 0) return out;
  for (const id of ids) {
    const earlier = early.get(id)! / earlyAll;
    const later = late.get(id)! / lateAll;
    const change = later - earlier;
    const direction: Trend =
      Math.abs(change) < 0.02 || Math.abs(change) < earlier * 0.25
        ? "steady"
        : change > 0
          ? "growing"
          : "shrinking";
    out.set(id, { earlier, later, direction });
  }
  return out;
}

/**
 * Each line's revenue share for the range against its share of the
 * snapshot's hours, spending and floor space. `rangeDays` is how long the
 * range is, so per-hour and per-dollar figures put revenue and the snapshot
 * on the same 30-day footing. `monthRevenue` is each line's revenue in the
 * snapshot's own month, when known; `months` its revenue month by month
 * over the range, for the trend.
 */
export function balanceCheck(
  lines: { id: string; name: string; revenueCents: number }[],
  settings: BalanceSettings,
  rangeDays: number,
  extra: { monthRevenueCents?: Record<string, number> | null; months?: LineMonths | null } = {},
): BalanceCheck {
  const ids = new Set(lines.map((l) => l.id));
  const hoursOf = (id: string) => settings.hours[id] ?? 0;
  const spendOf = (id: string) => settings.spend_cents[id] ?? 0;
  const spaceOf = (id: string) => settings.space[id] ?? 0;
  const totalHours = sum([...ids].map(hoursOf));
  const totalSpendCents = sum([...ids].map(spendOf));
  const totalSpace = sum([...ids].map(spaceOf));
  const totalRevenue = sum(lines.map((l) => Math.max(0, l.revenueCents)));
  const hasHours = totalHours > 0;
  const hasSpend = totalSpendCents > 0;
  const hasSpace = totalSpace > 0;
  const monthRevenue = extra.monthRevenueCents ?? null;
  const hasMonth =
    hasHours &&
    monthRevenue !== null &&
    sum(Object.values(monthRevenue).map((v) => Math.max(0, v))) > 0;
  const trends = extra.months ? lineTrends(extra.months) : new Map();
  const perRangeMonth = (cents: number) => (rangeDays > 0 ? (cents * 30) / rangeDays : 0);
  const perMonth = (value: number) => (value * 30) / settings.days;

  const rows = lines.map((line): BalanceRow => {
    const revenueShare = totalRevenue > 0 ? Math.max(0, line.revenueCents) / totalRevenue : 0;
    const timeShare = hasHours ? hoursOf(line.id) / totalHours : null;
    const spendShare = hasSpend ? spendOf(line.id) / totalSpendCents : null;
    const spaceShare = hasSpace ? spaceOf(line.id) / totalSpace : null;
    const loads = [timeShare, spendShare, spaceShare].filter((v): v is number => v !== null);
    const load = loads.length > 0 ? Math.max(...loads) : null;
    const verdict = totalRevenue > 0 ? verdictFor(revenueShare, load) : "even";
    const monthHours = perMonth(hoursOf(line.id));
    const monthSpend = perMonth(spendOf(line.id));
    const avgRevenue = perRangeMonth(Math.max(0, line.revenueCents));

    let sentence: string | null = null;
    if (verdict !== "even") {
      const takes = [
        timeShare !== null ? `${pct(timeShare)} of your time` : null,
        spendShare !== null ? `${pct(spendShare)} of your spending` : null,
        spaceShare !== null ? `${pct(spaceShare)} of the floor space` : null,
      ].filter(Boolean) as string[];
      const list =
        takes.length > 1 ? `${takes.slice(0, -1).join(", ")} and ${takes.at(-1)}` : takes[0];
      sentence =
        verdict === "heavy"
          ? `${line.name} takes ${list} but brings in ${pct(revenueShare)} of revenue.`
          : `${line.name} brings in ${pct(revenueShare)} of revenue on ${list}.`;
    }

    return {
      id: line.id,
      name: line.name,
      revenueCents: line.revenueCents,
      revenueShare,
      timeShare,
      spendShare,
      spaceShare,
      revenuePerHourCents: monthHours > 0 ? Math.round(avgRevenue / monthHours) : null,
      monthPerHourCents:
        hasMonth && hoursOf(line.id) > 0
          ? Math.round(Math.max(0, monthRevenue![line.id] ?? 0) / hoursOf(line.id))
          : null,
      revenuePerDollar: monthSpend > 0 ? avgRevenue / monthSpend : null,
      trend: trends.get(line.id) ?? null,
      verdict,
      sentence,
    };
  });

  const check = {
    rows,
    hasHours,
    hasSpend,
    hasSpace,
    hasMonth,
    hasTrend: rows.some((r) => r.trend !== null),
    totalHours,
    totalSpendCents,
    totalSpace,
  };
  return { ...check, insights: balanceInsights(check, settings) };
}

/**
 * What the figures say, in plain words, by rule (no model): how far apart an
 * hour on each line is, what matching time to revenue would free up, whether
 * the month tracked was a usual one, and which way each line is heading.
 */
export function balanceInsights(
  check: Omit<BalanceCheck, "insights">,
  settings: BalanceSettings,
): string[] {
  const out: string[] = [];
  const timed = check.rows.filter((r) => r.revenuePerHourCents !== null && r.revenueCents > 0);
  const best = [...timed].sort((a, b) => b.revenuePerHourCents! - a.revenuePerHourCents!)[0];
  const worst = [...timed].sort((a, b) => a.revenuePerHourCents! - b.revenuePerHourCents!)[0];

  if (best && worst && best.id !== worst.id && worst.revenuePerHourCents! > 0) {
    const times = best.revenuePerHourCents! / worst.revenuePerHourCents!;
    if (times >= 1.5) {
      out.push(
        `An hour on ${best.name} brings in about ${dollars(best.revenuePerHourCents!)} of revenue; an hour on ${worst.name} about ${dollars(worst.revenuePerHourCents!)}, roughly ${timesWords(times)} less.`,
      );
    }
  }

  // Time out of step with revenue: what matching them would free up, and what
  // that time is worth at the best line's rate.
  if (check.hasHours) {
    const monthHours = (share: number) => (share * check.totalHours * 30) / settings.days;
    for (const row of check.rows) {
      if (row.timeShare === null || verdictFor(row.revenueShare, row.timeShare) !== "heavy") {
        continue;
      }
      const now = monthHours(row.timeShare);
      const matched = monthHours(row.revenueShare);
      const freed = now - matched;
      if (freed < 1) continue;
      out.push(
        `If ${row.name} took the same share of your time as it brings in, that would be about ${hoursWords(matched)} a month instead of ${hoursWords(now)}, freeing about ${hoursWords(freed)}.`,
      );
    }
  }

  // Several lines heavy on time together.
  if (check.hasHours) {
    const heavy = check.rows.filter(
      (r) => r.timeShare !== null && verdictFor(r.revenueShare, r.timeShare) === "heavy",
    );
    if (heavy.length >= 2) {
      const names = `${heavy
        .slice(0, -1)
        .map((r) => r.name)
        .join(", ")} and ${heavy.at(-1)!.name}`;
      out.push(
        `Together, ${names} take ${pct(sum(heavy.map((r) => r.timeShare!)))} of your time for ${pct(sum(heavy.map((r) => r.revenueShare)))} of revenue.`,
      );
    }
  }

  // Was the month tracked a usual one?
  if (check.hasMonth) {
    for (const row of check.rows) {
      if (row.monthPerHourCents === null || row.revenuePerHourCents === null) continue;
      if (row.revenuePerHourCents <= 0) continue;
      const ratio = row.monthPerHourCents / row.revenuePerHourCents;
      if (ratio >= 1.5 || ratio <= 0.67) {
        out.push(
          `${row.name} brought in ${ratio >= 1.5 ? "more" : "less"} than usual in ${settings.tracked || "the month you tracked"}: about ${dollars(row.monthPerHourCents)} an hour that month against ${dollars(row.revenuePerHourCents)} over the range, so its hours that month may not be typical.`,
        );
      }
    }
  }

  // Space out of step with revenue.
  if (check.hasSpace) {
    for (const row of check.rows) {
      if (row.spaceShare === null || verdictFor(row.revenueShare, row.spaceShare) !== "heavy") {
        continue;
      }
      out.push(
        `${row.name} uses ${pct(row.spaceShare)} of the floor space for ${pct(row.revenueShare)} of revenue, so about ${pct(row.spaceShare)} of what the space costs (rent, power, heat) goes to it.`,
      );
    }
  }

  // Which way each line is heading.
  for (const row of check.rows) {
    if (!row.trend || row.trend.direction === "steady") continue;
    out.push(
      `${row.name} is ${row.trend.direction}: ${pct(row.trend.earlier)} of revenue in the first half of this range, ${pct(row.trend.later)} in the second.`,
    );
  }

  return out;
}
