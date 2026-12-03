import { zonedTimeToUtc } from "@/lib/bookings/slots";
import { parseCsv, type CsvRow } from "@/lib/stock/import/csv";

/**
 * Shipping history brought across from a spreadsheet (docs/shipping-import.md).
 * Pure: the file's text in, the rows for `import_shipping_history` out, with
 * every row we couldn't use listed by line and in plain words. Two files are
 * read, told apart by their headings:
 *
 *  - Redo's shipping export: one row per BOX. Boxes are added up by order:
 *    the label cost is every box's rate, while what the shopper paid for
 *    shipping is taken once (Redo repeats it on every box).
 *  - The earlier help desk app's labels export: one row per label. Labels it
 *    bought through Redo are added up by order the same way, under the same
 *    reference as Redo's file, so bringing both files in never counts an
 *    order twice. Its other labels keep their own id.
 *
 * A shopper's name is never read. Dates without a zone are the workspace's
 * own clock; a plain day stands for noon there.
 */

export const SHIPPING_IMPORT_FORMATS = ["redo", "helpdesk"] as const;
export type ShippingImportFormat = (typeof SHIPPING_IMPORT_FORMATS)[number];
export const isShippingImportFormat = (value: string): value is ShippingImportFormat =>
  (SHIPPING_IMPORT_FORMATS as readonly string[]).includes(value);

export const MAX_SHIPPING_IMPORT_BYTES = 4_000_000;
export const MAX_SHIPPING_IMPORT_ROWS = 20_000;

export type ShippingImportRow = {
  ref: string;
  order_name: string | null;
  order_external_id: string | null;
  carrier: string;
  service: string;
  requested_service: string | null;
  tracking: string;
  boxes: number;
  cost: string | null;
  list_cost: string | null;
  shipping_paid: string | null;
  order_created_at: string | null;
  item_count: number | null;
  dest_region: string | null;
  dest_country: string | null;
  scan_verified: boolean | null;
  shipped_at: string;
  voided_at: string | null;
};

export type Problem = { line: number; reason: string };

export type ShippingImportRead =
  | {
      ok: true;
      format: ShippingImportFormat;
      /** Rows the file held, not counting the heading. */
      read: number;
      payload: ShippingImportRow[];
      problems: Problem[];
      notes: string[];
    }
  | { ok: false; error: string };

// ---------------------------------------------------------------------------
// Which file is it?
// ---------------------------------------------------------------------------

const REDO_NEEDS = ["order", "tracking_number", "rate"];
const HELPDESK_NEEDS = ["id", "order_name", "tracking_numbers", "cost"];

/** Redo's export or the earlier app's, from the file's headings; null when it's neither. */
export function guessShippingFormat(headers: string[]): ShippingImportFormat | null {
  const has = new Set(headers);
  if (HELPDESK_NEEDS.every((heading) => has.has(heading))) return "helpdesk";
  if (REDO_NEEDS.every((heading) => has.has(heading))) return "redo";
  return null;
}

// ---------------------------------------------------------------------------
// Cells
// ---------------------------------------------------------------------------

class Unusable extends Error {}
const bad = (reason: string): never => {
  throw new Unusable(reason);
};

/** "$1,200.50" → 120050 cents, or null for an empty cell. */
export function readCents(typed: string, what: string): number | null {
  const text = typed.replace(/[$,\s]/g, "").replace(/^USD/i, "");
  if (text === "" || text === "-" || text === "—") return null;
  const match = /^(-)?(\d{0,9})(?:\.(\d{1,4}))?$/.exec(text);
  if (!match || (match[2] === "" && !match[3])) {
    return bad(`“${typed}” isn't an amount of money (${what})`);
  }
  const whole = Number(match[2] || "0");
  const fraction = Number(((match[3] ?? "") + "0000").slice(0, 4));
  const cents = whole * 100 + Math.round(fraction / 100);
  if (match[1] && cents > 0) return bad(`${what} can't be less than zero`);
  return cents;
}

const money = (cents: number | null) =>
  cents === null ? null : `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, "0")}`;

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

const validDay = (y: number, m: number, d: number) => {
  const date = new Date(Date.UTC(y, m - 1, d));
  return (
    y >= 2000 &&
    y <= 2100 &&
    date.getUTCFullYear() === y &&
    date.getUTCMonth() === m - 1 &&
    date.getUTCDate() === d
  );
};
const pad = (n: number) => String(n).padStart(2, "0");

/** "3:45 PM", "15:45", "15:45:10" → minutes past midnight; "" → noon. Null when unreadable. */
function clockMinutes(typed: string): number | null {
  const text = typed.trim().toLowerCase();
  if (text === "") return 12 * 60;
  const match = /^(\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?\s*(am|pm)?$/.exec(text);
  if (!match) return null;
  let hour = Number(match[1]);
  const minute = Number(match[2]);
  if (match[4]) {
    if (hour < 1 || hour > 12) return null;
    hour = (hour % 12) + (match[4] === "pm" ? 12 : 0);
  }
  if (hour > 23 || minute > 59) return null;
  return hour * 60 + minute;
}

/**
 * A moment from a cell. With a zone ("Z", "+02:00") it is that moment; with
 * none it is the workspace's own clock: "11/23/2026", "11/23/2026 3:45 PM",
 * "2026-11-23 15:45", "Nov 23, 2026". A plain day is noon there.
 */
export function readLocalMoment(typed: string, timeZone: string): string | null {
  const text = typed.trim().replace(/\s+/g, " ");
  if (text === "") return null;
  if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}.*(Z|[+-]\d{2}:?\d{2})$/i.test(text)) {
    const date = new Date(text.replace(" ", "T"));
    if (Number.isNaN(date.getTime())) return null;
    const year = date.getUTCFullYear();
    return year >= 2000 && year <= 2100 ? date.toISOString() : null;
  }
  let y = 0;
  let m = 0;
  let d = 0;
  let rest = "";
  let match = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ](.*))?$/.exec(text);
  if (match) {
    [y, m, d, rest] = [Number(match[1]), Number(match[2]), Number(match[3]), match[4] ?? ""];
  } else if ((match = /^(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})(?:,? (.*))?$/.exec(text))) {
    const year = Number(match[3]);
    [m, d, y, rest] = [
      Number(match[1]),
      Number(match[2]),
      year < 100 ? 2000 + year : year,
      match[4] ?? "",
    ];
  } else if (
    (match = /^([a-z]{3})[a-z]*\.? (\d{1,2}),? (\d{4})(?:,? (?:at )?(.*))?$/i.exec(text))
  ) {
    const month = MONTHS.indexOf(match[1].toLowerCase()) + 1;
    if (month === 0) return null;
    [m, d, y, rest] = [month, Number(match[2]), Number(match[3]), match[4] ?? ""];
  } else {
    return null;
  }
  if (!validDay(y, m, d)) return null;
  const minutes = clockMinutes(rest);
  if (minutes === null) return null;
  const day = `${y}-${pad(m)}-${pad(d)}`;
  // A time skipped when the clocks go forward is read as the hour after.
  const at = zonedTimeToUtc(day, minutes, timeZone) ?? zonedTimeToUtc(day, minutes + 60, timeZone);
  return at ? at.toISOString() : null;
}

function moment(row: CsvRow, column: string, what: string, timeZone: string): string | null {
  const typed = row.cells[column] ?? "";
  if (typed.trim() === "") return null;
  return (
    readLocalMoment(typed, timeZone) ??
    bad(`“${typed}” isn't a date we can read (${what}). Write it like 11/23/2026 or 2026-11-23`)
  );
}

function wholeNumber(row: CsvRow, column: string, what: string): number | null {
  const typed = (row.cells[column] ?? "").replace(/,/g, "").trim();
  if (typed === "") return null;
  if (!/^\d{1,6}$/.test(typed)) return bad(`“${typed}” isn't a whole number (${what})`);
  return Number(typed);
}

const YES = new Set(["1", "true", "t", "yes", "y"]);
const NO = new Set(["0", "false", "f", "no", "n"]);
function yesNo(row: CsvRow, column: string): boolean | null {
  const typed = (row.cells[column] ?? "").trim().toLowerCase();
  if (typed === "") return null;
  if (YES.has(typed)) return true;
  if (NO.has(typed)) return false;
  return bad(`“${typed}” should be yes or no (${column})`);
}

const cell = (row: CsvRow, column: string, max = 200) =>
  (row.cells[column] ?? "").trim().replace(/\s+/g, " ").slice(0, max);

/** "#1001", "1001" and " #1001 " are one order: "#1001" to show, "1001" to match. */
export function orderName(typed: string): { shown: string; key: string } | null {
  const text = typed.trim().replace(/\s+/g, " ");
  if (text === "") return null;
  const bare = text.replace(/^#+/, "").trim();
  if (bare === "" || bare.length > 120) return null;
  return { shown: /^\d+$/.test(bare) ? `#${bare}` : text, key: bare.toLowerCase() };
}

/** "gid://shopify/Order/123" or "123" → "123", the shop's own id for the order. */
export function shopOrderId(typed: string): string | null {
  const match = /(?:^|\/)(\d{1,20})$/.exec(typed.trim());
  return match ? match[1] : null;
}

const STATE = /^[A-Za-z]{2,3}$/;
const COUNTRY = /^[A-Za-z]{2}$/;

/** Runs `read` on every row; a row it throws on is left out with the reason. */
function eachRow<T>(rows: CsvRow[], problems: Problem[], read: (row: CsvRow) => T | null): T[] {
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

const sumCents = (values: (number | null)[]) =>
  values.some((value) => value !== null)
    ? values.reduce<number>((sum, value) => sum + (value ?? 0), 0)
    : null;
const earliest = (values: (string | null)[]) =>
  values.filter((value): value is string => value !== null).sort()[0] ?? null;
const firstOf = <T>(values: (T | null)[]) => values.find((value) => value !== null) ?? null;
const joinTracking = (numbers: string[]) =>
  [...new Set(numbers.flatMap((n) => n.split(/\s+/)).filter(Boolean))].join(" ").slice(0, 120);

// ---------------------------------------------------------------------------
// Redo's shipping export: a row per box
// ---------------------------------------------------------------------------

type Box = {
  line: number;
  order: { shown: string; key: string };
  tracking: string;
  rate: number | null;
  paid: number | null;
  orderedAt: string | null;
  shippedAt: string | null;
  chose: string | null;
  voided: boolean;
};

function readRedo(rows: CsvRow[], timeZone: string) {
  const problems: Problem[] = [];
  const notes: string[] = [];
  const boxes = eachRow(rows, problems, (row): Box => {
    const order = orderName(row.cells.order ?? "") ?? bad("There's no order number");
    const status = cell(row, "delivery_status").toLowerCase();
    return {
      line: row.line,
      order,
      tracking: cell(row, "tracking_number", 120),
      rate: readCents(row.cells.rate ?? "", "rate"),
      paid: readCents(row.cells.shipping_paid_by_customer ?? "", "shipping paid by customer"),
      orderedAt: moment(row, "order_date", "order date", timeZone),
      shippedAt: moment(row, "shipped_date", "shipped date", timeZone),
      chose: cell(row, "shipping_selection", 120) || null,
      voided: /void|cancel/.test(status),
    };
  });

  const byOrder = new Map<string, Box[]>();
  for (const box of boxes) {
    byOrder.set(box.order.key, [...(byOrder.get(box.order.key) ?? []), box]);
  }
  const payload: ShippingImportRow[] = [];
  let skippedVoids = 0;
  for (const [key, all] of byOrder) {
    const live = all.filter((box) => !box.voided);
    const used = live.length > 0 ? live : all;
    skippedVoids += all.length - live.length;
    const shipped = earliest(used.map((box) => box.shippedAt));
    const ordered = earliest(used.map((box) => box.orderedAt));
    const when = shipped ?? ordered;
    if (!when) {
      problems.push({
        line: used[0].line,
        reason: `Order ${used[0].order.shown} has no shipped date or order date`,
      });
      continue;
    }
    payload.push({
      ref: `redo:${key}`,
      order_name: used[0].order.shown,
      order_external_id: null,
      carrier: "UPS",
      service: "UPS · Redo",
      requested_service: firstOf(used.map((box) => box.chose)),
      tracking: joinTracking(used.map((box) => box.tracking)),
      boxes: Math.min(99, used.length),
      cost: money(sumCents(used.map((box) => box.rate))),
      list_cost: null,
      // Redo writes the shopper's shipping on every box: it is taken once.
      shipping_paid: money(firstOf(all.map((box) => box.paid))),
      order_created_at: ordered,
      item_count: null,
      dest_region: null,
      dest_country: null,
      scan_verified: null,
      shipped_at: when,
      voided_at: live.length > 0 ? null : when,
    });
  }
  if (boxes.length > payload.length) {
    notes.push(
      `Redo writes one row per box: ${boxes.length} boxes make ${payload.length} order${payload.length === 1 ? "" : "s"}. Each order's label cost is its boxes added up; what the shopper paid for shipping is counted once.`,
    );
  }
  if (skippedVoids > 0) {
    notes.push(
      `${skippedVoids} box${skippedVoids === 1 ? " was" : "es were"} voided in Redo and ${skippedVoids === 1 ? "isn't" : "aren't"} counted.`,
    );
  }
  return { payload, problems, notes };
}

// ---------------------------------------------------------------------------
// The earlier help desk app's labels: a row per label
// ---------------------------------------------------------------------------

type Label = {
  line: number;
  id: string;
  order: { shown: string; key: string } | null;
  orderId: string | null;
  carrier: string;
  service: string;
  tracking: string;
  boxes: number;
  cost: number | null;
  listCost: number | null;
  paid: number | null;
  orderedAt: string | null;
  chose: string | null;
  items: number | null;
  region: string | null;
  country: string | null;
  scanned: boolean | null;
  redo: boolean;
  createdAt: string;
  voidedAt: string | null;
};

function readHelpdesk(rows: CsvRow[], timeZone: string) {
  const problems: Problem[] = [];
  const notes: string[] = [];
  const labels = eachRow(rows, problems, (row): Label => {
    const id = cell(row, "id", 80);
    if (!/^[A-Za-z0-9_.:-]{1,80}$/.test(id)) bad("There's no label id");
    const status = cell(row, "status").toLowerCase();
    if (status !== "" && status !== "purchased" && status !== "voided") {
      bad(`“${status}” isn't a label status we know (purchased or voided)`);
    }
    const createdAt =
      moment(row, "created_at", "created at", timeZone) ?? bad("There's no created_at date");
    const voidedAt =
      status === "voided"
        ? (moment(row, "voided_at", "voided at", timeZone) ?? createdAt)
        : moment(row, "voided_at", "voided at", timeZone);
    const region = cell(row, "dest_state", 10).toUpperCase();
    const country = cell(row, "dest_country", 10).toUpperCase();
    return {
      line: row.line,
      id,
      order: orderName(row.cells.order_name ?? ""),
      orderId: shopOrderId(row.cells.order_id ?? ""),
      carrier: cell(row, "carrier", 60) || "Unknown",
      service: cell(row, "service_name", 80),
      tracking: cell(row, "tracking_numbers", 400),
      boxes: Math.max(1, Math.min(99, wholeNumber(row, "boxes", "boxes") ?? 1)),
      cost: readCents(row.cells.cost ?? "", "cost"),
      listCost: readCents(row.cells.list_cost ?? "", "list cost"),
      paid: readCents(row.cells.shipping_paid ?? "", "shipping paid"),
      orderedAt: moment(row, "order_created_at", "order created at", timeZone),
      chose: cell(row, "requested_service", 120) || null,
      items: wholeNumber(row, "item_count", "item count"),
      region: STATE.test(region) ? region : null,
      country: COUNTRY.test(country) ? country : null,
      scanned: yesNo(row, "scan_verified"),
      redo: cell(row, "source").toLowerCase() === "redo",
      createdAt,
      voidedAt,
    };
  });

  const payload: ShippingImportRow[] = [];
  const seen = new Set<string>();
  // Labels bought through Redo: one row per order, as Redo's own file gives.
  const redoOrders = new Map<string, Label[]>();
  let redoWithoutOrder = 0;
  for (const label of labels) {
    if (label.redo && label.order) {
      redoOrders.set(label.order.key, [...(redoOrders.get(label.order.key) ?? []), label]);
      continue;
    }
    if (label.redo) redoWithoutOrder += 1;
    if (seen.has(label.id)) {
      problems.push({ line: label.line, reason: `Label ${label.id} is in the file twice` });
      continue;
    }
    seen.add(label.id);
    payload.push({
      ref: `helpdesk:${label.id}`,
      order_name: label.order?.shown ?? null,
      order_external_id: label.orderId,
      carrier: label.carrier,
      service: label.service,
      requested_service: label.chose,
      tracking: joinTracking([label.tracking]),
      boxes: label.boxes,
      cost: money(label.cost),
      list_cost: money(label.listCost),
      shipping_paid: money(label.paid),
      order_created_at: label.orderedAt,
      item_count: label.items,
      dest_region: label.region,
      dest_country: label.country,
      scan_verified: label.scanned,
      shipped_at: label.createdAt,
      voided_at: label.voidedAt,
    });
  }
  for (const [key, all] of redoOrders) {
    const live = all.filter((label) => label.voidedAt === null);
    const used = live.length > 0 ? live : all;
    const scans = used.map((label) => label.scanned);
    const shipped = earliest(used.map((label) => label.createdAt))!;
    payload.push({
      ref: `redo:${key}`,
      order_name: used[0].order!.shown,
      order_external_id: firstOf(used.map((label) => label.orderId)),
      carrier: used[0].carrier,
      service: used[0].service,
      requested_service: firstOf(used.map((label) => label.chose)),
      tracking: joinTracking(used.map((label) => label.tracking)),
      boxes: Math.min(
        99,
        used.reduce((sum, label) => sum + label.boxes, 0),
      ),
      cost: money(sumCents(used.map((label) => label.cost))),
      list_cost: used.every((label) => label.listCost !== null)
        ? money(sumCents(used.map((label) => label.listCost)))
        : null,
      // The order's shipping, once, however many labels it took.
      shipping_paid: money(firstOf(used.map((label) => label.paid))),
      order_created_at: earliest(used.map((label) => label.orderedAt)),
      item_count: firstOf(used.map((label) => label.items)),
      dest_region: firstOf(used.map((label) => label.region)),
      dest_country: firstOf(used.map((label) => label.country)),
      scan_verified: scans.includes(false) ? false : scans.includes(null) ? null : true,
      shipped_at: shipped,
      voided_at: live.length > 0 ? null : (earliest(all.map((label) => label.voidedAt)) ?? shipped),
    });
  }
  const voided = labels.filter((label) => label.voidedAt !== null).length;
  if (voided > 0) {
    notes.push(
      `${voided} label${voided === 1 ? " was" : "s were"} voided. ${voided === 1 ? "It's" : "They're"} kept as undone and never count in your margin.`,
    );
  }
  if (redoOrders.size > 0) {
    notes.push(
      `Labels bought through Redo are kept by order, the same way as Redo's own file, so bringing both files in counts each order once.`,
    );
  }
  if (redoWithoutOrder > 0) {
    notes.push(
      `${redoWithoutOrder} Redo label${redoWithoutOrder === 1 ? " has" : "s have"} no order number, so ${redoWithoutOrder === 1 ? "it is" : "they are"} kept on ${redoWithoutOrder === 1 ? "its" : "their"} own.`,
    );
  }
  return { payload, problems, notes };
}

// ---------------------------------------------------------------------------

/** Reads one file in the workspace's timezone. */
export function readShippingImport(text: string, timeZone: string): ShippingImportRead {
  const file = parseCsv(text);
  if (!file.ok) return file;
  const format = guessShippingFormat(file.headers);
  if (!format) {
    return {
      ok: false,
      error:
        "We don't recognise that file. It should be Redo's shipping export (with Order, Tracking Number and Rate columns) or the labels export from your earlier app (with id, order_name, tracking_numbers and cost).",
    };
  }
  if (file.rows.length > MAX_SHIPPING_IMPORT_ROWS) {
    return {
      ok: false,
      error: `That file has ${file.rows.length.toLocaleString("en-US")} rows; ${MAX_SHIPPING_IMPORT_ROWS.toLocaleString("en-US")} is the most at once. Split it and bring the parts in one at a time.`,
    };
  }
  const result =
    format === "redo" ? readRedo(file.rows, timeZone) : readHelpdesk(file.rows, timeZone);
  result.problems.sort((a, b) => a.line - b.line);
  return { ok: true, format, read: file.rows.length, ...result };
}
