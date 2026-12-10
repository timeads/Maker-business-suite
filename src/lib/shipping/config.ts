import { z } from "zod";
import { DEFAULT_CUSTOMS, customsSettingsSchema } from "./customs";

/**
 * How a workspace packs and posts. Data, like every other setting: stored in
 * `configs` under module "shipping" and parsed on every read.
 */
export const SHIPPING_MODULE = "shipping";
export const SHIPPING_SETTINGS_KEY = "settings";

const line = z.string().trim().max(120);

export const shippingSettingsSchema = z.object({
  version: z.literal(1),
  /** Printed at the top of every packing slip. */
  ship_from: z
    .object({
      name: line.default(""),
      address1: line.default(""),
      address2: line.default(""),
      /** Older: town, state and postcode typed as one line. Used when the three below are empty. */
      city_line: line.default(""),
      /** What a carrier needs to print a label: each part on its own. */
      city: line.default(""),
      region: z.string().trim().max(60).default(""),
      postal_code: z.string().trim().max(20).default(""),
      phone: z.string().trim().max(30).default(""),
      country: line.default(""),
    })
    .default({
      name: "",
      address1: "",
      address2: "",
      city_line: "",
      city: "",
      region: "",
      postal_code: "",
      phone: "",
      country: "",
    }),
  /** Where parcels leave from, as a two-letter country code. Anything going elsewhere is international. */
  ship_from_country: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{2}$/)
    .default("US"),
  /**
   * Older: the note and item-code switch from before slips had their own
   * layout (`slip_layout`). Read only until a workspace saves a layout.
   */
  slip_note: z.string().trim().max(600).default(""),
  slip_show_sku: z.boolean().default(true),
  /** The carrier picked for you when you record a parcel. */
  default_carrier: z.string().trim().max(60).default("USPS"),
  /** When a parcel is recorded, mark the order as sent in the shop too. */
  mark_sent_in_shop: z.boolean().default(false),
  /** ...and have the shop email the customer their tracking number. */
  notify_customer: z.boolean().default(true),
  /**
   * In-store pickups: tell the shop when one is ready (the shop then emails
   * the customer to come and collect) and when it has been picked up. On
   * unless switched off; it only happens when the shop allows it. The
   * database reads this same key when a pickup step is marked.
   */
  tell_shop_pickups: z.boolean().default(true),
  /**
   * Labels for orders worth at least this much ask for a signature on
   * delivery. Null: never ask unless the person choosing the label does.
   */
  signature_over: z.number().min(0).max(1_000_000).nullable().default(null),
  /**
   * "Remember how I pack": after a label is bought for a whole order, the
   * boxes it went in are remembered for those items. `exact`: an order with
   * the very same items starts in the same boxes, split and weights.
   * `similar`: the same products in other quantities start in the same box.
   */
  remember_packing: z
    .object({ exact: z.boolean().default(true), similar: z.boolean().default(true) })
    .default({ exact: true, similar: true }),
  /** What customs forms start with, for parcels going abroad (`customs.ts`). */
  customs: customsSettingsSchema.default(DEFAULT_CUSTOMS),
});
export type ShippingSettings = z.infer<typeof shippingSettingsSchema>;

export const DEFAULT_SHIPPING_SETTINGS: ShippingSettings = shippingSettingsSchema.parse({
  version: 1,
});

/** "Hudson, NY 12534" from the separate parts, or the older single line when they're empty. */
export function shipFromCityLine(from: ShippingSettings["ship_from"]): string {
  const parts = [from.city, [from.region, from.postal_code].filter(Boolean).join(" ")]
    .filter(Boolean)
    .join(", ");
  return parts || from.city_line;
}

/**
 * Town, state and postcode for the settings form. A workspace that only has
 * the older single line gets it split when it reads plainly ("Hudson, NY
 * 12534"); otherwise the boxes start empty and the line is kept as it was.
 */
export function shipFromParts(from: ShippingSettings["ship_from"]): {
  city: string;
  region: string;
  postal_code: string;
} {
  if (from.city || from.region || from.postal_code) {
    return { city: from.city, region: from.region, postal_code: from.postal_code };
  }
  const match = /^([^,]{1,80}),\s*([A-Za-z]{2})\s+(\d{5}(?:-\d{4})?)$/.exec(from.city_line.trim());
  return match
    ? { city: match[1].trim(), region: match[2].toUpperCase(), postal_code: match[3] }
    : { city: "", region: "", postal_code: "" };
}

export function parseShippingSettings(body: unknown): ShippingSettings {
  const parsed = shippingSettingsSchema.safeParse(body);
  return parsed.success ? parsed.data : DEFAULT_SHIPPING_SETTINGS;
}

/**
 * What a packing slip shows and in what order. Its own config, so the layout
 * can change without touching how parcels are recorded.
 */
export const SLIP_LAYOUT_KEY = "slip_layout";

export const SLIP_SECTIONS = ["shipto", "method", "items", "note", "message", "barcode"] as const;
export type SlipSection = (typeof SLIP_SECTIONS)[number];

export const SLIP_SECTION_NAMES: Record<SlipSection, string> = {
  shipto: "Ship-to address",
  method: "Shipping method & box",
  items: "Items",
  note: "Order note",
  message: "Thank-you message",
  barcode: "Order barcode (for Scan & pack)",
};

export const SLIP_TEXT_SIZES = ["small", "normal", "large"] as const;
export const SLIP_LOGO_SIZES = ["small", "medium", "large"] as const;
export const SLIP_ALIGNS = ["left", "center"] as const;
/** When the business's name is written out at the top: only when no logo prints, always, or never. */
export const SLIP_NAME_RULES = ["without_logo", "always", "never"] as const;

const ALL_SECTIONS = SLIP_SECTIONS.map((id) => ({ id, on: true }));

export const slipLayoutSchema = z.object({
  version: z.literal(1),
  /**
   * The workspace's logo at the top: the picture tagged `logo` in its Assets.
   * A workspace without one simply gets its name.
   */
  show_logo: z.boolean().default(true),
  logo_size: z.enum(SLIP_LOGO_SIZES).default("medium"),
  /** The header: logo and name centred over the order number, or on the left with the number on the right. */
  align: z.enum(SLIP_ALIGNS).default("center"),
  /** The name at the top. Empty: the ship-from name, else the workspace's. */
  store_name: z.string().trim().max(60).default(""),
  show_store_name: z.enum(SLIP_NAME_RULES).default("without_logo"),
  /** The ship-from address in one line under the name. */
  show_return_address: z.boolean().default(true),
  /** Top to bottom. A section left out of the list is added at the end, switched on. */
  sections: z
    .array(z.object({ id: z.enum(SLIP_SECTIONS), on: z.boolean().default(true) }))
    .max(SLIP_SECTIONS.length)
    .refine((list) => new Set(list.map((section) => section.id)).size === list.length, {
      message: "Each section can only be listed once.",
    })
    .default(ALL_SECTIONS),
  /** Item codes, for whoever is picking. */
  show_sku: z.boolean().default(false),
  /** The product's own barcode number under each item. */
  show_barcode: z.boolean().default(false),
  /** A small picture of each item. Printed on paper; a Zebra's slip goes without. */
  show_photo: z.boolean().default(false),
  /** What the shopper paid for each line. Leave off for gifts. */
  show_price: z.boolean().default(false),
  text_size: z.enum(SLIP_TEXT_SIZES).default("normal"),
  /** A thank-you, care notes: printed at the bottom, above the barcode. */
  message: z.string().trim().max(600).default(""),
  /** One small line at the very bottom: a web address, how to return. */
  footer: z.string().trim().max(120).default(""),
});
export type SlipLayout = z.infer<typeof slipLayoutSchema>;

export const DEFAULT_SLIP_LAYOUT: SlipLayout = slipLayoutSchema.parse({ version: 1 });

/** Every section exactly once, in the saved order, with any new ones at the end. */
export function slipSections(layout: Pick<SlipLayout, "sections">): SlipLayout["sections"] {
  const seen = new Set(layout.sections.map((section) => section.id));
  return [...layout.sections, ...ALL_SECTIONS.filter((section) => !seen.has(section.id))];
}

/**
 * The saved layout. A workspace that hasn't saved one yet gets the usual
 * slip, with the note its older shipping settings carried at the bottom.
 */
export function parseSlipLayout(body: unknown, settings?: ShippingSettings): SlipLayout {
  const parsed = slipLayoutSchema.safeParse(body);
  if (parsed.success) return { ...parsed.data, sections: slipSections(parsed.data) };
  return { ...DEFAULT_SLIP_LAYOUT, message: settings?.slip_note ?? "" };
}
