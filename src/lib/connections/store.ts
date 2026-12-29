import type { SupabaseClient } from "@supabase/supabase-js";
import { applyShopOrders } from "../bookings/shop";
import { noteShopOrderLines } from "../bookings/undated";
import {
  EXPENSES_KEY,
  decisionPayload,
  factsOfRow,
  parseExpenseSorting,
  type ExpenseSorting,
} from "../dashboard/expenses";
import { withDebtRule } from "../dashboard/debt/books";
import { DEBT_KEY, DEBT_MODULE, parseDebtSettings } from "../dashboard/debt/settings";
import { REVENUE_KEY, REVENUE_MODULE, parseRevenueSettings } from "../dashboard/lines";
import { moduleOpen } from "../module-access";
import { checkBookPayments, type SupplierForCheck } from "../stock/book-payments-check";
import { withTenant } from "../supabase/admin";
import type { SyncStore } from "./types";

/**
 * The real SyncStore: every write is a service-role function call that names
 * the workspace and provider explicitly (CLAUDE.md rule 2).
 */
export function rpcSyncStore(
  admin: SupabaseClient,
  scope: { tenantId: string; provider: string },
  notifyOwners: SyncStore["notifyOwners"],
): SyncStore {
  const call = async (fn: string, args: Record<string, unknown>) => {
    const { error } = await admin.rpc(fn, {
      p_tenant_id: scope.tenantId,
      p_provider: scope.provider,
      ...args,
    });
    if (error) throw new Error(`${fn} failed: ${error.message}`);
  };
  // The workspace's lines and expense rules, read once per sync.
  let sorting: Promise<{ settings: ExpenseSorting; lineIds: Set<string> }> | null = null;
  const loadSorting = () =>
    (sorting ??= withTenant(
      scope.tenantId,
      async (tenant) => {
        const { data, error } = await tenant
          .select("configs", "key, body")
          .eq("module", REVENUE_MODULE)
          .in("key", [REVENUE_KEY, EXPENSES_KEY]);
        if (error) throw new Error(`Could not read the expense rules: ${error.message}`);
        const rows = (data ?? []) as unknown as { key: string; body: unknown }[];
        const body = (key: string) => rows.find((row) => row.key === key)?.body;
        const revenue = parseRevenueSettings(body(REVENUE_KEY));
        return {
          settings: parseExpenseSorting(body(EXPENSES_KEY)),
          lineIds: new Set(revenue.lines.map((line) => line.id)),
        };
      },
      admin,
    ));

  return {
    upsertCommerce: (batch) =>
      call("upsert_commerce_batch", {
        p_customers: batch.customers ?? [],
        p_products: batch.products ?? [],
        p_orders: batch.orders ?? [],
      }),
    noteDetailsRead: () => call("note_commerce_details_read", {}),
    upsertShipping: (orders) => call("upsert_shipping_orders", { p_orders: orders }),
    upsertStock: (items) => call("upsert_stock_items", { p_items: items }),
    setProductPhotos: (products) => call("set_product_photos", { p_products: products }),
    setVariantPhotos: (items) => call("set_variant_photos", { p_items: items }),
    setStockTags: (items) => call("set_stock_item_tags", { p_items: items }),
    setStockWeights: (items) => call("set_stock_item_weights", { p_items: items }),
    bookShopOrders: (orders) => applyShopOrders(admin, scope.tenantId, orders),
    noteShopOrderLines: (orders) =>
      noteShopOrderLines(admin, scope.tenantId, scope.provider, orders),
    saveSnapshots: (rows) => call("save_financial_snapshots", { p_snapshots: rows }),
    async importBookPayments(rows) {
      const { data, error } = await admin.rpc("import_book_payments", {
        p_tenant_id: scope.tenantId,
        p_provider: scope.provider,
        p_rows: rows,
      });
      if (error) throw new Error(`import_book_payments failed: ${error.message}`);
      // Counts only (filed, no supplier of that name, already typed in…), so
      // a quiet balance can be told apart from payments that matched nobody.
      console.log(`book payments for ${scope.tenantId}: ${rows.length} read`, JSON.stringify(data));
      if ((data as { off?: boolean } | null)?.off) return;
      // Supplier by supplier: what matched, what was too early, and payees
      // that are almost a supplier's name. Never stops the sync.
      try {
        const suppliers = await withTenant(
          scope.tenantId,
          async (tenant) => {
            const [{ data: list }, { data: firsts }] = await Promise.all([
              tenant.select("suppliers", "id, name, books_name, archived_at").limit(1000),
              tenant
                .select("supplier_ledger", "supplier_id, entry_date")
                .in("type", ["invoice", "statement"])
                .order("entry_date", { ascending: true })
                .limit(5000),
            ]);
            const from = new Map<string, string>();
            for (const row of (firsts ?? []) as unknown as {
              supplier_id: string;
              entry_date: string;
            }[]) {
              if (!from.has(row.supplier_id)) from.set(row.supplier_id, row.entry_date);
            }
            return (
              (list ?? []) as unknown as {
                id: string;
                name: string;
                books_name: string | null;
                archived_at: string | null;
              }[]
            )
              .filter((s) => !s.archived_at)
              .map((s): SupplierForCheck => ({
                name: s.name,
                booksName: s.books_name,
                accountFrom: from.get(s.id) ?? null,
              }));
          },
          admin,
        );
        for (const check of checkBookPayments(rows, suppliers)) {
          if (check.matched === 0 && check.nearMisses.length === 0) continue;
          console.log(`book payments check for ${scope.tenantId}:`, JSON.stringify(check));
        }
      } catch (err) {
        console.warn("book payments check skipped:", err instanceof Error ? err.message : err);
      }
    },
    async bookPaymentsWanted() {
      const { data, error } = await admin.rpc("book_payments_wanted", {
        p_tenant_id: scope.tenantId,
        p_provider: scope.provider,
      });
      if (error) throw new Error(`book_payments_wanted failed: ${error.message}`);
      return data === true;
    },
    bookExpensesWanted: () => moduleOpen(scope.tenantId, "dashboard", admin),
    async payoutDepositWord() {
      const { data, error } = await admin.rpc("payout_deposit_word", {
        p_tenant_id: scope.tenantId,
      });
      // A database not yet on the newer function reads no deposits.
      if (error) return null;
      return typeof data === "string" && data.trim() ? data : null;
    },
    async filePayoutDeposits(rows) {
      const { data, error } = await admin.rpc("file_book_payout_deposits", {
        p_tenant_id: scope.tenantId,
        p_rows: rows,
      });
      if (error) throw new Error(`file_book_payout_deposits failed: ${error.message}`);
      console.log(
        `payout deposits for ${scope.tenantId}: ${rows.length} read`,
        JSON.stringify(data),
      );
    },
    async fileBookExpenses(run, rows) {
      const { settings, lineIds } = await loadSorting();
      const withRules = rows.map((row) => ({
        ...row,
        ...(row.kind === "transfer" || row.kind === "card_payment"
          ? {}
          : decisionPayload(settings, lineIds, factsOfRow(row))),
      }));
      for (let start = 0; start < withRules.length; start += 500) {
        await call("file_book_expenses", {
          p_run: run,
          p_rows: withRules.slice(start, start + 500),
        });
      }
    },
    closeBookExpenses: (run, since, entities) =>
      call("close_book_expenses", { p_run: run, p_since: since, p_entities: entities }),
    async fileBookInvoices(run, rows) {
      for (let start = 0; start < rows.length; start += 500) {
        await call("file_book_invoices", { p_run: run, p_rows: rows.slice(start, start + 500) });
      }
    },
    closeBookInvoices: (run, since) => call("close_book_invoices", { p_run: run, p_since: since }),
    noteDebtBalances: (asOf, accounts) =>
      call("note_debt_balances_from_books", { p_as_of: asOf, p_rows: accounts }),
    async fileBookDebts(asOf, accounts, complete) {
      // Which liabilities are debts by themselves: the debt plan's setting
      // (owners and admins only, read here by the service role for this
      // workspace alone), applied to the books' account types.
      const settings = await withTenant(
        scope.tenantId,
        async (tenant) => {
          const { data, error } = await tenant
            .select("configs", "body")
            .eq("module", DEBT_MODULE)
            .eq("key", DEBT_KEY)
            .maybeSingle();
          if (error) throw new Error(`Could not read the debt setting: ${error.message}`);
          return parseDebtSettings((data as { body?: unknown } | null)?.body);
        },
        admin,
      );
      await call("file_debts_from_books", {
        p_as_of: asOf,
        p_accounts: withDebtRule(accounts, settings.books_debt_types),
        p_complete: complete,
      });
    },
    redactCustomer: (externalId, email) =>
      call("redact_customer", { p_customer_external_id: externalId, p_email: email }),
    purgeProviderData: () => call("purge_provider_data", {}),
    async recordUsage(calls) {
      const { error } = await admin.rpc("record_usage", {
        p_tenant_id: scope.tenantId,
        p_type: "sync_calls",
        p_quantity: calls,
      });
      if (error) throw new Error(`record_usage failed: ${error.message}`);
    },
    notifyOwners,
  };
}
