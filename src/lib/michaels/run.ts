import {
  allListings,
  listingInventory,
  listingPrices,
  queryOrdersByStatus,
  setInventoryBySellerSku,
  setPriceBySellerSku,
  type MichaelsBatchFailure,
} from "./api";
import { MichaelsApiError, type MichaelsClient } from "./client";
import type { MichaelsSettings } from "./config";
import {
  buildSkuIndex,
  centsText,
  flattenListings,
  matchAll,
  toCents,
  toInt,
  type MatchProblem,
  type MatchRule,
  type MatchSummary,
} from "./mapping";
import { buildOrderResolver, orderPreview, orderRecord, type OrderRecord } from "./orders";
import { runOrderWork, type OrderWorkCounts, type OrderWorkDeps } from "./orders-run";
import { planSends, type LiveFigures, type SendCounts } from "./send";
import { OPEN_ORDER_STATUSES, RECENT_DONE_ORDER_STATUSES, type MichaelsOrder } from "./types";
import { wouldSend, type ItemFacts, type JobCounts, type WouldChange } from "./would-send";

/**
 * One look at Michaels for one workspace. In order: read the whole catalog
 * and match it to the shop's items; work out the stock and prices that would
 * be sent and how they differ from what Michaels shows; when the workspace is
 * live (`send` is given) and the database agrees, read the shop's live counts
 * and send what changed; read recent orders, find them in the shop, and when
 * the workspace has switched order work on (`orderWork`), bring new ones in,
 * confirm them and send tracking back (orders-run.ts). Each part's failure is
 * noted and the others still run, except a key Michaels won't accept, which
 * stops the look.
 *
 * Everything this function can do to the outside world is in `RunDeps`. The
 * writes to Michaels are the stock and price sets (after `send.begin()`, the
 * database's answer) and confirming and marking orders shipped; the one
 * write to the shop is making an order. Each order write waits for the
 * database's own answer first.
 */

export type RunItem = ItemFacts & {
  sku: string | null;
  inventory_item_id?: string | null;
  /** The shop's id for the variant (its number), for making orders. */
  external_id?: string | null;
};

export type ListingRecord = {
  michaels_sku_number: string;
  primary_sku_number: string;
  seller_sku: string | null;
  item_name: string | null;
  listing_status: string | null;
  gtin: string | null;
  stock_item_id: string | null;
  matched_by: MatchRule | null;
  problem: MatchProblem | null;
  problem_detail: string | null;
  /** What Michaels shows now, when this look read it; null leaves what was known. */
  michaels_qty: number | null;
  michaels_price: string | null;
  michaels_updated_at: string | null;
};

export type StoredFigures = {
  michaels_sku_number: string;
  michaels_qty: number | null;
  michaels_price: string | null;
  figures_at: string | null;
  last_qty_sent?: number | null;
  last_qty_sent_at?: string | null;
  last_price_sent?: string | null;
  last_price_sent_at?: string | null;
};

/** One send's outcome, for the database: a value that went, or why it didn't. */
export type SentRecord = {
  seller_sku: string;
  kind: "stock" | "price";
  value: string;
  error: string | null;
};

/** The way out to Michaels, given only to a look for a live workspace. */
export type SendDeps = {
  /** Asks the database whether anything may be sent now; null means yes. */
  begin(): Promise<string | null>;
  /** The shop's live counts and prices, by inventory item id. */
  readLive(inventoryItemIds: string[]): Promise<Map<string, LiveFigures>>;
  record(rows: SentRecord[]): Promise<void>;
};

export type RunDeps = {
  client: MichaelsClient;
  settings: MichaelsSettings;
  now: Date;
  loadItems(): Promise<RunItem[]>;
  loadPairings(): Promise<{ seller_sku: string; stock_item_id: string | null }[]>;
  /** What earlier looks learned about Michaels' own stock and prices. */
  loadFigures(): Promise<StoredFigures[]>;
  recordListings(rows: ListingRecord[], complete: boolean): Promise<void>;
  recordOrders(orders: OrderRecord[]): Promise<void>;
  send?: SendDeps;
  /** The shop and the database for order work; absent when the shop can't be asked. */
  orderWork?: Omit<OrderWorkDeps, "client" | "settings" | "now">;
};

export type RunCounts = {
  listings: (MatchSummary & { pages: number; complete: boolean; figure_reads: number }) | null;
  stock: JobCounts | null;
  prices: JobCounts | null;
  changes: number;
  more_changes: boolean;
  /** What a live look sent. Null when it didn't try (watching, or nothing read). */
  sent?: {
    blocked: string | null;
    stock: SendCounts | null;
    prices: SendCounts | null;
  } | null;
  orders: {
    seen: number;
    by_status: Record<string, number>;
    would_create: number;
    need_pairing: number;
    first_page: 0 | 1 | null;
    shape: string;
  } | null;
  /** What the order work did: linked, brought in, confirmed, tracking sent. */
  orders_in?: OrderWorkCounts | null;
  job_errors: Record<string, string>;
};

export type RunOutcome = {
  status: "done" | "failed";
  counts: RunCounts;
  changes: WouldChange[];
  error: string | null;
  /** Michaels said the key itself is no good. */
  keyRejected: boolean;
};

/** Listings whose Michaels figures weren't in the catalog read are asked about a few at a time. */
export const FIGURE_READS_PER_RUN = 25;
const ORDER_LOOKBACK_MS = 30 * 24 * 60 * 60 * 1000;
const RECENT_DONE_LOOKBACK_MS = 7 * 24 * 60 * 60 * 1000;

const KEY_REJECTED =
  "Michaels didn't accept the API key. It may have run out: keys last 90 days. Make a new one in the Michaels Developer Account Center and connect again with it.";

export async function runMichaelsWatch(deps: RunDeps): Promise<RunOutcome> {
  const { client, settings, now } = deps;
  const counts: RunCounts = {
    listings: null,
    stock: null,
    prices: null,
    changes: 0,
    more_changes: false,
    sent: null,
    orders: null,
    job_errors: {},
  };
  let changes: WouldChange[] = [];
  let fatal: string | null = null;
  let keyRejected = false;

  const job = async <T>(name: string, fn: () => Promise<T>): Promise<T | undefined> => {
    if (fatal) return undefined;
    try {
      return await fn();
    } catch (e) {
      if (e instanceof MichaelsApiError && e.isAuthError && !e.isPermissionError) {
        fatal = KEY_REJECTED;
        keyRejected = true;
      }
      counts.job_errors[name] =
        e instanceof MichaelsApiError && e.isPermissionError
          ? "This API key isn't allowed to read this part of Michaels. Give it Read Only access in the Michaels Developer Account Center."
          : e instanceof Error
            ? e.message.slice(0, 300)
            : "It didn't work";
      return undefined;
    }
  };

  const items = (await job("items", () => deps.loadItems())) ?? [];
  const itemsById = new Map(items.map((item) => [item.id, item]));
  let matchedListings: ListingRecord[] = [];
  let fetchedOrders: MichaelsOrder[] = [];
  let knownFigures = new Map<string, StoredFigures>();

  await job("listings", async () => {
    const [pairings, stored, catalog] = [
      await deps.loadPairings(),
      await deps.loadFigures(),
      await allListings(client),
    ];
    const { rows, summary } = matchAll(
      flattenListings(catalog.listings),
      buildSkuIndex(items, pairings),
    );

    // Michaels' own stock and price: from the catalog read when it says, else
    // asked for directly, a few listings a look, the longest-unknown first.
    const fresh = new Map<string, { qty: number | null; price: string | null }>();
    for (const row of rows) {
      fresh.set(row.michaelsSkuNumber, { qty: row.michaelsQty, price: row.michaelsPrice });
    }
    const known = new Map(stored.map((f) => [f.michaels_sku_number, f]));
    knownFigures = known;
    const wantQty = settings.jobs.stock;
    const wantPrice = settings.jobs.prices;
    const lacking = new Map<string, number>();
    for (const row of rows) {
      if (!row.match.itemId) continue;
      const f = fresh.get(row.michaelsSkuNumber)!;
      if ((wantQty && f.qty === null) || (wantPrice && f.price === null)) {
        const at = Date.parse(known.get(row.michaelsSkuNumber)?.figures_at ?? "") || 0;
        lacking.set(
          row.michaelsPrimarySku,
          Math.min(lacking.get(row.michaelsPrimarySku) ?? at, at),
        );
      }
    }
    const toAsk = [...lacking.entries()]
      .sort((a, b) => a[1] - b[1])
      .slice(0, FIGURE_READS_PER_RUN)
      .map(([primary]) => primary);
    let figureReads = 0;
    for (const primary of toAsk) {
      if (wantQty) {
        const reply = await listingInventory(client, primary);
        figureReads += 1;
        for (const s of reply?.skuInventories ?? []) {
          const f = fresh.get(String(s.skuNumber));
          if (f && s.availableQuantity !== null && s.availableQuantity !== undefined) {
            f.qty = toInt(s.availableQuantity);
          }
        }
      }
      if (wantPrice) {
        const reply = await listingPrices(client, primary);
        figureReads += 1;
        for (const s of reply?.skuPrices ?? []) {
          const f = fresh.get(String(s.skuNumber));
          const cents = toCents(s.price);
          if (f && cents !== null && cents >= 0) f.price = centsText(cents);
        }
      }
    }

    const records: ListingRecord[] = rows.map((row) => {
      const f = fresh.get(row.michaelsSkuNumber)!;
      return {
        michaels_sku_number: row.michaelsSkuNumber,
        primary_sku_number: row.michaelsPrimarySku,
        seller_sku: row.sellerSku,
        item_name: row.itemName,
        listing_status: row.listingStatus,
        gtin: row.gtin,
        stock_item_id: row.match.itemId,
        matched_by: row.match.itemId !== null ? row.match.rule : null,
        problem: row.match.itemId !== null ? null : row.match.problem,
        problem_detail: row.match.itemId !== null ? null : row.match.detail,
        michaels_qty: f.qty,
        michaels_price: f.price,
        michaels_updated_at: row.updatedAt?.toISOString() ?? null,
      };
    });
    await deps.recordListings(records, catalog.complete);
    counts.listings = {
      ...summary,
      pages: catalog.pages,
      complete: catalog.complete,
      figure_reads: figureReads,
    };
    matchedListings = records;

    if (settings.jobs.stock || settings.jobs.prices) {
      const result = wouldSend(
        records.map((r) => ({
          sellerSku: r.seller_sku,
          michaelsSkuNumber: r.michaels_sku_number,
          listingStatus: r.listing_status,
          itemId: r.stock_item_id,
          // This look's figure, else what an earlier look learned.
          michaelsQty: r.michaels_qty ?? known.get(r.michaels_sku_number)?.michaels_qty ?? null,
          michaelsPrice:
            r.michaels_price ?? known.get(r.michaels_sku_number)?.michaels_price ?? null,
        })),
        itemsById,
        settings,
      );
      changes = result.changes;
      counts.stock = result.stock;
      counts.prices = result.prices;
      counts.changes = result.changes.length;
      counts.more_changes = result.more;
    }
  });

  if (deps.send && counts.listings && (settings.jobs.stock || settings.jobs.prices)) {
    const send = deps.send;
    await job("send", async () => {
      const blocked = await send.begin();
      counts.sent = { blocked, stock: null, prices: null };
      if (blocked !== null) return;
      const live = await send.readLive(
        items.map((i) => i.inventory_item_id ?? "").filter((id) => id !== ""),
      );
      const byItem = new Map<string, LiveFigures>();
      for (const item of items) {
        const figures = item.inventory_item_id ? live.get(item.inventory_item_id) : undefined;
        if (figures) byItem.set(item.id, figures);
      }
      const plan = planSends(
        matchedListings.map((r) => {
          const k = knownFigures.get(r.michaels_sku_number);
          return {
            sellerSku: r.seller_sku,
            listingStatus: r.listing_status,
            itemId: r.stock_item_id,
            michaelsQty: r.michaels_qty ?? k?.michaels_qty ?? null,
            michaelsPrice: r.michaels_price ?? k?.michaels_price ?? null,
            lastQtySent: k?.last_qty_sent ?? null,
            lastQtySentAt: k?.last_qty_sent_at ?? null,
            lastPriceSent: k?.last_price_sent ?? null,
            lastPriceSentAt: k?.last_price_sent_at ?? null,
          };
        }),
        byItem,
        settings,
        now,
      );
      counts.sent = { blocked: null, stock: plan.counts.stock, prices: plan.counts.prices };
      const words = (f: MichaelsBatchFailure) =>
        `${f.errorCode ?? "refused"}${f.errorMessage ? `: ${f.errorMessage}` : ""}`.slice(0, 300);
      const records: SentRecord[] = [];
      const problems: string[] = [];
      const go = async <T extends { sellerSkuNumber: string }>(
        kind: "stock" | "price",
        rows: T[],
        value: (row: T) => string,
        call: (rows: T[]) => Promise<MichaelsBatchFailure[]>,
        tally: SendCounts | null,
      ) => {
        if (!tally || rows.length === 0) return;
        try {
          const failed = new Map(
            (await call(rows)).map((f) => [f.sellerSkuNumber ?? "", words(f)]),
          );
          for (const row of rows) {
            const error = failed.get(row.sellerSkuNumber) ?? null;
            records.push({ seller_sku: row.sellerSkuNumber, kind, value: value(row), error });
            if (error) tally.failed += 1;
            else tally.sent += 1;
          }
        } catch (e) {
          if (e instanceof MichaelsApiError && e.isPermissionError) {
            problems.push(
              `This API key isn't allowed to change ${kind === "stock" ? "stock" : "prices"} on Michaels. Give it Full Access to ${kind === "stock" ? "Inventory" : "Price"} in the Michaels Developer Account Center.`,
            );
          } else {
            if (e instanceof MichaelsApiError && e.isAuthError) throw e;
            problems.push(e instanceof Error ? e.message.slice(0, 300) : "It didn't go");
          }
          // Anything not answered for counts as failed; what went before stays recorded.
          tally.failed += rows.length - tally.sent;
        }
      };
      await go(
        "stock",
        plan.stock,
        (r) => String(r.availableQuantity),
        (rows) => setInventoryBySellerSku(client, rows),
        plan.counts.stock,
      );
      await go(
        "price",
        plan.prices,
        (r) => r.price,
        (rows) => setPriceBySellerSku(client, rows),
        plan.counts.prices,
      );
      if (records.length > 0) await send.record(records);
      if (problems.length > 0) throw new Error(problems.join(" "));
    });
  }

  if (settings.jobs.orders) {
    await job("orders", async () => {
      const open = await queryOrdersByStatus(
        client,
        OPEN_ORDER_STATUSES,
        new Date(now.getTime() - ORDER_LOOKBACK_MS),
        now,
      );
      const done = await queryOrdersByStatus(
        client,
        RECENT_DONE_ORDER_STATUSES,
        new Date(now.getTime() - RECENT_DONE_LOOKBACK_MS),
        now,
      );
      const byNumber = new Map<string, OrderRecord>();
      for (const o of [...done.orders, ...open.orders]) {
        const record = orderRecord(o);
        if (record) byNumber.set(record.order_number, record);
      }
      const records = [...byNumber.values()];
      await deps.recordOrders(records);
      fetchedOrders = [...done.orders, ...open.orders].filter((o) =>
        byNumber.has(String(o.orderNumber)),
      );
      const resolve = buildOrderResolver(matchedListings, items);
      const openStatuses = new Set<string>(OPEN_ORDER_STATUSES);
      const openRecords = records.filter((r) => openStatuses.has(r.status));
      const previews = openRecords.map((r) => orderPreview(r, resolve));
      counts.orders = {
        seen: records.length,
        by_status: { ...open.byStatus, ...done.byStatus },
        would_create: previews.filter((p) => p.wouldCreate).length,
        need_pairing: previews.filter((p) => !p.wouldCreate).length,
        first_page: open.firstPage ?? done.firstPage,
        shape: (open.shape || done.shape).slice(0, 200),
      };
      // Michaels sent a list we couldn't read as orders: say so loudly rather
      // than quietly seeing "no orders".
      const sample = open.orders.length ? "" : open.shape;
      if (/array\([1-9]/.test(sample)) {
        throw new Error(
          `Michaels sent orders in a shape the connector couldn't read (${sample.slice(0, 120)}).`,
        );
      }
    });
  }

  if (deps.orderWork && fetchedOrders.length > 0) {
    const work = deps.orderWork;
    await job("orders_in", async () => {
      const resolveItem = buildOrderResolver(matchedListings, items);
      const variantFor = (sellerSku: string | null, skuNumber: string | null) => {
        const external = itemsById.get(resolveItem(sellerSku, skuNumber) ?? "")?.external_id;
        return external ? `gid://shopify/ProductVariant/${external}` : null;
      };
      const shopSkuFor = (sellerSku: string | null, skuNumber: string | null) =>
        itemsById.get(resolveItem(sellerSku, skuNumber) ?? "")?.sku ?? null;
      // Each order once, its latest view.
      const unique = new Map(fetchedOrders.map((o) => [String(o.orderNumber), o]));
      const result = await runOrderWork(
        { ...work, client, settings, now },
        [...unique.values()],
        variantFor,
        shopSkuFor,
      );
      counts.orders_in = result.counts;
      if (result.problems.length > 0) throw new Error(result.problems.join(" "));
    });
  }

  const errors = Object.entries(counts.job_errors);
  const error = fatal ?? (errors.length ? errors.map(([k, v]) => `${k}: ${v}`).join("; ") : null);
  return {
    status: error ? "failed" : "done",
    counts,
    changes,
    error: error ? error.slice(0, 1000) : null,
    keyRejected,
  };
}
