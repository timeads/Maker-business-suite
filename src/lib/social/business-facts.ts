import { zoneLabel } from "../bookings/slots";
import { inert } from "./style-notes";

/**
 * What is going on at the business, for Claude's drafts ("business-aware
 * drafts"): coming classes with places left (Bookings), what people bought
 * most lately (the shop's orders) and items back in stock (Stock). Read
 * fresh each time, never stored, and handed to the prompt as material.
 * No price, cost, count of places or stock level is ever handed over: a
 * class is open, has "a few places left" or is full (and then left out).
 * Every word comes from the business's own records; never a word in code.
 */

export type ClassFact = {
  name: string;
  startsAt: string;
  location: string;
  places: "open" | "few" | "full";
};

export type BusinessFacts = {
  classes: ClassFact[];
  /** Product names, most bought first, over the last 30 days. */
  sellers: string[];
  /** Items that ran out in the last two weeks and are back now. */
  backInStock: string[];
};

export const EMPTY_FACTS: BusinessFacts = { classes: [], sellers: [], backInStock: [] };

/** At or under this many places left, a class has "a few places left". */
export const FEW_PLACES = 3;
/** A class is worth a mention from a day after the post until this many days after. */
export const CLASS_REACH_DAYS = 35;
/** "Back in stock" is only news for a post going out within this many days of drafting. */
export const FRESH_DAYS = 10;
export const SALES_DAYS = 30;
export const STOCK_LOOKBACK_DAYS = 14;
/** How far ahead classes are read (a month's run drafts the month ahead). */
export const READ_AHEAD_DAYS = 75;

const DAY = 86_400_000;

/** Places in words, from what is taken and the date's own limit. */
export function placesOf(
  taken: number,
  capacity: number,
  sharesRoom: boolean,
): ClassFact["places"] {
  const left = capacity - taken;
  if (left <= 0) return "full";
  // A shared room can be fuller than the date's own count says: never claim "a few".
  if (!sharesRoom && left <= FEW_PLACES) return "few";
  return "open";
}

/** "Sat, Jan 10, 2:00 PM ET" on the workspace's clocks. */
export function classWhen(startsAt: string, timeZone: string): string {
  const when = new Date(startsAt);
  const words = new Intl.DateTimeFormat("en-US", {
    timeZone,
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(when);
  return `${words} ${zoneLabel(timeZone, when)}`;
}

/**
 * The facts that fit one post going out at `at`: classes from a day after it
 * to five weeks on (full ones left out), best sellers, and what is back in
 * stock only when the post is soon. `turn` picks which one to suggest, so a
 * month of drafts doesn't all mention the same thing. "" when there is none.
 */
export function factsForPost(
  facts: BusinessFacts,
  at: Date | string,
  now: Date,
  turn: number,
  timeZone: string,
): string {
  const time = new Date(at).getTime();
  if (!Number.isFinite(time)) return "";
  const classes = facts.classes
    .filter((c) => c.places !== "full")
    .filter((c) => {
      const starts = new Date(c.startsAt).getTime();
      return starts >= time + DAY && starts <= time + CLASS_REACH_DAYS * DAY;
    })
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt))
    .slice(0, 5);
  const fresh = time - now.getTime() <= FRESH_DAYS * DAY;
  const back = fresh ? facts.backInStock.slice(0, 4) : [];
  const sellers = facts.sellers.slice(0, 5);
  if (classes.length + back.length + sellers.length === 0) return "";

  const classLine = (c: ClassFact) =>
    `${inert(c.name)}, ${classWhen(c.startsAt, timeZone)}${c.location ? `, at ${inert(c.location)}` : ""}${c.places === "few" ? " (a few places left)" : ""}`;
  // One class per workshop name is enough to suggest; the next date of each.
  const seen = new Set<string>();
  const candidates = [
    ...classes
      .filter((c) => (seen.has(c.name) ? false : (seen.add(c.name), true)))
      .map((c) => `the class ${classLine(c)}`),
    ...back.map((name) => `${inert(name)} being back in stock`),
    ...sellers.slice(0, 3).map((name) => `${inert(name)}, one of the things people are buying`),
  ];
  const suggested =
    candidates[((turn % candidates.length) + candidates.length) % candidates.length];

  const lines = ["<business_now>"];
  if (classes.length)
    lines.push("Coming classes people can book:", ...classes.map((c) => `- ${classLine(c)}`));
  if (back.length) lines.push("Back in stock:", ...back.map((name) => `- ${inert(name)}`));
  if (sellers.length)
    lines.push(
      "What people have bought most in the last month:",
      ...sellers.map((name) => `- ${inert(name)}`),
    );
  lines.push(
    `If one of these fits this post, the one to mention is ${suggested}.`,
    "</business_now>",
  );
  return lines.join("\n");
}

/** How these facts may be used, for the system prompts. */
export const BUSINESS_RULE = `If <business_now> is provided, it says what is going on at the business: coming classes, items back in stock and what people buy most. Mention at most one of them, and only where it fits the topic or the photos naturally; often none will, and then leave them out. Never mention a class's price or how many places are left beyond "a few places left" where it says so, and never promise anything about stock beyond "back in stock". When you mention a class, give its day and time as written.`;

type Query = PromiseLike<{ data: unknown; error: unknown }> & {
  eq(column: string, value: unknown): Query;
  is(column: string, value: null): Query;
  gte(column: string, value: string): Query;
  lt(column: string, value: string): Query;
  lte(column: string, value: string): Query;
  not(column: string, op: string, value: unknown): Query;
  in(column: string, values: unknown[]): Query;
  gt(column: string, value: unknown): Query;
  order(column: string, options?: { ascending?: boolean }): Query;
  limit(n: number): Query;
};
/**
 * Whose posts may mention them. Classes, stock and sales are the workspace's,
 * and nothing says which brand they belong to, so only the main brand is told.
 */
export const tellsBusinessFacts = (brand: { is_default: boolean } | null) =>
  !brand || brand.is_default;

/** A read already narrowed to one workspace: `withTenant`'s `select`, or the member's own. */
export type TenantSelect = (table: string, columns: string) => Query;

const rows = <T>(data: unknown) => (Array.isArray(data) ? (data as T[]) : []);

/**
 * Reads the facts. Each part is allowed to fail on its own (and a person
 * without Bookings or Stock simply reads none of it under their own access);
 * `open` says which tools the workspace has, for the worker's reads.
 */
export async function loadBusinessFacts(
  select: TenantSelect,
  open: { bookings: boolean; stock: boolean; sales: boolean },
  now: Date = new Date(),
): Promise<BusinessFacts> {
  const iso = (ms: number) => new Date(ms).toISOString();
  const [classes, sellers, backInStock] = await Promise.all([
    open.bookings ? readClasses(select, now, iso).catch(() => []) : [],
    open.sales ? readSellers(select, now, iso).catch(() => []) : [],
    open.stock ? readBackInStock(select, now).catch(() => []) : [],
  ]);
  return { classes, sellers, backInStock };
}

async function readClasses(
  select: TenantSelect,
  now: Date,
  iso: (ms: number) => string,
): Promise<ClassFact[]> {
  const { data, error } = await select(
    "sessions",
    "starts_at, capacity, seat_group_id, services!inner(name, location, active), bookings(seats, status)",
  )
    .is("cancelled_at", null)
    .eq("private", false)
    .eq("bookings_closed", false)
    .eq("services.active", true)
    .gte("starts_at", iso(now.getTime() + DAY))
    .lt("starts_at", iso(now.getTime() + READ_AHEAD_DAYS * DAY))
    .limit(300);
  if (error) return [];
  return rows<{
    starts_at: string;
    capacity: number;
    seat_group_id: string | null;
    services: { name: string; location: string | null } | null;
    bookings: { seats: number; status: string }[] | null;
  }>(data)
    .filter((s) => s.services?.name)
    .map((s) => {
      const taken = (s.bookings ?? [])
        .filter((b) => b.status === "confirmed" || b.status === "pending_payment")
        .reduce((n, b) => n + Number(b.seats || 0), 0);
      return {
        name: String(s.services!.name).slice(0, 120),
        startsAt: s.starts_at,
        location: String(s.services!.location ?? "").slice(0, 120),
        places: placesOf(taken, Number(s.capacity || 0), Boolean(s.seat_group_id)),
      };
    });
}

async function readSellers(
  select: TenantSelect,
  now: Date,
  iso: (ms: number) => string,
): Promise<string[]> {
  const { data, error } = await select(
    "order_lines",
    "title, quantity, session_ref, orders!inner(processed_at, cancelled_at, is_test)",
  )
    .gte("orders.processed_at", iso(now.getTime() - SALES_DAYS * DAY))
    .is("orders.cancelled_at", null)
    .eq("orders.is_test", false)
    .limit(5000);
  if (error) return [];
  return topSellers(
    rows<{ title: string | null; quantity: number; session_ref: string | null }>(data),
  );
}

/** Product names by units bought, most first; class tickets left out (they are classes). */
export function topSellers(
  lines: { title: string | null; quantity: number; session_ref: string | null }[],
  count = 5,
): string[] {
  const units = new Map<string, number>();
  for (const line of lines) {
    const title = String(line.title ?? "").trim();
    if (!title || line.session_ref) continue;
    units.set(title, (units.get(title) ?? 0) + Math.max(0, Number(line.quantity) || 0));
  }
  return [...units.entries()]
    .filter(([, n]) => n > 0)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, count)
    .map(([title]) => title.slice(0, 120));
}

async function readBackInStock(select: TenantSelect, now: Date): Promise<string[]> {
  const since = new Date(now.getTime() - STOCK_LOOKBACK_DAYS * DAY).toISOString().slice(0, 10);
  const { data: empty, error } = await select("stock_daily_counts", "stock_item_id")
    .gte("day", since)
    .lte("on_hand", "0")
    .limit(2000);
  if (error) return [];
  const ids = [...new Set(rows<{ stock_item_id: string }>(empty).map((r) => r.stock_item_id))];
  if (ids.length === 0) return [];
  const { data: items, error: itemsError } = await select(
    "stock_items",
    "title, on_hand, hidden, tracked, product_status",
  )
    .in("id", ids.slice(0, 300))
    .gt("on_hand", 0)
    .eq("hidden", false)
    .limit(300);
  if (itemsError) return [];
  const names = rows<{
    title: string | null;
    tracked: boolean | null;
    product_status: string | null;
  }>(items)
    .filter((i) => i.tracked !== false && (i.product_status ?? "active").toLowerCase() === "active")
    .map((i) => String(i.title ?? "").trim())
    .filter(Boolean);
  return [...new Set(names)].slice(0, 6).map((n) => n.slice(0, 120));
}
