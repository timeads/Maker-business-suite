import { lbOzToTenthOz } from "./easypost";
import { MAX_TENTH_OZ, boxTenthOz, parseInches, type SavedBox } from "./labels";
import type { SavedChoice } from "./choices";

/**
 * Shipments made by hand: a parcel that isn't for a shop order. What the form
 * says becomes a to-ship row (`create_manual_shipment`) and, when a box and
 * weight were given, that order's saved choice, so its page starts priced on
 * them. The label is then bought there, through the same stored quote as any
 * other. The rate calculator's "Ship with this" opens the form filled in with
 * what it priced (`calcStart`), as plain words in the address: nothing it
 * carries can buy anything.
 *
 * Pure: no network, no database, safe in the browser.
 */

export type ByHandForm = {
  recipient: string;
  company: string;
  address1: string;
  address2: string;
  city: string;
  region: string;
  postalCode: string;
  country: string;
  phone: string;
  email: string;
  /** What goes in it, one line each. */
  items: { title: string; qty: string }[];
  note: string;
  boxId: string;
  length: string;
  width: string;
  height: string;
  /** What's inside, without the box: a saved box's own weight is added. */
  weightLb: string;
  weightOz: string;
  signature: string;
  /** The service picked in the calculator, by name ("UPS Ground"), or empty. */
  service: string;
};

/** The countries the form offers. */
export const BY_HAND_COUNTRIES: [string, string][] = [
  ["US", "United States"],
  ["CA", "Canada"],
  ["GB", "United Kingdom"],
  ["AU", "Australia"],
  ["MX", "Mexico"],
];

export const EMPTY_FORM: ByHandForm = {
  recipient: "",
  company: "",
  address1: "",
  address2: "",
  city: "",
  region: "",
  postalCode: "",
  country: "US",
  phone: "",
  email: "",
  items: [{ title: "", qty: "1" }],
  note: "",
  boxId: "",
  length: "",
  width: "",
  height: "",
  weightLb: "",
  weightOz: "",
  signature: "none",
  service: "",
};

export type ShipTo = {
  recipient: string;
  company: string;
  address1: string;
  address2: string;
  city: string;
  region: string;
  postal_code: string;
  country_code: string;
  phone: string;
  email: string;
};

export type ByHandPlan = {
  shipTo: ShipTo;
  items: { title: string; qty: number }[];
  note: string;
  /** Null when no box or weight was given: the order page asks for them. */
  choice: SavedChoice | null;
};

const clip = (value: unknown, max: number) =>
  typeof value === "string" ? value.trim().slice(0, max) : "";

/** The address part of the form, as both making and changing one read it. */
export type AddressForm = Pick<
  ByHandForm,
  | "recipient"
  | "company"
  | "address1"
  | "address2"
  | "city"
  | "region"
  | "postalCode"
  | "country"
  | "phone"
  | "email"
>;

/** Where it's going, checked, or the first thing a person needs to fix. */
export function readShipTo(form: AddressForm): ShipTo | { error: string } {
  const country = clip(form.country, 2).toUpperCase() || "US";
  const shipTo: ShipTo = {
    recipient: clip(form.recipient, 200),
    company: clip(form.company, 200),
    address1: clip(form.address1, 200),
    address2: clip(form.address2, 200),
    city: clip(form.city, 100),
    region: clip(form.region, 60).toUpperCase(),
    postal_code: clip(form.postalCode, 20).toUpperCase(),
    country_code: country,
    phone: clip(form.phone, 40),
    email: clip(form.email, 200),
  };
  if (!shipTo.recipient) return { error: "Add who it's going to." };
  if (!shipTo.address1) return { error: "Add the street address." };
  if (!shipTo.city) return { error: "Add the city." };
  if (!/^[A-Z]{2}$/.test(country)) return { error: "Pick the country." };
  if (country === "US" && !shipTo.region) return { error: "Add the state." };
  if (!shipTo.postal_code) return { error: "Add the ZIP code." };
  if (country === "US" && !/^\d{5}(-\d{4})?$/.test(shipTo.postal_code)) {
    return { error: "The ZIP code should be 5 digits, like 19103." };
  }
  if (shipTo.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(shipTo.email)) {
    return { error: "That email doesn't look right. Leave it empty if you don't have one." };
  }
  return shipTo;
}

/** What the form says, checked, or the first thing a person needs to fix. */
export function readByHand(
  form: ByHandForm,
  boxes: Pick<SavedBox, "id" | "length_in" | "width_in" | "height_in" | "empty_weight_oz">[],
): ByHandPlan | { error: string } {
  const read = readShipTo(form);
  if ("error" in read) return read;
  const shipTo = read;

  const items: { title: string; qty: number }[] = [];
  for (const line of (Array.isArray(form.items) ? form.items : []).slice(0, 50)) {
    const title = clip(line?.title, 200);
    if (!title) continue;
    const typed = clip(line?.qty, 6) || "1";
    if (!/^\d{1,4}$/.test(typed) || Number(typed) < 1) {
      return { error: `How many of “${title}”? A whole number, 1 or more.` };
    }
    items.push({ title, qty: Number(typed) });
  }

  const box = form.boxId ? (boxes.find((each) => each.id === form.boxId) ?? null) : null;
  if (form.boxId && !box) return { error: "That box isn't on your list any more. Pick another." };
  const size = box
    ? { length: Number(box.length_in), width: Number(box.width_in), height: Number(box.height_in) }
    : {
        length: parseInches(clip(form.length, 10)),
        width: parseInches(clip(form.width, 10)),
        height: parseInches(clip(form.height, 10)),
      };
  const typedSize = [form.length, form.width, form.height].some((v) => clip(v, 10) !== "");
  const weighed = clip(form.weightLb, 10) !== "" || clip(form.weightOz, 10) !== "";
  let contents: number | null = null;
  if (weighed) {
    contents = lbOzToTenthOz(clip(form.weightLb, 10), clip(form.weightOz, 10));
    if (contents === null) return { error: "The weight should be numbers, like 2 lb 4 oz." };
    if (contents <= 0) return { error: "Say what's inside weighs, or leave the weight empty." };
  }
  const hasSize = Boolean(size.length && size.width && size.height);
  if (!box && typedSize && !hasSize) {
    return { error: "Give the box's length, width and height in inches (up to 108 each)." };
  }

  const signature = ["none", "signature", "adult"].includes(form.signature)
    ? (form.signature as "none" | "signature" | "adult")
    : "none";
  const service = clip(form.service, 120);
  let choice: SavedChoice | null = null;
  if (hasSize) {
    const packed = contents === null ? null : contents + (box ? boxTenthOz(box) : 0);
    if (packed !== null && packed > MAX_TENTH_OZ) {
      return { error: "That's over 150 lb, which is more than these carriers take in one box." };
    }
    choice = {
      v: 1,
      boxes: [
        {
          box_id: box?.id ?? null,
          length: size.length as number,
          width: size.width as number,
          height: size.height as number,
          weight_tenth_oz: packed,
          // Everything in the one box: the lines are numbered as the database numbers them.
          items: Object.fromEntries(
            (items.length > 0 ? items : [{ qty: 1 }]).map((item, n) => [`h${n + 1}`, item.qty]),
          ),
        },
      ],
      signature: signature === "none" ? null : signature,
      service: service || null,
    };
  }
  return { shipTo, items, note: clip(form.note, 500), choice };
}

/** The calculator's words, as the address of the form they open. */
export function calcHref(
  base: string,
  priced: {
    toZip: string;
    boxId: string;
    length: string;
    width: string;
    height: string;
    weightLb: string;
    weightOz: string;
    signature: string;
    residential: boolean;
    service: string;
  },
): string {
  const query = new URLSearchParams();
  const put = (name: string, value: string) => {
    if (value.trim()) query.set(name, value.trim());
  };
  put("zip", priced.toZip);
  put("box", priced.boxId);
  if (!priced.boxId) {
    put("l", priced.length);
    put("w", priced.width);
    put("h", priced.height);
  }
  put("lb", priced.weightLb);
  put("oz", priced.weightOz);
  if (priced.signature !== "none") put("sig", priced.signature);
  put("service", priced.service);
  return `${base}/new?${query.toString()}`;
}

/** The form's starting values from that address. Anything odd is left out. */
export function calcStart(
  params: Record<string, string | string[] | undefined>,
  boxIds: readonly string[],
): ByHandForm {
  const one = (name: string, max: number, pattern: RegExp) => {
    const raw = params[name];
    const value = (Array.isArray(raw) ? raw[0] : raw)?.trim() ?? "";
    return value.length <= max && pattern.test(value) ? value : "";
  };
  const number = /^\d{1,4}(\.\d{1,2})?$/;
  const boxId = one("box", 36, /^[0-9a-f-]{36}$/i);
  const known = boxIds.includes(boxId) ? boxId : "";
  return {
    ...EMPTY_FORM,
    items: [{ title: "", qty: "1" }],
    postalCode: one("zip", 10, /^\d{5}(-\d{4})?$/),
    boxId: known,
    length: known ? "" : one("l", 6, number),
    width: known ? "" : one("w", 6, number),
    height: known ? "" : one("h", 6, number),
    weightLb: one("lb", 6, number),
    weightOz: one("oz", 6, number),
    signature: one("sig", 10, /^(signature|adult)$/) || "none",
    service: one("service", 120, /^[\w .&()/+-]+$/),
  };
}
