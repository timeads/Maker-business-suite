import { z } from "zod";

/**
 * "Stop taking online bookings … before a class starts" (config "bookings" /
 * "online_cutoff", Settings → Bookings). 0, the default, changes nothing.
 *
 * The database reads this config itself (`private.booking_online_cutoff`):
 * inside the cut-off a workshop date takes no booking or waitlist place from
 * our booking pages or a website's forms, and the website's class list marks
 * it closed. The business can still add people by hand, and shop orders and
 * Eventbrite close their own sales. Pure, so the schema and the words are
 * tested alone.
 */
export const ONLINE_CUTOFF_KEY = "online_cutoff";

/** A week, the most the setting takes. */
export const MAX_CUTOFF_MINUTES = 7 * 24 * 60;

export const onlineCutoffSchema = z.object({
  version: z.literal(1),
  /** Minutes before a class starts that online booking closes. */
  minutes: z.number().int().min(0).max(MAX_CUTOFF_MINUTES).default(0),
});
export type OnlineCutoff = z.infer<typeof onlineCutoffSchema>;

export const DEFAULT_ONLINE_CUTOFF: OnlineCutoff = onlineCutoffSchema.parse({ version: 1 });

export function parseOnlineCutoff(body: unknown): OnlineCutoff {
  const parsed = onlineCutoffSchema.safeParse(body);
  return parsed.success ? parsed.data : DEFAULT_ONLINE_CUTOFF;
}

/** What a person typed in the hours and minutes boxes, as whole minutes; null if unusable. */
export function cutoffFromBoxes(hours: string, minutes: string): number | null {
  const read = (value: string) => {
    const text = value.trim();
    if (!text) return 0;
    if (!/^\d{1,5}$/.test(text)) return null;
    return Number.parseInt(text, 10);
  };
  const h = read(hours);
  const m = read(minutes);
  if (h === null || m === null) return null;
  const total = h * 60 + m;
  return total <= MAX_CUTOFF_MINUTES ? total : null;
}

/** The boxes' starting figures for a stored number of minutes. */
export function cutoffBoxes(minutes: number): { hours: number; minutes: number } {
  return { hours: Math.floor(minutes / 60), minutes: minutes % 60 };
}

/** "2 hours", "1 hour 30 minutes", "45 minutes". */
export function cutoffWords(minutes: number): string {
  const { hours, minutes: rest } = cutoffBoxes(minutes);
  const parts: string[] = [];
  if (hours) parts.push(`${hours} ${hours === 1 ? "hour" : "hours"}`);
  if (rest || !hours) parts.push(`${rest} ${rest === 1 ? "minute" : "minutes"}`);
  return parts.join(" ");
}

/** What a person sees when a form arrives after online booking closed. */
export const ONLINE_CLOSED_WORDS =
  "Online booking for this class has closed. Get in touch and we'll see what we can do.";
