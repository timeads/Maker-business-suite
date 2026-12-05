import { z } from "zod";

/**
 * The Michaels connector's switches. Data, like every other setting: stored in
 * `configs` under module "michaels" and parsed on every read. Anything
 * missing or unreadable falls back to the defaults, which are deliberately
 * inert: nothing runs until `enabled`.
 *
 * `mode` is "watch" (read and compare, send nothing) or "live" (send the
 * stock and prices each look works out). Live only sends once `live_from` has
 * passed, and the database asks the same question before every send
 * (`michaels_send_blocked`): this file is not the only gate. Orders,
 * cancellations and returns are still only watched in either mode.
 */
export const MICHAELS_MODULE = "michaels";
export const MICHAELS_SETTINGS_KEY = "settings";

const jobsSchema = z.object({
  /** Work out the stock each listing would be given. */
  stock: z.boolean().default(true),
  /** Work out the price each listing would be given. */
  prices: z.boolean().default(true),
  /** Read recent Michaels orders and show what bringing them in would make. */
  orders: z.boolean().default(true),
});

export const michaelsSettingsSchema = z.object({
  version: z.literal(1),
  /** Master switch. Off, the worker does nothing for this workspace. */
  enabled: z.boolean().default(false),
  /** watch: record what would be sent, send nothing. live: send stock and prices. */
  mode: z.enum(["watch", "live"]).default("watch"),
  /** When live sending starts (an ISO time). Live with no time sends nothing. */
  live_from: z.string().datetime({ offset: true }).nullable().default(null),
  /** Units kept back from Michaels per item, so two shops can't sell the last one. */
  units_held_back: z.number().int().min(0).max(1000).default(1),
  jobs: jobsSchema.default({ stock: true, prices: true, orders: true }),
});
export type MichaelsSettings = z.infer<typeof michaelsSettingsSchema>;

export const DEFAULT_MICHAELS_SETTINGS: MichaelsSettings = michaelsSettingsSchema.parse({
  version: 1,
});

export function parseMichaelsSettings(body: unknown): MichaelsSettings {
  const parsed = michaelsSettingsSchema.safeParse(body);
  return parsed.success ? parsed.data : DEFAULT_MICHAELS_SETTINGS;
}

/** True when this look may send: live, and past its cut-over time. The database checks again. */
export function sendsNow(settings: MichaelsSettings, now: Date): boolean {
  if (!settings.enabled || settings.mode !== "live" || !settings.live_from) return false;
  const from = Date.parse(settings.live_from);
  return Number.isFinite(from) && from <= now.getTime();
}

/**
 * Whether a change touches what is sent to Michaels: the mode, its start, and
 * while live, the units held back and the stock and prices jobs. Only a person
 * changes those; the assistant's proposals are refused.
 */
export function michaelsSendingChanged(next: MichaelsSettings, current: MichaelsSettings): boolean {
  if (next.mode !== current.mode || next.live_from !== current.live_from) return true;
  if (current.mode !== "live") return false;
  return (
    next.units_held_back !== current.units_held_back ||
    next.jobs.stock !== current.jobs.stock ||
    next.jobs.prices !== current.jobs.prices
  );
}

/** How often the worker looks, when switched on. The database holds the same hour. */
export const MICHAELS_CHECK_EVERY_MINUTES = 60;
