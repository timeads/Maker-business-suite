"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import {
  StockWriteError,
  canSetShopifyCosts,
  createShopifyStockWriter,
} from "@/lib/connections/providers/shopify-stock";
import { getProviderToken } from "@/lib/connections/tokens";
import { ReconnectRequiredError } from "@/lib/connections/types";
import { getEntitlements } from "@/lib/entitlements";
import { SHARED_BY_WORDS } from "@/lib/stock/landed";
import { loadShelfRows } from "@/lib/stock/shelf-data";
import { getAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { canManage, getTenantContext } from "@/lib/tenants";

export type CostsState = {
  error?: string;
  message?: string;
  /** Items the shop didn't take, with its words. */
  problems?: { title: string; problem: string }[];
};

const KEY = /^[A-Za-z0-9-]{8,80}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const OOPS = "Something went wrong. Nothing more was changed; try again.";

const asCost = (cents: number) =>
  `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, "0")}`;

/**
 * Sets the ticked items' costs in the shop to their cost on the shelf. The
 * figures are worked out again here from the orders, never taken from the
 * browser; only the ticks are. Owners and admins who see costs only.
 */
export async function updateShopCosts(
  slug: string,
  key: string,
  _prev: CostsState,
  formData: FormData,
): Promise<CostsState> {
  const user = await requireUser(`/w/${slug}/stock/costs`);
  const ctx = await getTenantContext(slug, user.id);
  if (!ctx) return { error: "You don't have access to this workspace." };
  const entitlements = await getEntitlements(ctx.tenant.id);
  if (!entitlements.can("module.stock") || !entitlements.canWrite) {
    return { error: "Your plan doesn't allow changes here right now." };
  }
  if (!canManage(ctx.role) || entitlements.seesCosts !== true) {
    return { error: "Only owners and admins can change costs in your shop." };
  }
  if (!KEY.test(key)) return { error: OOPS };
  const ticked = new Set(
    formData
      .getAll("item")
      .map(String)
      .filter((id) => UUID.test(id)),
  );
  if (ticked.size === 0) return { error: "Tick at least one item." };
  if (ticked.size > 200) return { error: "Tick 200 items or fewer at a time." };

  const supabase = await createClient();
  const tenantId = ctx.tenant.id;
  const rows = (await loadShelfRows(supabase, tenantId).catch(() => [])).filter(
    (r) => ticked.has(r.stockItemId) && r.canSend,
  );
  if (rows.length === 0) return { error: "Those items can't be changed in your shop." };
  const titles = new Map(rows.map((r) => [r.stockItemId, r.title]));

  // Is the shop connected, with the permission to change a cost?
  const { data: conn } = await supabase
    .from("connections")
    .select("scopes")
    .eq("tenant_id", tenantId)
    .eq("provider", "shopify")
    .maybeSingle();
  if (!canSetShopifyCosts(conn?.scopes)) {
    return { error: "Your shop connection can't change costs. Nothing was changed." };
  }

  const { data: begun, error } = await supabase.rpc("begin_stock_cost_updates", {
    p_tenant_id: tenantId,
    p_key: key,
    p_items: rows.map((r) => ({
      stock_item_id: r.stockItemId,
      cost: asCost(r.eachCents),
      basis: `${r.order.reference}, ${SHARED_BY_WORDS[r.by]}`,
    })),
  });
  if (error) return { error: OOPS };
  const toSend = (begun ?? []) as {
    id: string;
    stock_item_id: string;
    inventory_item_id: string;
    to_cost: number | string;
  }[];
  if (toSend.length === 0) return { message: "Those were sent already." };

  let token;
  try {
    token = await getProviderToken(tenantId, "shopify");
  } catch (err) {
    const words =
      err instanceof ReconnectRequiredError
        ? "Your shop needs connecting again (Connections). Nothing was changed."
        : "We couldn't reach your shop. Nothing was changed; try again.";
    for (const row of toSend) await finish(tenantId, row.id, "failed", words);
    return { error: words };
  }

  const writer = createShopifyStockWriter();
  const problems: { title: string; problem: string }[] = [];
  let done = 0;
  for (const row of toSend) {
    const cost = Number(row.to_cost).toFixed(2);
    try {
      const now = await writer.setCost(token.externalAccountId, token.token, {
        inventoryItemId: row.inventory_item_id,
        cost,
      });
      await finish(tenantId, row.id, "done", "", now ?? cost);
      done += 1;
    } catch (err) {
      const words =
        err instanceof StockWriteError || err instanceof ReconnectRequiredError
          ? err.message
          : "No clear answer from your shop. Setting a cost twice is harmless, so try again.";
      await finish(tenantId, row.id, "failed", words);
      problems.push({ title: titles.get(row.stock_item_id) ?? "An item", problem: words });
    }
  }
  revalidatePath(`/w/${slug}/stock`, "layout");
  return {
    message:
      done > 0
        ? `Updated ${done} ${done === 1 ? "cost" : "costs"} in your shop.`
        : "Nothing was changed in your shop.",
    problems: problems.length > 0 ? problems : undefined,
  };
}

/** How one went, written by the server; never fails the press. */
async function finish(
  tenantId: string,
  id: string,
  status: "done" | "failed",
  problem: string,
  cost?: string,
) {
  const { error } = await getAdminClient().rpc("finish_stock_cost_update", {
    p_tenant_id: tenantId,
    p_id: id,
    p_status: status,
    p_problem: problem.slice(0, 300),
    p_cost: cost ?? null,
  });
  if (error) console.error("cost update not written down", error.message);
}
