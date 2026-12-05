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
 * (`michaels_send_blocked`): this file is not the only gate.
 *
 * Orders have their own start time (`orders_from`) and three switches, all
 * off until a person turns them on: bring new orders into the shop, confirm
 * them on Michaels, send tracking back. The database asks again before each
 * (`michaels_orders_blocked`). Cancellations and returns are only watched.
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
  /** Make each new Michaels order in the shop, as a paid order. */
  bring_in: z.boolean().default(false),
  /** Confirm an order on Michaels once it is in the shop. */
  confirm: z.boolean().default(true),
  /** Tell Michaels about each shipment the shop has for an order. */
  tracking: z.boolean().default(false),
});

export const michaelsSettingsSchema = z.object({
  version: z.literal(1),
  /** Master switch. Off, the worker does nothing for this workspace. */
  enabled: z.boolean().default(false),
  /** watch: record what would be sent, send nothing. live: send stock and prices. */
  mode: z.enum(["watch", "live"]).default("watch"),
  /** When live sending starts (an ISO time). Live with no time sends nothing. */
  live_from: z.string().datetime({ offset: true }).nullable().default(null),
  /**
   * When the suite takes over Michaels orders (an ISO time). Orders placed
   * before it are another app's to bring in; shipments made before it are
   * another app's to report. No time, and no order work is done.
   */
  orders_from: z.string().datetime({ offset: true }).nullable().default(null),
  /** Units kept back from Michaels per item, so two shops can't sell the last one. */
  units_held_back: z.number().int().min(0).max(1000).default(1),
  jobs: jobsSchema.default({
    stock: true,
    prices: true,
    orders: true,
    bring_in: false,
    confirm: true,
    tracking: false,
  }),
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

/** True when this look may do order work: switched on and past the orders start time. */
export function ordersLiveNow(settings: MichaelsSettings, now: Date): boolean {
  if (!settings.enabled || !settings.jobs.orders || !settings.orders_from) return false;
  if (!settings.jobs.bring_in && !settings.jobs.confirm && !settings.jobs.tracking) return false;
  const from = Date.parse(settings.orders_from);
  return Number.isFinite(from) && from <= now.getTime();
}

/**
 * Whether a change touches what is sent to Michaels or made in the shop: the
 * mode, its start, the orders start and the three order switches, and while
 * live, the units held back and the stock and prices jobs. Only a person
 * changes those; the assistant's proposals are refused.
 */
export function michaelsSendingChanged(next: MichaelsSettings, current: MichaelsSettings): boolean {
  if (next.mode !== current.mode || next.live_from !== current.live_from) return true;
  if (
    next.orders_from !== current.orders_from ||
    next.jobs.bring_in !== current.jobs.bring_in ||
    next.jobs.confirm !== current.jobs.confirm ||
    next.jobs.tracking !== current.jobs.tracking
  ) {
    return true;
  }
  if (current.mode !== "live") return false;
  return (
    next.units_held_back !== current.units_held_back ||
    next.jobs.stock !== current.jobs.stock ||
    next.jobs.prices !== current.jobs.prices
  );
}

/** How often the worker looks, when switched on. The database holds the same hour. */
export const MICHAELS_CHECK_EVERY_MINUTES = 60;
