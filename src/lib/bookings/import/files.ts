import { parseCsv, type CsvRow } from "../../stock/import/csv";
import { plural } from "../../stock/import/words";
import { zonedTimeToUtc } from "../slots";

/**
 * The spreadsheets a business brings its workshops, dates and bookings
 * across in, from the booking app it used before. Pure: each reader takes the
 * file's text and the workspace's timezone and gives back what would be
 * imported and what was left out, line by line and in plain words. What
 * "new" and "changed" come to is worked out in the database, by the same
 * functions that do the import (`import_booking_workshops`,
 * `import_booking_dates`, `import_bookings`).
 *
 * Column names follow the earlier app's own tables, so a file made with the
 * queries in docs/bookings-import.md comes in as it is. The same design as
 * Stock's imports (lib/stock/import), whose CSV reader this uses.
 */

export const BOOKING_IMPORT_KINDS = [
  "workshops",
  "dates",
  "bookings",
  "fixed_costs",
  "material_rates",
  "other_income",
  "workshop_sizes",
  "date_costs",
  "vendors",
  "supplies",
] as const;
export type BookingImportKind = (typeof BOOKING_IMPORT_KINDS)[number];
export const isBookingImportKind = (value: string): value is BookingImportKind =>
  (BOOKING_IMPORT_KINDS as readonly string[]).includes(value);

export const MAX_BOOKING_IMPORT_BYTES = 4_000_000;
export const MAX_BOOKING_IMPORT_ROWS = 10_000;

export type Problem = { line: number; reason: string };
export type BookingImportRead =
  | {
      ok: true;
      kind: BookingImportKind;
      /** What goes to the database, already tidied; every row carries its `line`. */
      payload: Record<string, unknown>[];
      read: number;
      problems: Problem[];
      notes: string[];
    }
  | { ok: false; error: string };

// ---------------------------------------------------------------------------
// Headings
// ---------------------------------------------------------------------------

/** Other names a column may go by: the earlier app's own, and plainer ones. */
export const BOOKING_ALIASES: Record<BookingImportKind, Record<string, string[]>> = {
  workshops: {
    id: ["workshop_id"],
    name: ["title", "workshop", "workshop_name"],
    duration_minutes: ["duration", "length_minutes", "minutes"],
    capacity: ["default_capacity", "places", "seats"],
    location: ["place", "where"],
    shopify_product_id: ["shop_product_id", "product_id"],
    shopify_variant_id: ["shop_variant_id", "variant_id"],
    price: ["price_dollars"],
  },
  dates: {
    id: ["session_id", "date_id"],
    workshop_id: [],
    workshop: ["workshop_title", "workshop_name", "title"],
    starts_at: ["start", "starts", "start_time", "date"],
    ends_at: ["end", "ends", "end_time"],
    capacity: ["places", "seats"],
    shared_group: ["capacity_group_id", "shared_room"],
    shared_capacity: ["capacity_group_capacity", "group_capacity", "shared_places"],
    bookings_closed: ["closed"],
  },
  bookings: {
    id: ["booking_id"],
    session_id: ["date_id"],
    customer_name: ["name"],
    customer_email: ["email"],
    customer_phone: ["phone"],
    sms_opt_in: ["text_opt_in", "texts"],
    seats: ["places", "quantity"],
    shopify_order_id: ["shop_order_id", "order_id"],
    shopify_order_number: ["shop_order_name", "order_number", "order_name"],
    reminder_sent_at: ["reminder_48h_sent_at", "reminder_sent"],
    day_of_sent_at: ["reminder_2h_sent_at", "day_of_sent"],
    followup_sent_at: ["followup_24h_sent_at", "thank_you_sent_at", "followup_sent"],
    eventbrite_order_id: ["eventbrite_order", "eventbrite_order_number"],
    reminder_text_sent_at: ["reminder_48h_sms_sent_at", "reminder_sms_sent_at"],
    day_of_text_sent_at: ["reminder_2h_sms_sent_at", "day_of_sms_sent_at"],
    followup_text_sent_at: ["followup_24h_sms_sent_at", "followup_sms_sent_at"],
    amount_paid: ["paid", "amount"],
  },
  fixed_costs: {
    id: ["expense_id", "fixed_expense_id"],
    name: ["expense", "label"],
    amount: ["monthly", "monthly_amount", "per_month"],
    effective_from: ["from_month", "from", "starts"],
    effective_to: ["to_month", "until", "ends"],
  },
  material_rates: {
    id: ["material_id", "material_cost_id"],
    name: ["material"],
    cost_per_sqft: ["per_sqft", "rate", "cost"],
  },
  other_income: {
    id: ["income_id"],
    label: ["name", "description"],
    amount: ["paid"],
    received_on: ["received", "date", "day"],
  },
  workshop_sizes: {
    workshop_id: ["id"],
    workshop: ["name", "title", "workshop_name"],
    frame_width_in: ["width", "width_in"],
    frame_height_in: ["height", "height_in"],
  },
  date_costs: {
    session_id: ["date_id"],
    teaching_cost: ["teaching_fee", "flat_fee"],
    taught_by: ["teacher"],
    frame_width_in: ["width", "width_in"],
    frame_height_in: ["height", "height_in"],
  },
  vendors: {
    name: ["vendor", "vendor_name"],
    email: ["vendor_email"],
    website: ["url", "site"],
    note: ["notes", "how_to_order"],
  },
  supplies: {
    id: ["supply_id"],
    name: ["supply", "supply_name"],
    vendor: ["vendor_name"],
    per_student: ["per_person", "use_per_student"],
    unit_cost: ["cost", "cost_each"],
    qty_on_hand: ["on_hand", "count"],
    workshop_ids: ["workshops"],
  },
};

/** The columns a file can't do without. `workshop` means a workshop id, or its name. */
const REQUIRED: Record<BookingImportKind, string[]> = {
  workshops: ["name"],
  dates: ["workshop", "starts_at"],
  bookings: ["session_id", "seats"],
  fixed_costs: ["name", "amount"],
  material_rates: ["name", "cost_per_sqft"],
  other_income: ["label", "amount", "received_on"],
  workshop_sizes: ["workshop", "frame_width_in", "frame_height_in"],
  date_costs: ["session_id", "cost"],
  vendors: ["name", "website"],
  supplies: ["name", "per_student"],
};

/** A needed "column" any one of several columns can stand for, and how to name it. */
const EITHER: Partial<Record<BookingImportKind, Record<string, [string[], string]>>> = {
  dates: { workshop: [["workshop_id", "workshop"], "“workshop_id” (or “workshop”)"] },
  workshop_sizes: { workshop: [["workshop_id", "workshop"], "“workshop_id” (or “name”)"] },
  date_costs: {
    cost: [
      ["teaching_cost", "taught_by", "frame_width_in"],
      "at least one of “teaching_cost”, “taught_by” or “frame_width_in”",
    ],
  },
};

const FILE_WORDS: Record<BookingImportKind, string> = {
  workshops: "workshops",
  dates: "dates",
  bookings: "bookings",
  fixed_costs: "fixed costs",
  material_rates: "material rates",
  other_income: "other income",
  workshop_sizes: "workshop sizes",
  date_costs: "date costs",
  vendors: "vendors",
  supplies: "supplies",
};

function present(kind: BookingImportKind, headers: string[]) {
  const set = new Set(headers);
  const source = (column: string): string | null =>
    [column, ...(BOOKING_ALIASES[kind][column] ?? [])].find((name) => set.has(name)) ?? null;
  const has = (column: string) => source(column) !== null;
  const needs = (column: string) => {
    const either = EITHER[kind]?.[column];
    return either ? either[0].some(has) : has(column);
  };
  return { source, has, needs };
}

/** Whether these headings have every column a kind of file can't do without. */
export function fitsBookingImportKind(kind: BookingImportKind, headers: string[]): boolean {
  const { needs } = present(kind, headers);
  return REQUIRED[kind].every(needs);
}

/** Which kind of file these headings belong to; the ones that name the most first. */
export function guessBookingImportKind(headers: string[]): BookingImportKind | null {
  const order: BookingImportKind[] = [
    "bookings",
    "date_costs",
    "supplies",
    "other_income",
    "material_rates",
    "fixed_costs",
    "workshop_sizes",
    "vendors",
    "dates",
    "workshops",
  ];
  return order.find((kind) => fitsBookingImportKind(kind, headers)) ?? null;
}

type Row = { line: number; has: (column: string) => boolean; get: (column: string) => string };

function open(
  kind: BookingImportKind,
  text: string,
): { ok: true; rows: Row[]; has: (column: string) => boolean } | { ok: false; error: string } {
  if (new TextEncoder().encode(text).length > MAX_BOOKING_IMPORT_BYTES) {
    return {
      ok: false,
      error: `That file is bigger than ${MAX_BOOKING_IMPORT_BYTES / 1_000_000} MB. Split it into smaller files and bring them in one at a time.`,
    };
  }
  const file = parseCsv(text);
  if (!file.ok) return file;
  if (file.rows.length === 0) {
    return { ok: false, error: "That file has headings but no rows under them." };
  }
  if (file.rows.length > MAX_BOOKING_IMPORT_ROWS) {
    return {
      ok: false,
      error: `That file has ${file.rows.length.toLocaleString("en-US")} rows; the most we take at once is ${MAX_BOOKING_IMPORT_ROWS.toLocaleString("en-US")}. Split it and bring the parts in one at a time.`,
    };
  }
  const { source, has, needs } = present(kind, file.headers);
  const missing = REQUIRED[kind].filter((column) => !needs(column));
  if (missing.length > 0) {
    const names = missing.map((column) => EITHER[kind]?.[column]?.[1] ?? `“${column}”`);
    return {
      ok: false,
      error: `A ${FILE_WORDS[kind]} file needs ${names.length === 1 ? "a column called" : "columns called"} ${names.join(" and ")}. This file's columns are: ${file.headers.join(", ")}.`,
    };
  }
  const rows = file.rows.map((row: CsvRow) => ({
    line: row.line,
    has,
    get: (column: string) => {
      const from = source(column);
      const cell = from ? (row.cells[from] ?? "") : "";
      // A database's CSV download writes an empty cell as the word "null".
      return /^\s*null\s*$/i.test(cell) ? "" : cell;
    },
  }));
  return { ok: true, rows, has };
}

// ---------------------------------------------------------------------------
// Reading one cell
// ---------------------------------------------------------------------------

class Unusable extends Error {}
const bad = (reason: string): never => {
  throw new Unusable(reason);
};

function whole(row: Row, column: string, min: number, max: number, what: string): number | null {
  const typed = row.get(column).replace(/,/g, "");
  if (typed === "") return null;
  if (!/^-?\d{1,9}$/.test(typed)) return bad(`“${row.get(column)}” isn't a whole number (${what})`);
  const value = Number(typed);
  if (value < min || value > max) {
    return bad(`${what} should be between ${min} and ${max}, not ${value}`);
  }
  return value;
}

/** "90", "$90.00", "1,200.5" → whole cents. */
function cents(row: Row, column: string, what: string): number | null {
  const typed = row.get(column).replace(/[$,\s]/g, "");
  if (typed === "") return null;
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(typed))
    return bad(`“${row.get(column)}” isn't an amount (${what})`);
  const [units, part = ""] = typed.split(".");
  return Number(units) * 100 + Number(part.padEnd(2, "0"));
}

const YES = new Set(["true", "t", "yes", "y", "1", "x"]);
const NO = new Set(["false", "f", "no", "n", "0"]);
/** Yes or no, or null for an empty cell. */
function yesNo(row: Row, column: string): boolean | null {
  const typed = row.get(column).toLowerCase();
  if (typed === "") return null;
  if (YES.has(typed)) return true;
  if (NO.has(typed)) return false;
  return bad(`“${row.get(column)}” should be yes or no (${column})`);
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** An id from the earlier app: kept as it is, up to 100 characters. */
function ref(row: Row, column: string): string | null {
  const typed = row.get(column).trim();
  if (typed === "") return null;
  if (typed.length > 100) return bad(`The ${column} is longer than 100 characters`);
  return UUID.test(typed) ? typed.toLowerCase() : typed;
}

/** The shop's id for a product, variant or order: digits, or the shop's long "gid://…/123" form. */
function shopId(row: Row, column: string, what: string): string | null {
  const typed = row.get(column).trim();
  if (typed === "") return null;
  const digits = /^(?:gid:\/\/shopify\/[A-Za-z]+\/)?(\d{1,20})$/.exec(typed)?.[1];
  return digits ?? bad(`“${typed}” isn't a shop ${what} id (it should be a number)`);
}

const pad = (n: number) => String(n).padStart(2, "0");
const realDay = (y: number, m: number, d: number) => {
  const date = new Date(Date.UTC(y, m - 1, d));
  return (
    y >= 2000 &&
    y <= 2100 &&
    date.getUTCFullYear() === y &&
    date.getUTCMonth() === m - 1 &&
    date.getUTCDate() === d
  );
};

/**
 * A moment, as an ISO string. Read:
 *   2026-03-04T15:00:00Z, 2026-03-04 15:00:00+00, …-05:00 (a time zone given)
 *   2026-03-04 10:00, 3/4/2026 10:00 am (no zone: the workspace's own clock)
 *   2026-03-04, 3/4/2026 (only where a day is enough: noon on the workspace's clock)
 * Null when it can't be read. A time that doesn't exist on that day (the
 * hour skipped when clocks go forward) can't be read either.
 */
export function readMoment(typed: string, timeZone: string, dayIsEnough = false): string | null {
  const text = typed.trim();
  let match =
    /^(\d{4})-(\d{2})-(\d{2})[T ](\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?\s*(Z|[+-]\d{2}(?::?\d{2})?)?$/i.exec(
      text,
    );
  let y: number, m: number, d: number, hour: number, minute: number;
  if (match) {
    [y, m, d, hour, minute] = [1, 2, 3, 4, 5].map((i) => Number(match![i]));
    const second = Number(match[6] ?? 0);
    if (!realDay(y, m, d) || hour > 23 || minute > 59 || second > 59) return null;
    const zone = match[7];
    if (zone) {
      const offset = /^z$/i.test(zone)
        ? "Z"
        : `${zone.slice(0, 3)}:${zone.length > 3 ? zone.slice(-2) : "00"}`;
      const date = new Date(
        `${y}-${pad(m)}-${pad(d)}T${pad(hour)}:${pad(minute)}:${pad(second)}${offset}`,
      );
      return Number.isNaN(date.getTime()) ? null : date.toISOString();
    }
    return (
      zonedTimeToUtc(`${y}-${pad(m)}-${pad(d)}`, hour * 60 + minute, timeZone)?.toISOString() ??
      null
    );
  }
  match =
    /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:[ ,]+(\d{1,2}):(\d{2})(?::\d{2})?\s*([ap]\.?m\.?)?)?$/i.exec(
      text,
    );
  if (match) {
    [m, d, y] = [1, 2, 3].map((i) => Number(match![i]));
    if (!realDay(y, m, d)) return null;
    if (match[4] === undefined) {
      if (!dayIsEnough) return null;
      return zonedTimeToUtc(`${y}-${pad(m)}-${pad(d)}`, 12 * 60, timeZone)?.toISOString() ?? null;
    }
    hour = Number(match[4]);
    minute = Number(match[5]);
    const half = match[6]?.toLowerCase().replace(/\./g, "");
    if (half) {
      if (hour < 1 || hour > 12) return null;
      hour = (hour % 12) + (half === "pm" ? 12 : 0);
    }
    if (hour > 23 || minute > 59) return null;
    return (
      zonedTimeToUtc(`${y}-${pad(m)}-${pad(d)}`, hour * 60 + minute, timeZone)?.toISOString() ??
      null
    );
  }
  match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (match && dayIsEnough) {
    [y, m, d] = [1, 2, 3].map((i) => Number(match![i]));
    if (!realDay(y, m, d)) return null;
    return zonedTimeToUtc(`${y}-${pad(m)}-${pad(d)}`, 12 * 60, timeZone)?.toISOString() ?? null;
  }
  return null;
}

function moment(row: Row, column: string, timeZone: string, what: string, dayIsEnough = false) {
  const typed = row.get(column);
  if (typed.trim() === "") return null;
  return (
    readMoment(typed, timeZone, dayIsEnough) ??
    bad(
      `“${typed}” isn't a ${dayIsEnough ? "date" : "date and time"} we can read (${what}). Write it like 2026-03-04 10:00`,
    )
  );
}

const EMAIL = /^[^\s@<>",;]+@[^\s@<>",;]+\.[^\s@<>",;]+$/;

/** "{gift,returning}" (as a database writes a list), or "gift; returning". */
export function readTags(typed: string): string[] {
  const inner = typed.trim().replace(/^\{|\}$/g, "");
  const tags = inner
    .split(/[;,]/)
    .map((tag) => tag.trim().replace(/^"|"$/g, "").toLowerCase())
    .filter((tag) => /^[a-z0-9][a-z0-9 _-]{0,29}$/.test(tag));
  return [...new Set(tags)].slice(0, 20);
}

function text(row: Row, column: string, max: number, what: string): string {
  const value = row.get(column);
  if (value.length > max)
    return bad(`${what} is longer than ${max.toLocaleString("en-US")} characters`);
  return value;
}

/** Runs `read` for every row; a row it throws on is left out with the reason. */
function eachRow<T>(rows: Row[], problems: Problem[], read: (row: Row) => T | null): T[] {
  const out: T[] = [];
  for (const row of rows) {
    try {
      const value = read(row);
      if (value !== null) out.push(value);
    } catch (err) {
      if (!(err instanceof Unusable)) throw err;
      problems.push({ line: row.line, reason: err.message });
    }
  }
  return out;
}

/** A second row with the same id is left out: which one is right can't be told. */
function onceEach(seen: Set<string>, id: string | null, what: string) {
  if (id === null) return;
  const key = id.toLowerCase();
  if (seen.has(key)) bad(`This ${what}'s id is in the file twice; only the first is brought in`);
  seen.add(key);
}

// ---------------------------------------------------------------------------
// The three files
// ---------------------------------------------------------------------------

function readWorkshops(rows: Row[], has: (column: string) => boolean) {
  const problems: Problem[] = [];
  const seen = new Set<string>();
  const names = new Set<string>();
  const payload = eachRow(rows, problems, (row) => {
    const id = ref(row, "id");
    onceEach(seen, id, "workshop");
    const name = row.get("name").replace(/\s+/g, " ").trim();
    if (!name) return bad("A workshop needs a name");
    if (name.length > 80) return bad("The name is longer than 80 characters");
    if (!id) {
      if (names.has(name.toLowerCase())) return bad("This workshop is in the file twice");
      names.add(name.toLowerCase());
    }
    const out: Record<string, unknown> = { line: row.line, name };
    if (id) out.ref = id;
    if (has("description")) out.description = text(row, "description", 2000, "The description");
    const duration = whole(row, "duration_minutes", 5, 1440, "length in minutes");
    if (duration !== null) out.duration_minutes = duration;
    const capacity = whole(row, "capacity", 1, 500, "places");
    if (capacity !== null) out.capacity = capacity;
    const price = cents(row, "price", "price");
    if (price !== null) out.price_cents = price;
    if (has("location"))
      out.location = text(row, "location", 200, "The place").replace(/\s+/g, " ");
    const product = shopId(row, "shopify_product_id", "product");
    if (product) {
      out.shop_product_id = product;
      const variant = shopId(row, "shopify_variant_id", "variant");
      if (variant) out.shop_variant_id = variant;
    }
    const active = yesNo(row, "active");
    if (active !== null) out.active = active;
    return out;
  });
  return { payload, problems, notes: [] as string[] };
}

const DATE_STATUSES = new Set(["scheduled", "full", "completed", "cancelled", "canceled"]);

function readDates(rows: Row[], has: (column: string) => boolean, timeZone: string) {
  const problems: Problem[] = [];
  const seen = new Set<string>();
  let keptIds = 0;
  const payload = eachRow(rows, problems, (row) => {
    const id = ref(row, "id");
    onceEach(seen, id, "date");
    const workshopId = ref(row, "workshop_id");
    const workshopName = row.get("workshop").trim();
    if (!workshopId && !workshopName) return bad("Which workshop is this date for?");
    const startsAt = moment(row, "starts_at", timeZone, "start");
    if (!startsAt) return bad("A date needs a start (starts_at)");
    const endsAt = moment(row, "ends_at", timeZone, "end");
    if (endsAt && Date.parse(endsAt) <= Date.parse(startsAt)) {
      return bad("It ends before it starts");
    }
    const out: Record<string, unknown> = { line: row.line, starts_at: startsAt };
    if (id) {
      out.ref = id;
      if (UUID.test(id)) {
        out.keep_id = id;
        keptIds += 1;
      }
    }
    if (workshopId) out.workshop_ref = workshopId;
    if (workshopName) out.workshop_name = workshopName;
    if (endsAt) out.ends_at = endsAt;
    const capacity = whole(row, "capacity", 1, 500, "places");
    if (capacity !== null) out.capacity = capacity;
    if (has("status")) {
      const status = row.get("status").trim().toLowerCase();
      if (status && !DATE_STATUSES.has(status)) {
        return bad(
          `“${row.get("status")}” isn't a status we know (scheduled, full, completed or cancelled)`,
        );
      }
      out.cancelled = status === "cancelled" || status === "canceled";
    }
    const closed = yesNo(row, "bookings_closed");
    if (closed !== null) out.bookings_closed = closed;
    const hidden = yesNo(row, "private");
    if (hidden !== null) out.private = hidden;
    if (has("notes")) out.notes = text(row, "notes", 2000, "The note");
    const group = ref(row, "shared_group");
    if (group) {
      out.shared_group = group;
      const shared = whole(row, "shared_capacity", 1, 1000, "shared places");
      if (shared === null) return bad("A shared room needs its number of places (shared_capacity)");
      out.shared_capacity = shared;
    }
    return out;
  });
  const notes =
    keptIds > 0
      ? [
          `${keptIds === 1 ? "1 date keeps its" : `${keptIds} dates keep their`} id from your earlier app, so carts and orders that already carry it land on the right date.`,
        ]
      : [];
  return { payload, problems, notes };
}

const BOOKING_STATUSES: Record<string, { status: string; attendance: string | null }> = {
  confirmed: { status: "confirmed", attendance: null },
  booked: { status: "confirmed", attendance: null },
  attended: { status: "confirmed", attendance: "attended" },
  no_show: { status: "confirmed", attendance: "no_show" },
  "no-show": { status: "confirmed", attendance: "no_show" },
  noshow: { status: "confirmed", attendance: "no_show" },
  cancelled: { status: "cancelled", attendance: null },
  canceled: { status: "cancelled", attendance: null },
};

function readBookings(rows: Row[], timeZone: string) {
  const problems: Problem[] = [];
  const seen = new Set<string>();
  let noEmail = 0;
  let fromEventbrite = 0;
  const payload = eachRow(rows, problems, (row) => {
    const id = ref(row, "id");
    onceEach(seen, id, "booking");
    const sessionRef = ref(row, "session_id");
    if (!sessionRef) return bad("Which date is this booking on? (session_id)");
    const seats = whole(row, "seats", 1, 50, "places");
    if (seats === null) return bad("How many places? (seats)");
    const email = row.get("customer_email").trim().toLowerCase();
    if (email && (!EMAIL.test(email) || email.length > 200)) {
      return bad(`“${row.get("customer_email")}” isn't an email address`);
    }
    const name = text(row, "customer_name", 120, "The name").replace(/\s+/g, " ").trim();
    if (!name && !email) return bad("A booking needs a name or an email address");
    const typedStatus = row.get("status").trim().toLowerCase() || "confirmed";
    const status = BOOKING_STATUSES[typedStatus];
    if (!status) {
      return bad(
        `“${row.get("status")}” isn't a status we know (confirmed, attended, no_show or cancelled)`,
      );
    }
    const source = row.get("source").trim().toLowerCase();
    if (source && !["shopify", "manual", "eventbrite", "online", "shop"].includes(source)) {
      return bad(`“${row.get("source")}” isn't a source we know (shopify, manual or eventbrite)`);
    }
    const phone = row.get("customer_phone").replace(/\s+/g, " ").trim();
    if (phone.length > 40 || (phone && !/^[0-9+().\-\s/x#*]+$/i.test(phone))) {
      return bad(`“${row.get("customer_phone")}” doesn't look like a phone number`);
    }
    const orderId = shopId(row, "shopify_order_id", "order");
    const eventbriteTyped = row.get("eventbrite_order_id").trim();
    if (eventbriteTyped && !/^\d{1,30}$/.test(eventbriteTyped)) {
      return bad(`“${eventbriteTyped}” isn't an Eventbrite order number`);
    }
    const tags = readTags(row.get("tags"));
    if (source === "eventbrite" || eventbriteTyped) {
      fromEventbrite += 1;
      if (!tags.includes("eventbrite")) tags.push("eventbrite");
    }
    if (!email) noEmail += 1;
    return {
      line: row.line,
      ref: id,
      session_ref: sessionRef,
      name,
      email,
      phone,
      text_opt_in: yesNo(row, "sms_opt_in") ?? false,
      seats,
      status: status.status,
      attendance: status.attendance,
      source: orderId ? "online" : "manual",
      tags,
      shop_order_id: orderId,
      shop_order_name: text(row, "shopify_order_number", 40, "The order number").trim() || null,
      eventbrite_order_id: eventbriteTyped || null,
      notes: text(row, "notes", 2000, "The note"),
      email_opt_in: yesNo(row, "email_opt_in") ?? true,
      created_at: moment(row, "created_at", timeZone, "booked on", true),
      cancelled_at: moment(row, "cancelled_at", timeZone, "cancelled on", true),
      reminder_sent_at: moment(row, "reminder_sent_at", timeZone, "reminder sent", true),
      day_of_sent_at: moment(row, "day_of_sent_at", timeZone, "day-of reminder sent", true),
      followup_sent_at: moment(row, "followup_sent_at", timeZone, "thank-you sent", true),
      reminder_text_sent_at: moment(
        row,
        "reminder_text_sent_at",
        timeZone,
        "reminder text sent",
        true,
      ),
      day_of_text_sent_at: moment(
        row,
        "day_of_text_sent_at",
        timeZone,
        "day-of reminder text sent",
        true,
      ),
      followup_text_sent_at: moment(
        row,
        "followup_text_sent_at",
        timeZone,
        "thank-you text sent",
        true,
      ),
      amount_cents: cents(row, "amount_paid", "amount paid"),
    };
  });
  const notes: string[] = [
    "Nobody is emailed or texted when these come in. Reminders and thank-yous your earlier app already sent, by email or text, are noted so they aren't sent again, and no thank-you goes out for a class that has already happened. Where the file doesn't say whether a text went, a message whose email went counts as gone for the text too.",
  ];
  if (noEmail > 0) {
    notes.push(
      `${noEmail === 1 ? "1 booking has" : `${noEmail} bookings have`} no email address, so ${noEmail === 1 ? "it won't" : "they won't"} get reminders.`,
    );
  }
  if (fromEventbrite > 0) {
    notes.push(
      `${fromEventbrite === 1 ? "1 booking came" : `${fromEventbrite} bookings came`} through Eventbrite, tagged “eventbrite”. With its Eventbrite order number a booking keeps it, so Eventbrite's later changes follow it and bringing the file in again never adds it twice; without one it comes in as added by you.`,
    );
  }
  return { payload, problems, notes };
}

// ---------------------------------------------------------------------------
// The budget's files
// ---------------------------------------------------------------------------

/** "2026-03", "2026-03-01", "3/1/2026", "3/2026" → "2026-03-01". */
export function readMonth(typed: string): string | null {
  const text = typed.trim();
  let y: number, m: number;
  let match = /^(\d{4})-(\d{1,2})(?:-(\d{1,2}))?(?:[T ].*)?$/.exec(text);
  if (match) {
    [y, m] = [Number(match[1]), Number(match[2])];
    if (match[3] !== undefined && !realDay(y, m, Number(match[3]))) return null;
  } else {
    match = /^(\d{1,2})\/(?:(\d{1,2})\/)?(\d{4})$/.exec(text);
    if (!match) return null;
    [m, y] = [Number(match[1]), Number(match[3])];
    if (match[2] !== undefined && !realDay(y, m, Number(match[2]))) return null;
  }
  return realDay(y, m, 1) ? `${y}-${pad(m)}-01` : null;
}

/** "2026-03-14" or "3/14/2026" → "2026-03-14". */
export function readDay(typed: string): string | null {
  const text = typed.trim();
  let match = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ].*)?$/.exec(text);
  let y: number, m: number, d: number;
  if (match) [y, m, d] = [1, 2, 3].map((i) => Number(match![i]));
  else {
    match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text);
    if (!match) return null;
    [m, d, y] = [1, 2, 3].map((i) => Number(match![i]));
  }
  return realDay(y, m, d) ? `${y}-${pad(m)}-${pad(d)}` : null;
}

function month(row: Row, column: string, what: string): string | null {
  const typed = row.get(column);
  if (typed.trim() === "") return null;
  return (
    readMonth(typed) ?? bad(`“${typed}” isn't a month we can read (${what}). Write it like 2026-03`)
  );
}

/** "$0.0125" → 125, in hundredths of a cent; anything finer is rounded. */
export function readCentiCents(typed: string): number | null {
  const text = typed.replace(/[$,\s]/g, "");
  if (!/^\d{1,5}(\.\d{1,8})?$/.test(text)) return null;
  const [units, part = ""] = text.split(".");
  const four = Number(part.slice(0, 4).padEnd(4, "0"));
  const up = part.length > 4 && Number(part[4]) >= 5 ? 1 : 0;
  return Number(units) * 10_000 + four + up;
}

/** A size in inches, to two places: "36", "24.5". */
function inches(row: Row, column: string, what: string): number | null {
  const typed = row.get(column).replace(/["\s]|in$/gi, "");
  if (typed === "") return null;
  if (!/^\d{1,4}(\.\d{1,2})?$/.test(typed) || Number(typed) > 1000) {
    return bad(`“${row.get(column)}” isn't a size in inches (${what})`);
  }
  return Number(typed);
}

function label(row: Row, column: string, what: string): string {
  const value = row.get(column).replace(/\s+/g, " ").trim();
  if (!value) return bad(`${what} is empty`);
  if (value.length > 120) return bad(`${what} is longer than 120 characters`);
  return value;
}

function readFixedCosts(rows: Row[]) {
  const problems: Problem[] = [];
  const seen = new Set<string>();
  let earliest = 0;
  const payload = eachRow(rows, problems, (row) => {
    const id = ref(row, "id");
    onceEach(seen, id, "cost");
    const name = label(row, "name", "The name");
    const amount = cents(row, "amount", "amount a month");
    if (amount === null) return bad("A fixed cost needs its amount a month");
    let from = month(row, "effective_from", "first month") ?? "2000-01-01";
    // The earlier app's "since forever" is the first of January 2000.
    if (from < "2000-01-01") from = "2000-01-01";
    if (from === "2000-01-01") earliest += 1;
    const to = month(row, "effective_to", "last month");
    if (to !== null && to < from) return bad("Its last month is before its first");
    const out: Record<string, unknown> = {
      line: row.line,
      name,
      monthly_cents: amount,
      from_month: from,
      to_month: to,
    };
    if (id) out.ref = id;
    const active = yesNo(row, "active");
    if (active !== null) out.active = active;
    return out;
  });
  const notes = [
    "Each cost counts in the months between its first and last month, as in your earlier app.",
  ];
  if (earliest > 0) {
    notes.push(
      `${plural(earliest, "cost has", "costs have")} no first month, so ${earliest === 1 ? "it counts" : "they count"} in every month back to the start.`,
    );
  }
  return { payload, problems, notes };
}

function readMaterialRates(rows: Row[]) {
  const problems: Problem[] = [];
  const seen = new Set<string>();
  const payload = eachRow(rows, problems, (row) => {
    const id = ref(row, "id");
    onceEach(seen, id, "material");
    const name = label(row, "name", "The name");
    const typed = row.get("cost_per_sqft");
    if (typed.trim() === "") return bad("A material needs its cost per square foot");
    const rate = readCentiCents(typed);
    if (rate === null || rate > 100_000_000) {
      return bad(`“${typed}” isn't an amount (cost per square foot)`);
    }
    const out: Record<string, unknown> = { line: row.line, name, centi_cents_per_sqft: rate };
    if (id) out.ref = id;
    const active = yesNo(row, "active");
    if (active !== null) out.active = active;
    return out;
  });
  return { payload, problems, notes: [] as string[] };
}

function readOtherIncome(rows: Row[]) {
  const problems: Problem[] = [];
  const seen = new Set<string>();
  const payload = eachRow(rows, problems, (row) => {
    const id = ref(row, "id");
    onceEach(seen, id, "income");
    const words = label(row, "label", "What it was for");
    const amount = cents(row, "amount", "amount");
    if (amount === null) return bad("Income needs its amount");
    const typed = row.get("received_on");
    const day =
      readDay(typed) ??
      bad(
        typed.trim() === ""
          ? "Income needs the day it came in"
          : `“${typed}” isn't a day we can read (received). Write it like 2026-03-04`,
      );
    const out: Record<string, unknown> = {
      line: row.line,
      label: words,
      amount_cents: amount,
      received_on: day,
    };
    if (id) out.ref = id;
    return out;
  });
  return { payload, problems, notes: [] as string[] };
}

function readWorkshopSizes(rows: Row[]) {
  const problems: Problem[] = [];
  const seen = new Set<string>();
  const payload = eachRow(rows, problems, (row) => {
    const id = ref(row, "workshop_id");
    const name = row.get("workshop").replace(/\s+/g, " ").trim();
    if (!id && !name) return bad("Say which workshop: its id or its name");
    onceEach(seen, id ?? name, "workshop");
    const width = inches(row, "frame_width_in", "width");
    const height = inches(row, "frame_height_in", "height");
    if (width === null || height === null) return bad("A size needs both its width and height");
    const out: Record<string, unknown> = {
      line: row.line,
      frame_width_in: width,
      frame_height_in: height,
    };
    if (id) out.workshop_ref = id;
    if (name) out.workshop = name.slice(0, 80);
    return out;
  });
  return { payload, problems, notes: [] as string[] };
}

const TEACHER = /^[a-z0-9-]{1,20}$/;

function readDateCosts(rows: Row[], has: (column: string) => boolean) {
  const problems: Problem[] = [];
  const seen = new Set<string>();
  let nothing = 0;
  const payload = eachRow(rows, problems, (row) => {
    const id = ref(row, "session_id");
    if (!id) return bad("Say which date: its session_id");
    onceEach(seen, id, "date");
    const out: Record<string, unknown> = { line: row.line, session_ref: id };
    const fee = cents(row, "teaching_cost", "flat teaching fee");
    if (fee !== null) out.teaching_cents = fee;
    const who = row.get("taught_by").trim().toLowerCase();
    if (who) {
      if (!TEACHER.test(who)) return bad(`“${row.get("taught_by")}” isn't a teacher we can read`);
      out.teacher = who;
    }
    if (has("frame_width_in") || has("frame_height_in")) {
      const width = inches(row, "frame_width_in", "width");
      const height = inches(row, "frame_height_in", "height");
      if ((width === null) !== (height === null)) {
        return bad("A size needs both its width and height");
      }
      if (width !== null) {
        out.frame_width_in = width;
        out.frame_height_in = height;
      }
    }
    if (Object.keys(out).length === 2) {
      nothing += 1;
      return null;
    }
    return out;
  });
  const notes = [
    "Who taught is matched to the teachers in Settings → Bookings → Budget: “me” is you and “contractor” is a teacher you pay. A date with no flat fee is priced at that teacher's hourly rate, so check the rates there. A cost the file leaves empty stays as it is here.",
  ];
  if (nothing > 0) {
    notes.push(
      `${plural(nothing, "date has", "dates have")} nothing of ${nothing === 1 ? "its" : "their"} own to bring in, so ${nothing === 1 ? "it was" : "they were"} skipped.`,
    );
  }
  return { payload, problems, notes };
}

// ---------------------------------------------------------------------------
// Classroom supplies and their vendors
// ---------------------------------------------------------------------------

/** A quantity that may be a fraction ("0.5" of a yard), to three places. */
function amount(row: Row, column: string, max: number, what: string): number | null {
  const typed = row.get(column).replace(/,/g, "").trim();
  if (typed === "") return null;
  if (!/^\d{1,7}(\.\d+)?$/.test(typed) || Number(typed) > max) {
    return bad(`“${row.get(column)}” isn't a number we can use (${what})`);
  }
  return Math.round(Number(typed) * 1000) / 1000;
}

function readVendors(rows: Row[], has: (column: string) => boolean) {
  const problems: Problem[] = [];
  const names = new Set<string>();
  let dropped = 0;
  const payload = eachRow(rows, problems, (row) => {
    const name = label(row, "name", "The vendor's name");
    if (names.has(name.toLowerCase())) return bad("This vendor is in the file twice");
    names.add(name.toLowerCase());
    const out: Record<string, unknown> = { line: row.line, name };
    if (has("email")) {
      const email = row.get("email").trim();
      if (email && !EMAIL.test(email)) return bad(`“${email}” isn't an email address`);
      out.email = email.slice(0, 200);
    }
    if (has("website")) {
      let site = row.get("website").trim();
      if (site && !/^https?:\/\//i.test(site)) site = `https://${site}`;
      site = site.replace(/^http:\/\//i, "https://");
      if (site && (site.length > 300 || !/^https:\/\/[^\s]+\.[^\s]+$/i.test(site))) {
        dropped += 1;
        site = "";
      }
      out.website = site;
    }
    if (has("note")) out.note = text(row, "note", 2000, "The note");
    return out;
  });
  const notes: string[] = [];
  if (dropped > 0) {
    notes.push(
      `${plural(dropped, "website")} couldn't be read as a web address and ${dropped === 1 ? "is" : "are"} left empty.`,
    );
  }
  return { payload, problems, notes };
}

function readSupplies(rows: Row[], has: (column: string) => boolean) {
  const problems: Problem[] = [];
  const seen = new Set<string>();
  const names = new Set<string>();
  const payload = eachRow(rows, problems, (row) => {
    const id = ref(row, "id");
    onceEach(seen, id, "supply");
    const name = label(row, "name", "The supply's name");
    if (!id) {
      if (names.has(name.toLowerCase())) return bad("This supply is in the file twice");
      names.add(name.toLowerCase());
    }
    const out: Record<string, unknown> = { line: row.line, name };
    if (id) out.ref = id;
    if (has("vendor")) out.vendor = row.get("vendor").replace(/\s+/g, " ").trim().slice(0, 120);
    const per = amount(row, "per_student", 100_000, "used per student");
    if (per !== null) out.per_student = per;
    const cost = cents(row, "unit_cost", "cost of one");
    if (cost !== null) out.unit_cost_cents = cost;
    const onHand = amount(row, "qty_on_hand", 1_000_000, "on hand");
    if (onHand !== null) out.on_hand = onHand;
    const lead = whole(row, "lead_time_days", 0, 365, "days to arrive");
    if (lead !== null) out.lead_time_days = lead;
    const safety = amount(row, "safety_stock", 1_000_000, "safety stock");
    if (safety !== null) out.safety_stock = safety;
    const coverage = whole(row, "coverage_days", 1, 730, "days an order should last");
    if (coverage !== null) out.coverage_days = coverage;
    if (has("notes")) out.notes = text(row, "notes", 2000, "The notes");
    const active = yesNo(row, "active");
    if (active !== null) out.active = active;
    if (has("workshop_ids")) {
      out.workshop_refs = [
        ...new Set(
          row
            .get("workshop_ids")
            .replace(/^\{|\}$/g, "")
            .split(/[;,\s]+/)
            .map((value) => value.trim().replace(/^"|"$/g, ""))
            .filter((value) => value !== "" && value.length <= 100)
            .map((value) => (UUID.test(value) ? value.toLowerCase() : value)),
        ),
      ].slice(0, 200);
    }
    return out;
  });
  const notes = [
    "A new supply starts from the count on hand in the file and is used up by classes from now on, as one you add by hand. A supply already here keeps its own count. A vendor named that isn't here yet is added by name.",
  ];
  return { payload, problems, notes };
}

export function readBookingImport(
  kind: BookingImportKind,
  input: string,
  context: { timeZone: string },
): BookingImportRead {
  const file = open(kind, input);
  if (!file.ok) return file;
  const { rows, has } = file;
  const result =
    kind === "workshops"
      ? readWorkshops(rows, has)
      : kind === "dates"
        ? readDates(rows, has, context.timeZone)
        : kind === "bookings"
          ? readBookings(rows, context.timeZone)
          : kind === "fixed_costs"
            ? readFixedCosts(rows)
            : kind === "material_rates"
              ? readMaterialRates(rows)
              : kind === "other_income"
                ? readOtherIncome(rows)
                : kind === "workshop_sizes"
                  ? readWorkshopSizes(rows)
                  : kind === "date_costs"
                    ? readDateCosts(rows, has)
                    : kind === "vendors"
                      ? readVendors(rows, has)
                      : readSupplies(rows, has);
  return { ok: true, kind, read: rows.length, ...result };
}

/** Every column each reader looks at (by its main name). The guide is kept to these by a test. */
export const BOOKING_COLUMNS: Record<BookingImportKind, string[]> = {
  workshops: [
    "id",
    "name",
    "description",
    "duration_minutes",
    "capacity",
    "price",
    "location",
    "shopify_product_id",
    "shopify_variant_id",
    "active",
  ],
  dates: [
    "id",
    "workshop_id",
    "workshop",
    "starts_at",
    "ends_at",
    "capacity",
    "status",
    "bookings_closed",
    "private",
    "notes",
    "shared_group",
    "shared_capacity",
  ],
  bookings: [
    "id",
    "session_id",
    "customer_name",
    "customer_email",
    "customer_phone",
    "sms_opt_in",
    "seats",
    "status",
    "source",
    "shopify_order_id",
    "shopify_order_number",
    "eventbrite_order_id",
    "notes",
    "tags",
    "email_opt_in",
    "created_at",
    "cancelled_at",
    "reminder_sent_at",
    "day_of_sent_at",
    "followup_sent_at",
    "reminder_text_sent_at",
    "day_of_text_sent_at",
    "followup_text_sent_at",
    "amount_paid",
  ],
  fixed_costs: ["id", "name", "amount", "effective_from", "effective_to", "active"],
  material_rates: ["id", "name", "cost_per_sqft", "active"],
  other_income: ["id", "label", "amount", "received_on"],
  workshop_sizes: ["workshop_id", "workshop", "frame_width_in", "frame_height_in"],
  date_costs: ["session_id", "teaching_cost", "taught_by", "frame_width_in", "frame_height_in"],
  vendors: ["name", "email", "website", "note"],
  supplies: [
    "id",
    "name",
    "vendor",
    "per_student",
    "unit_cost",
    "qty_on_hand",
    "lead_time_days",
    "safety_stock",
    "coverage_days",
    "notes",
    "active",
    "workshop_ids",
  ],
};
