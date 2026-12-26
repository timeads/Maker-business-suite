/**
 * "Schedule" in the send dialog: the person picks a date and a time on the
 * workspace's own clock (tenant.timezone, an IANA name), and the database
 * keeps the moment in UTC. Pure; no library, only the platform's Intl.
 *
 * Daylight saving:
 *   - A time that doesn't exist (the hour skipped in spring) moves forward
 *     by the gap, as clocks do: 2:30 AM on the spring-forward night in New
 *     York is sent at 3:30 AM. `shifted` says so, so the dialog can tell them.
 *   - A time that happens twice (the hour repeated in autumn) is the first
 *     of the two.
 */

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME = /^(\d{2}):(\d{2})$/;
const DAY = 86_400_000;

const formatters = new Map<string, Intl.DateTimeFormat>();

function partsFormatter(zone: string): Intl.DateTimeFormat {
  let f = formatters.get(zone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    formatters.set(zone, f);
  }
  return f;
}

/** Whether the platform knows this IANA zone. */
export function isTimeZone(zone: string): boolean {
  try {
    partsFormatter(zone);
    return true;
  } catch {
    return false;
  }
}

type Wall = { year: number; month: number; day: number; hour: number; minute: number };

function wallAt(zone: string, ms: number): Wall & { second: number } {
  const out: Record<string, number> = {};
  for (const part of partsFormatter(zone).formatToParts(new Date(ms))) {
    if (part.type !== "literal") out[part.type] = Number(part.value);
  }
  return {
    year: out.year,
    month: out.month,
    day: out.day,
    hour: out.hour === 24 ? 0 : out.hour,
    minute: out.minute,
    second: out.second,
  };
}

/** How far the zone's clock is ahead of UTC at a moment, in ms. */
function offsetAt(zone: string, ms: number): number {
  const w = wallAt(zone, ms);
  const asUtc = Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, w.second);
  return asUtc - Math.floor(ms / 1000) * 1000;
}

export type ZonedMoment = {
  /** The moment, as an ISO string in UTC. */
  iso: string;
  /** The time asked for doesn't exist that day (spring forward); it was moved later. */
  shifted: boolean;
};

/**
 * A wall-clock date ("2027-03-14") and time ("09:30") in `zone` as a UTC
 * moment, or null when the date, time or zone isn't real.
 */
export function zonedToUtc(date: string, time: string, zone: string): ZonedMoment | null {
  const d = DATE.exec(date.trim());
  const t = TIME.exec(time.trim());
  if (!d || !t || !isTimeZone(zone)) return null;
  const [year, month, day] = [Number(d[1]), Number(d[2]), Number(d[3])];
  const [hour, minute] = [Number(t[1]), Number(t[2])];
  if (hour > 23 || minute > 59) return null;
  const naive = Date.UTC(year, month - 1, day, hour, minute);
  const check = new Date(naive);
  if (check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) return null;

  // The zone's offset a day either side; no zone changes its clocks twice in two days.
  const before = offsetAt(zone, naive - DAY);
  const after = offsetAt(zone, naive + DAY);
  const fits = [naive - before, naive - after].filter((at) => offsetAt(zone, at) === naive - at);
  if (fits.length > 0) {
    return { iso: new Date(Math.min(...fits)).toISOString(), shifted: false };
  }
  // In the gap: read it on the clock from before the change, which lands
  // the same distance past the jump.
  return { iso: new Date(naive - before).toISOString(), shifted: true };
}

/** A UTC moment as the date ("2027-03-14") and time ("09:30") on the zone's clock. */
export function utcToZoned(iso: string, zone: string): { date: string; time: string } | null {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms) || !isTimeZone(zone)) return null;
  const w = wallAt(zone, ms);
  const two = (n: number) => String(n).padStart(2, "0");
  return {
    date: `${w.year}-${two(w.month)}-${two(w.day)}`,
    time: `${two(w.hour)}:${two(w.minute)}`,
  };
}

/** "Sat, Mar 14 at 9:30 AM" on the workspace's clock; the year only when it isn't this one. */
export function whenWords(iso: string, zone: string, now: Date = new Date()): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return "";
  const safeZone = isTimeZone(zone) ? zone : "UTC";
  const yearOf = (d: Date) =>
    new Intl.DateTimeFormat("en-US", { timeZone: safeZone, year: "numeric" }).format(d);
  const day = new Intl.DateTimeFormat("en-US", {
    timeZone: safeZone,
    weekday: "short",
    month: "short",
    day: "numeric",
    ...(yearOf(at) === yearOf(now) ? {} : { year: "numeric" }),
  }).format(at);
  const clock = new Intl.DateTimeFormat("en-US", {
    timeZone: safeZone,
    hour: "numeric",
    minute: "2-digit",
  }).format(at);
  return `${day} at ${clock}`;
}

/** The short name of the zone at a moment ("EST", "GMT+1"), for "9:30 AM EST". */
export function zoneLabel(zone: string, at: Date = new Date()): string {
  if (!isTimeZone(zone)) return zone;
  const part = new Intl.DateTimeFormat("en-US", { timeZone: zone, timeZoneName: "short" })
    .formatToParts(at)
    .find((p) => p.type === "timeZoneName");
  return part?.value ?? zone;
}
