import { z } from "zod";

/**
 * The customs form for a parcel going abroad: what is in it, what each thing
 * is worth, its tariff code and where it was made. Worked out from what the
 * shop sync stored for the order (prices, weights, and each product's tariff
 * code and country of origin where the shop has them), the workspace's
 * customs settings, and anything a person changed on the order's page.
 * Quantities always come from the order, never from the screen.
 *
 * Pure: no network, no database, safe in the browser.
 */

export const CONTENTS = [
  "merchandise",
  "gift",
  "sample",
  "documents",
  "returned_goods",
  "other",
] as const;
export type Contents = (typeof CONTENTS)[number];
export const CONTENTS_NAMES: Record<Contents, string> = {
  merchandise: "Things you sold (merchandise)",
  gift: "A gift",
  sample: "A free sample",
  documents: "Documents",
  returned_goods: "Goods being returned",
  other: "Something else",
};
export const isContents = (value: unknown): value is Contents =>
  CONTENTS.includes(value as Contents);

export const NON_DELIVERY = ["return", "abandon"] as const;
export type NonDelivery = (typeof NON_DELIVERY)[number];

/** A tariff code with its dots and spaces taken out: six to ten digits, or empty. */
export const cleanHsCode = (value: unknown): string =>
  typeof value === "string" ? value.replace(/[\s.\-]/g, "") : "";
export const isHsCode = (value: string) => /^\d{6,10}$/.test(value);

const hsCode = z
  .string()
  .transform(cleanHsCode)
  .refine((code) => code === "" || isHsCode(code));
const countryOrEmpty = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^([A-Z]{2})?$/);

/** The workspace's own starting points, under Settings → Shipping → Customs forms. */
export const customsSettingsSchema = z.object({
  /** Who signs the form: a person's name. */
  signer: z.string().trim().max(60).default(""),
  contents: z.enum(CONTENTS).default("merchandise"),
  /** Said for every item that has no words of its own. Empty: each item's own name. */
  description: z.string().trim().max(45).default(""),
  /** For items whose product has no tariff code in the shop. */
  hs_code: hsCode.default(""),
  /** For items whose product has no country of origin in the shop. Empty: where parcels leave from. */
  origin: countryOrEmpty.default(""),
  /** If the parcel can't be delivered: sent back to you, or left. */
  non_delivery: z.enum(NON_DELIVERY).default("return"),
});
export type CustomsSettings = z.infer<typeof customsSettingsSchema>;
export const DEFAULT_CUSTOMS: CustomsSettings = customsSettingsSchema.parse({});

/** One kind of thing in the parcel, as the carrier is told. */
export type CustomsLine = {
  line_id: string;
  description: string;
  quantity: number;
  /** What all of them together are worth, in cents. */
  value_cents: number;
  /** What all of them together weigh, in tenths of an ounce. */
  weight_tenth_oz: number;
  /** Empty when nobody gave one. */
  hs_code: string;
  origin: string;
  sku: string | null;
};

/** The whole form. Part of what a carrier is asked, so part of what is fingerprinted; no address. */
export type CustomsDeclaration = {
  contents: Contents;
  /** Only for "other": what it is. */
  explanation?: string;
  signer: string;
  non_delivery: NonDelivery;
  currency: "USD";
  /**
   * The US export line: an exemption from filing, since each kind of thing
   * is under $2,500 (or the parcel goes to Canada). Null when parcels don't
   * leave the US.
   */
  eel_pfc: string | null;
  lines: CustomsLine[];
};

/** What the order page can change, sent with the rate request. Every field is checked. */
export type CustomsEdit = {
  contents?: string;
  explanation?: string;
  lines?: {
    line_id: string;
    description?: string;
    /** Dollars and cents as typed: "24.00". For all of that item together. */
    value?: string;
    hs_code?: string;
    origin?: string;
  }[];
};

/** An item of the order, as the shop sync stored it. */
export type CustomsItem = {
  line_id: string;
  title: string;
  variant?: string | null;
  sku?: string | null;
  /** One unit's price after discounts. */
  price?: number | null;
  grams?: number | null;
  /** From the shop's product, where it has them. */
  hs_code?: string | null;
  origin?: string | null;
  /** How many go in this parcel. */
  qty: number;
};

/** Over this, one kind of thing needs a US export filing (an ITN). In cents. */
export const EXPORT_FILING_CENTS = 250_000;
const MAX_LINES = 30;

const GRAMS_PER_TENTH_OZ = 28.349523125 / 10;

/** "24.00" from cents. */
export const dollars = (cents: number) => (cents / 100).toFixed(2);

/** Cents from what was typed ("24", "$24.5", "24.00"); null when it isn't money. */
export function parseDollars(value: unknown): number | null {
  if (typeof value !== "string") return null;
  const text = value.trim().replace(/^\$/, "").replace(/,/g, "");
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(text)) return null;
  const [whole, part = ""] = text.split(".");
  return Number(whole) * 100 + Number(part.padEnd(2, "0"));
}

/** An item's own words: its name and option, cut to what customs forms hold. */
export function itemWords(item: Pick<CustomsItem, "title" | "variant">): string {
  const variant = item.variant && item.variant !== "Default Title" ? ` (${item.variant})` : "";
  return `${item.title}${variant}`.replace(/\s+/g, " ").trim().slice(0, 45);
}

/** One row of the customs table as the page starts it, before anyone changes it. */
export type CustomsRow = {
  line_id: string;
  title: string;
  quantity: number;
  description: string;
  value: string;
  hs_code: string;
  origin: string;
};

/** The table the order page starts with. */
export function startingRows(
  items: CustomsItem[],
  settings: CustomsSettings,
  home: string,
): CustomsRow[] {
  return items
    .filter((item) => item.qty > 0)
    .slice(0, MAX_LINES)
    .map((item) => ({
      line_id: item.line_id,
      title: itemWords(item),
      quantity: item.qty,
      description: settings.description || itemWords(item),
      value:
        typeof item.price === "number" && item.price > 0
          ? dollars(Math.round(item.price * 100) * item.qty)
          : "",
      hs_code: cleanHsCode(item.hs_code ?? "") || settings.hs_code,
      origin: (item.origin ?? "").toUpperCase() || settings.origin || home,
    }));
}

/**
 * Shares a parcel's weight among its items: by what each weighs where the
 * shop says for every item, else by how many there are. Each gets at least a
 * tenth of an ounce, and together they never weigh more than the parcel.
 */
export function shareWeight(items: CustomsItem[], parcelTenthOz: number): number[] {
  const known = items.every((item) => typeof item.grams === "number" && item.grams > 0);
  const parts = items.map((item) => (known ? (item.grams as number) * item.qty : item.qty));
  const total = parts.reduce((sum, part) => sum + part, 0);
  if (total <= 0) return items.map(() => 1);
  const own = known
    ? parts.map((part) => Math.max(1, Math.round(part / GRAMS_PER_TENTH_OZ)))
    : parts.map(() => 0);
  const ownTotal = own.reduce((sum, part) => sum + part, 0);
  // The items' own weights when they fit in the parcel, else the parcel shared out.
  if (known && ownTotal <= parcelTenthOz) return own;
  const room = Math.max(items.length, parcelTenthOz);
  return parts.map((part) => Math.max(1, Math.floor((room * part) / total)));
}

/** The US export line for a parcel, or why it can't go without a filing. */
export function exportLine(
  lines: Pick<CustomsLine, "hs_code" | "value_cents" | "description">[],
  home: string,
  to: string,
): { eel_pfc: string | null } | { error: string } {
  if (home !== "US") return { eel_pfc: null };
  if (to === "CA") return { eel_pfc: "NOEEI 30.36" };
  const byKind = new Map<string, number>();
  for (const line of lines) {
    const kind = line.hs_code || `words:${line.description.toLowerCase()}`;
    byKind.set(kind, (byKind.get(kind) ?? 0) + line.value_cents);
  }
  if ([...byKind.values()].some((cents) => cents > EXPORT_FILING_CENTS)) {
    return {
      error:
        "One kind of thing in this parcel is worth more than $2,500, which needs a US export filing (an ITN) first. That isn't built here yet, so buy this label in your carrier's own site.",
    };
  }
  return { eel_pfc: "NOEEI 30.37(a)" };
}

/**
 * The customs form for what is going, or a sentence saying what is missing.
 * `items` are exactly what goes in the parcel, with their quantities.
 */
export function buildDeclaration(input: {
  items: CustomsItem[];
  edit?: CustomsEdit | null;
  settings: CustomsSettings;
  home: string;
  to: string;
  parcelTenthOz: number;
}): { declaration: CustomsDeclaration } | { error: string } {
  const { settings, home } = input;
  const items = input.items.filter((item) => item.qty > 0);
  if (items.length === 0) return { error: "There's nothing in this parcel to declare." };
  if (items.length > MAX_LINES) {
    return { error: `A customs form here holds up to ${MAX_LINES} different items.` };
  }
  if (!settings.signer) {
    return {
      error:
        "Customs forms need a name to sign them. Add it under Settings → Shipping → Customs forms.",
    };
  }
  const edit = input.edit && typeof input.edit === "object" ? input.edit : {};
  const contents = isContents(edit.contents) ? edit.contents : settings.contents;
  const explanation =
    typeof edit.explanation === "string" ? edit.explanation.trim().slice(0, 100) : "";
  if (contents === "other" && !explanation) {
    return { error: "Say what's in the parcel, since it's “Something else”." };
  }
  const edits = new Map(
    (Array.isArray(edit.lines) ? edit.lines : [])
      .filter((line) => line && typeof line === "object" && typeof line.line_id === "string")
      .map((line) => [line.line_id, line]),
  );
  const starting = new Map(startingRows(items, settings, home).map((row) => [row.line_id, row]));
  const weights = shareWeight(items, input.parcelTenthOz);

  const lines: CustomsLine[] = [];
  for (const [index, item] of items.entries()) {
    const start = starting.get(item.line_id)!;
    const changed = edits.get(item.line_id);
    const name = itemWords(item) || `Item ${index + 1}`;
    const description = (
      typeof changed?.description === "string" ? changed.description : start.description
    )
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 45);
    if (!description) return { error: `Say what “${name}” is, for the customs form.` };
    const valueText = typeof changed?.value === "string" ? changed.value : start.value;
    const value = parseDollars(valueText);
    if (value === null || value <= 0) {
      return {
        error: valueText.trim()
          ? `The value of “${name}” should be dollars and cents, like 24.00.`
          : `Say what “${name}” is worth, for the customs form.`,
      };
    }
    const hs = cleanHsCode(typeof changed?.hs_code === "string" ? changed.hs_code : start.hs_code);
    if (hs && !isHsCode(hs)) {
      return { error: `The tariff code for “${name}” should be 6 to 10 digits, like 5703.30.` };
    }
    const origin = (typeof changed?.origin === "string" ? changed.origin : start.origin)
      .trim()
      .toUpperCase();
    if (!/^[A-Z]{2}$/.test(origin)) {
      return {
        error: `Say where “${name}” was made, as a two-letter country code like US.`,
      };
    }
    lines.push({
      line_id: item.line_id,
      description,
      quantity: item.qty,
      value_cents: value,
      weight_tenth_oz: weights[index],
      hs_code: hs,
      origin,
      sku: item.sku?.trim() || null,
    });
  }
  const filing = exportLine(lines, home, input.to);
  if ("error" in filing) return filing;
  return {
    declaration: {
      contents,
      ...(contents === "other" ? { explanation } : {}),
      signer: settings.signer,
      non_delivery: settings.non_delivery,
      currency: "USD",
      eel_pfc: filing.eel_pfc,
      lines,
    },
  };
}

/** What the whole parcel is worth, in cents. */
export const declaredCents = (declaration: Pick<CustomsDeclaration, "lines">) =>
  declaration.lines.reduce((sum, line) => sum + line.value_cents, 0);

/** An order's item as stored, with how many are still to send. */
type StoredItem = Omit<CustomsItem, "qty"> & { left: number };

/** What goes in the parcel: the part asked for, else everything still to send. */
export function goingItems(
  items: StoredItem[],
  part: { line_id: string; qty: number }[] | null,
): CustomsItem[] {
  const going = part ? new Map(part.map((item) => [item.line_id, item.qty])) : null;
  return items
    .map((item) => ({
      line_id: item.line_id,
      title: item.title,
      variant: item.variant ?? null,
      sku: item.sku ?? null,
      price: item.price ?? null,
      grams: item.grams ?? null,
      hs_code: item.hs_code ?? null,
      origin: item.origin ?? null,
      qty: going ? Math.min(item.left, going.get(item.line_id) ?? 0) : Math.max(0, item.left),
    }))
    .filter((item) => item.qty > 0);
}
