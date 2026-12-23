import type { SupabaseClient } from "@supabase/supabase-js";
import { localDay } from "../bookings/slots";
import { getProviderToken, type TokenDeps } from "../connections/tokens";
import { ReconnectRequiredError } from "../connections/types";
import { postAlert } from "../messages/alerts";
import { featureOpen } from "../module-access";
import { withTenant, type TenantScope } from "../supabase/admin";
import { getMichaelsAccess } from "./access";
import { runAlerts } from "./alerts";
import { michaelsClientFor, type MichaelsClient } from "./client";
import { MICHAELS_MODULE, MICHAELS_SETTINGS_KEY, parseMichaelsSettings, sendsNow } from "./config";
import { keyExpiry } from "./mapping";
import type { OrderDb, OrderShop, StoredOrder } from "./orders-run";
import type { LiveFigures } from "./send";
import { canReadLiveStock, readLiveStock } from "./shop-live";
import { canCreateShopCustomers, canReadShopOrders, createShopOrders } from "./shop-orders";
import {
  runMichaelsWatch,
  type RunDeps,
  type RunItem,
  type RunOutcome,
  type SendDeps,
  type StoredFigures,
} from "./run";

/**
 * The worker's side of a look at Michaels: everything `runMichaelsWatch`
 * needs, read and written for one named workspace. Tenant data is only ever
 * touched through `withTenant` or a function that names the workspace.
 */

export type ClaimedLook = { id: string; tenant_id: string; source: string };

const PAGE = 1000;

/** Every row of a tenant-scoped query, a page at a time (the API hands back 1,000 at most). */
async function all<T>(
  scope: TenantScope,
  table: string,
  columns: string,
  limit = 60_000,
): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; from < limit; from += PAGE) {
    const { data, error } = await scope
      .select(table, columns)
      .order("id")
      .range(from, from + PAGE - 1);
    if (error) throw new Error(`Could not read ${table}: ${error.message}`);
    const batch = (data ?? []) as T[];
    rows.push(...batch);
    if (batch.length < PAGE) break;
  }
  return rows;
}

type ItemRow = {
  id: string;
  title: string;
  variant_title: string | null;
  sku: string | null;
  on_hand: number;
  tracked: boolean;
  price: number | null;
  inventory_item_id: string | null;
  external_id: string | null;
};

const chunks = <T>(rows: T[], size: number): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < rows.length; i += size) out.push(rows.slice(i, i + size));
  return out;
};

export type LookDeps = {
  admin: SupabaseClient;
  tokenDeps: TokenDeps;
  /** For tests: the client to read Michaels with, instead of the workspace's own. */
  clientFor?: (tenantId: string) => Promise<MichaelsClient>;
  /** For tests: the shop's live figures, instead of asking the shop. */
  readLive?: (tenantId: string, inventoryItemIds: string[]) => Promise<Map<string, LiveFigures>>;
  /** For tests: the shop's orders, instead of asking the shop. Null: no shop. */
  orderShop?: (tenantId: string) => Promise<OrderShop | null>;
  now?: () => Date;
};

/** Runs one claimed look to its end and closes it. Never throws. */
export async function runClaimedLook(look: ClaimedLook, deps: LookDeps): Promise<string> {
  const { admin } = deps;
  const now = (deps.now ?? (() => new Date()))();
  const rpc = async <T>(fn: string, args: Record<string, unknown>): Promise<T> => {
    const { data, error } = await admin.rpc(fn, args);
    if (error) throw new Error(`${fn} failed: ${error.message}`);
    return data as T;
  };
  const finish = (outcome: Pick<RunOutcome, "status" | "counts" | "changes" | "error">) =>
    rpc<{ send_blocked: string; failed_in_row: number }>("finish_michaels_run", {
      p_run_id: look.id,
      p_status: outcome.status,
      p_counts: outcome.counts,
      p_changes: outcome.changes,
      p_error: outcome.error,
    });
  const emptyCounts = (): RunOutcome["counts"] => ({
    listings: null,
    stock: null,
    prices: null,
    changes: 0,
    more_changes: false,
    orders: null,
    job_errors: {},
  });

  let outcome: RunOutcome;
  let connectionId = "";
  let keyCreatedOn: string | null = null;
  let timezone = "America/New_York";
  try {
    if (!(await featureOpen(look.tenant_id, "michaels", admin))) {
      throw new LookStopped("Stock isn't part of this workspace's plan right now.");
    }
    const { settings, connection } = await withTenant(
      look.tenant_id,
      async (scope) => {
        const [{ data: config }, { data: conn }] = await Promise.all([
          scope
            .select("configs", "body")
            .eq("module", MICHAELS_MODULE)
            .eq("key", MICHAELS_SETTINGS_KEY)
            .maybeSingle(),
          scope.select("connections", "id, metadata").eq("provider", "michaels").maybeSingle(),
        ]);
        return {
          settings: parseMichaelsSettings((config as { body?: unknown } | null)?.body),
          connection: conn as { id: string; metadata: Record<string, unknown> | null } | null,
        };
      },
      admin,
    );
    if (!settings.enabled) throw new LookStopped("Michaels is switched off in its settings.");
    connectionId = connection?.id ?? "";
    const created = connection?.metadata?.key_created_on;
    keyCreatedOn = typeof created === "string" ? created : null;
    const { data: tenants } = await admin
      .from("tenants")
      .select("timezone")
      .eq("id", look.tenant_id);
    timezone = (tenants as { timezone: string }[] | null)?.[0]?.timezone ?? timezone;

    const client = deps.clientFor
      ? await deps.clientFor(look.tenant_id)
      : michaelsClientFor(await getMichaelsAccess(look.tenant_id, deps.tokenDeps));

    const runDeps: RunDeps = {
      client,
      settings,
      now,
      loadItems: () =>
        withTenant(
          look.tenant_id,
          async (scope) =>
            (
              await all<ItemRow>(
                scope,
                "stock_items",
                "id, title, variant_title, sku, on_hand, tracked, price, inventory_item_id, external_id",
              )
            ).map((row): RunItem => ({
              inventory_item_id: row.inventory_item_id,
              external_id: row.external_id,
              id: row.id,
              name: row.variant_title ? `${row.title} (${row.variant_title})` : row.title,
              sku: row.sku,
              on_hand: row.on_hand,
              tracked: row.tracked,
              price: row.price,
            })),
          admin,
        ),
      loadPairings: () =>
        withTenant(
          look.tenant_id,
          (scope) =>
            all<{ seller_sku: string; stock_item_id: string | null }>(
              scope,
              "michaels_pairings",
              "seller_sku, stock_item_id",
            ),
          admin,
        ),
      loadFigures: () =>
        withTenant(
          look.tenant_id,
          async (scope) =>
            (
              await all<{
                michaels_sku_number: string;
                michaels_qty: number | null;
                michaels_price: number | null;
                figures_at: string | null;
                last_qty_sent: number | null;
                last_qty_sent_at: string | null;
                last_price_sent: number | null;
                last_price_sent_at: string | null;
              }>(
                scope,
                "michaels_listings",
                "michaels_sku_number, michaels_qty, michaels_price, figures_at, last_qty_sent, last_qty_sent_at, last_price_sent, last_price_sent_at",
              )
            ).map((row): StoredFigures => ({
              ...row,
              michaels_price: row.michaels_price === null ? null : String(row.michaels_price),
              last_price_sent: row.last_price_sent === null ? null : String(row.last_price_sent),
            })),
          admin,
        ),
      async recordListings(rows, complete) {
        for (const batch of chunks(rows, 500)) {
          await rpc("record_michaels_listings", {
            p_tenant_id: look.tenant_id,
            p_run_id: look.id,
            p_rows: batch,
          });
        }
        // Only a whole read of the catalog can say a listing is gone.
        if (complete) {
          await rpc("prune_michaels_listings", { p_tenant_id: look.tenant_id, p_run_id: look.id });
        }
      },
      async recordOrders(orders) {
        for (const batch of chunks(orders, 200)) {
          await rpc("record_michaels_orders", {
            p_tenant_id: look.tenant_id,
            p_run_id: look.id,
            p_orders: batch,
          });
        }
      },
    };
    if (sendsNow(settings, now)) runDeps.send = sendDeps(look, deps, rpc);
    if (settings.jobs.orders) {
      const shop = await orderShop(look, deps);
      runDeps.orderWork = {
        timeZone: timezone,
        shop: shop.shop,
        noShop: shop.why,
        db: orderDb(look, deps, rpc),
      };
    }
    outcome = await runMichaelsWatch(runDeps);
  } catch (err) {
    // Only words written for people go on the run; anything else stays in the log.
    const said =
      err instanceof LookStopped
        ? err.message
        : err instanceof ReconnectRequiredError
          ? "Your Michaels connection needs reconnecting, under Connections."
          : "Something went wrong on our side. We'll try again at the next look.";
    console.error(
      `michaels look ${look.id} stopped: ${err instanceof Error ? err.message : String(err)}`,
    );
    outcome = {
      status: "failed",
      counts: emptyCounts(),
      changes: [],
      error: said,
      keyRejected: false,
    };
  }

  if (outcome.error) {
    // The run's own words (written for people, no secrets), so the log says why.
    console.error(`michaels look ${look.id}: ${outcome.error}`);
  }
  let closed: { send_blocked: string; failed_in_row: number };
  try {
    closed = await finish(outcome);
  } catch (err) {
    console.error(
      `could not close michaels look ${look.id}: ${err instanceof Error ? err.message : String(err)}`,
    );
    return "unclosed";
  }

  try {
    if (outcome.keyRejected && connectionId) {
      // The key is no good: the connection says so, and the page asks for a new one.
      await rpc("mark_connection", {
        p_connection_id: connectionId,
        p_status: "needs_reconnect",
        p_error: "Michaels didn't accept the API key",
      });
    }
    const today = localDay(now, timezone);
    const alerts = runAlerts({
      key: keyExpiry(keyCreatedOn, today),
      keyRejected: outcome.keyRejected,
      connectionId,
      blocked: closed.send_blocked === "unmatched",
      unmatched: outcome.counts.listings?.unmatched ?? 0,
      skus: outcome.counts.listings?.skus ?? 0,
      failedInRow: closed.failed_in_row,
      error: outcome.error,
      month: today.slice(0, 7),
    });
    for (const alert of alerts) {
      const fresh = await rpc<boolean>("note_michaels_alert", {
        p_tenant_id: look.tenant_id,
        p_key: alert.key,
      });
      if (fresh === true)
        await postAlert(admin, look.tenant_id, "stock", alert.text, null, { urgent: true });
    }
  } catch (err) {
    console.error(
      `michaels look ${look.id} heads-ups: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  return outcome.status;
}

/**
 * The way out for a live workspace. The database says first whether anything
 * may go (`begin_michaels_send`); the shop's counts are read live, read-only.
 */
function sendDeps(
  look: ClaimedLook,
  deps: LookDeps,
  rpc: <T>(fn: string, args: Record<string, unknown>) => Promise<T>,
): SendDeps {
  return {
    begin: () =>
      rpc<string | null>("begin_michaels_send", { p_tenant_id: look.tenant_id, p_run_id: look.id }),
    async readLive(ids) {
      if (deps.readLive) return deps.readLive(look.tenant_id, ids);
      const scopes = await withTenant(
        look.tenant_id,
        async (scope) => {
          const { data } = await scope
            .select("connections", "scopes")
            .eq("provider", "shopify")
            .maybeSingle();
          return (data as { scopes?: unknown } | null)?.scopes ?? null;
        },
        deps.admin,
      );
      if (!canReadLiveStock(scopes)) {
        throw new Error(
          "Your shop hasn't let us read its stock counts by location, so nothing was sent. Reconnect your shop under Connections to give that permission.",
        );
      }
      const stored = await getProviderToken(look.tenant_id, "shopify", deps.tokenDeps);
      return readLiveStock(stored.externalAccountId, stored.token, ids);
    },
    async record(rows) {
      for (const batch of chunks(rows, 2000)) {
        await rpc("record_michaels_sends", {
          p_tenant_id: look.tenant_id,
          p_run_id: look.id,
          p_rows: batch,
        });
      }
    },
  };
}

/**
 * The shop, for order work: finding orders needs read_orders, making them
 * write_orders (the database checks that too), and a customer record for the
 * buyer's name write_customers (left out without it).
 */
async function orderShop(
  look: ClaimedLook,
  deps: LookDeps,
): Promise<{ shop: OrderShop | null; why?: string }> {
  if (deps.orderShop) {
    const shop = await deps.orderShop(look.tenant_id);
    return shop ? { shop } : { shop: null, why: "Your shop isn't connected." };
  }
  const conn = await withTenant(
    look.tenant_id,
    async (scope) => {
      const { data } = await scope
        .select("connections", "scopes, status")
        .eq("provider", "shopify")
        .maybeSingle();
      return data as { scopes?: unknown; status?: string } | null;
    },
    deps.admin,
  );
  if (!conn || conn.status !== "active") {
    return { shop: null, why: "Your shop isn't connected, so Michaels orders can't go into it." };
  }
  if (!canReadShopOrders(conn.scopes)) {
    return {
      shop: null,
      why: "Your shop hasn't let us read its orders, so we can't tell which Michaels orders are in it.",
    };
  }
  let stored: Awaited<ReturnType<typeof getProviderToken>> | null = null;
  const token = async () =>
    (stored ??= await getProviderToken(look.tenant_id, "shopify", deps.tokenDeps));
  const api = createShopOrders();
  const shop: OrderShop = {
    search: async (n) => {
      const t = await token();
      return api.search(t.externalAccountId, t.token, n);
    },
    create: async (order, options) => {
      const t = await token();
      return api.create(t.externalAccountId, t.token, order, options);
    },
    fulfilments: async (id) => {
      const t = await token();
      return api.fulfilments(t.externalAccountId, t.token, id);
    },
  };
  if (canCreateShopCustomers(conn.scopes)) {
    shop.createCustomer = async (buyer) => {
      const t = await token();
      return api.createCustomer(t.externalAccountId, t.token, buyer);
    };
  }
  return { shop };
}

/** The database's side of order work, every call naming the workspace. */
function orderDb(
  look: ClaimedLook,
  deps: LookDeps,
  rpc: <T>(fn: string, args: Record<string, unknown>) => Promise<T>,
): OrderDb {
  const t = look.tenant_id;
  return {
    async blocked() {
      const ask = async (job: string) => {
        try {
          return await rpc<string | null>("michaels_orders_blocked", {
            p_tenant_id: t,
            p_job: job,
          });
        } catch (e) {
          // The orders functions arrive with a migration a person runs by hand.
          if (
            e instanceof Error &&
            /michaels_orders_blocked/.test(e.message) &&
            /(does not exist|could not find)/i.test(e.message)
          ) {
            throw new Error(
              "Order work is waiting on a database update. Nothing about orders was done.",
            );
          }
          throw e;
        }
      };
      return {
        bring_in: await ask("bring_in"),
        confirm: await ask("confirm"),
        tracking: await ask("tracking"),
      };
    },
    stored: (numbers) =>
      withTenant(
        t,
        async (scope) => {
          const out: StoredOrder[] = [];
          for (const batch of chunks(numbers, 200)) {
            const { data, error } = await scope
              .select(
                "michaels_orders",
                "order_number, shop_order_id, import_state, import_tries, import_error",
              )
              .in("order_number", batch);
            if (error) throw new Error(`Could not read michaels_orders: ${error.message}`);
            out.push(...((data ?? []) as unknown as StoredOrder[]));
          }
          return out;
        },
        deps.admin,
      ),
    link: (n, id, name) =>
      rpc<boolean>("link_michaels_order", {
        p_tenant_id: t,
        p_run_id: look.id,
        p_order_number: n,
        p_shop_order_id: id,
        p_shop_order_name: name,
      }),
    beginImport: (n) =>
      rpc<string | null>("begin_michaels_import", {
        p_tenant_id: t,
        p_run_id: look.id,
        p_order_number: n,
      }),
    async finishImport(n, outcome, made, error) {
      await rpc("finish_michaels_import", {
        p_tenant_id: t,
        p_order_number: n,
        p_outcome: outcome,
        p_shop_order_id: made?.id ?? null,
        p_shop_order_name: made?.name ?? null,
        p_error: error,
      });
    },
    async noteConfirms(rows) {
      await rpc("note_michaels_confirms", { p_tenant_id: t, p_run_id: look.id, p_rows: rows });
    },
    beginShipment: (row) =>
      rpc<{ id?: string; blocked?: string; state?: string; tries?: number }>(
        "begin_michaels_shipment",
        {
          p_tenant_id: t,
          p_run_id: look.id,
          p_order_number: row.orderNumber,
          p_fulfillment_id: row.fulfillmentId,
          p_carrier: row.carrier,
          p_tracking: row.tracking,
          p_items: row.items,
        },
      ),
    async finishShipment(id, outcome, error) {
      await rpc("finish_michaels_shipment", {
        p_tenant_id: t,
        p_shipment_id: id,
        p_outcome: outcome,
        p_error: error,
      });
    },
    async shipmentSeen(row) {
      await rpc("note_michaels_shipment_seen", {
        p_tenant_id: t,
        p_run_id: look.id,
        p_order_number: row.orderNumber,
        p_fulfillment_id: row.fulfillmentId,
        p_carrier: row.carrier,
        p_tracking: row.tracking,
      });
    },
    async flag(seen, flags) {
      await rpc("flag_michaels_orders", {
        p_tenant_id: t,
        p_run_id: look.id,
        p_seen: seen,
        p_flags: flags,
      });
    },
  };
}

/** A look that stopped for a reason worth telling the workspace. */
class LookStopped extends Error {}
