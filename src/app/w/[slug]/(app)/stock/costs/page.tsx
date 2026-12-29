import type { Metadata } from "next";
import { randomUUID } from "node:crypto";
import { Card, CardContent } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { canSetShopifyCosts } from "@/lib/connections/providers/shopify-stock";
import { SHARED_BY_WORDS } from "@/lib/stock/landed";
import { centsWords, loadShelfRows, type ShelfRow } from "@/lib/stock/shelf-data";
import { createClient } from "@/lib/supabase/server";
import { canManage } from "@/lib/tenants";
import { stockAccess } from "../gate";
import { CostsForm, type CostRow } from "./costs-form";

export const metadata: Metadata = { title: "Costs on the shelf" };

function rowFor(r: ShelfRow, base: string): CostRow {
  const diff = r.shopCents === null ? null : r.eachCents - r.shopCents;
  return {
    stockItemId: r.stockItemId,
    title: r.title,
    sku: r.sku,
    shop: r.shopCents === null ? null : centsWords(r.shopCents),
    supplier: centsWords(r.supplierCents),
    shipping: r.by === "none" ? "—" : centsWords(r.shippingEachCents),
    shelf: centsWords(r.eachCents),
    change: diff === null ? "new" : `${diff >= 0 ? "+" : "−"}${centsWords(Math.abs(diff))}`,
    differs: diff !== 0,
    how: SHARED_BY_WORDS[r.by],
    noShipping: r.by === "none",
    order: { reference: r.order.reference, href: `${base}/orders/${r.order.number}` },
    canSend: r.canSend,
  };
}

/**
 * What each item costs on the shelf: the supplier's price on the latest order
 * it arrived on, plus its share of that order's shipping by weight, beside the
 * cost your shop has. Owners and admins can set the shop's cost to it.
 */
export default async function CostsPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const access = await stockAccess(slug, `/w/${slug}/stock/costs`);
  if (!access.ok) return access.upsell;
  const { tenant, role, entitlements } = access;
  const header = (
    <PageHeader
      title="Costs on the shelf"
      description="What each item really cost you: the supplier's price plus its share of the order's shipping, shared by weight. Set your shop's cost to it in one go."
    />
  );
  if (!canManage(role) || entitlements.seesCosts !== true) {
    return (
      <>
        {header}
        <p className="text-muted-foreground text-sm">Costs are for owners and admins.</p>
      </>
    );
  }
  const supabase = await createClient();
  const [rows, conn] = await Promise.all([
    loadShelfRows(supabase, tenant.id).catch(() => null),
    supabase
      .from("connections")
      .select("scopes")
      .eq("tenant_id", tenant.id)
      .eq("provider", "shopify")
      .maybeSingle()
      .then(
        ({ data }) => data,
        () => null,
      ),
  ]);
  const base = `/w/${tenant.slug}/stock`;
  const canSend = entitlements.canWrite && canSetShopifyCosts(conn?.scopes);
  const differing = (rows ?? []).filter(
    (r) => r.shopCents !== r.eachCents && r.by !== "none",
  ).length;

  return (
    <>
      {header}
      <Card>
        <CardContent className="flex flex-col gap-3">
          {rows === null ? (
            <p className="text-muted-foreground text-sm">
              Costs couldn&apos;t be worked out just now. Try again in a minute.
            </p>
          ) : rows.length === 0 ? (
            <p className="text-muted-foreground text-sm">
              Nothing has been checked in on an order yet. Once a delivery arrives, its items show
              here.
            </p>
          ) : (
            <>
              <p className="text-sm">
                {differing === 0
                  ? "Your shop's costs match what's on your orders."
                  : `${differing} ${differing === 1 ? "item's cost differs" : "items' costs differ"} from your shop's.`}{" "}
                Each figure comes from the latest order the item arrived on. For it to be right,
                that order should carry the supplier&apos;s own price and the shipping from their
                invoice.
              </p>
              {!canSend && (
                <p className="text-ochre-text text-sm">
                  Your shop connection can&apos;t change costs, so these are to read only.
                </p>
              )}
              <CostsForm
                slug={tenant.slug}
                requestKey={randomUUID()}
                rows={rows.map((r) => rowFor(r, base))}
                canSend={canSend}
              />
            </>
          )}
        </CardContent>
      </Card>
    </>
  );
}
