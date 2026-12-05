import type { Metadata } from "next";
import { Badge, type BadgeTone } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { buildOrderResolver, orderPreview } from "@/lib/michaels/orders";
import { ordersLiveNow } from "@/lib/michaels/config";
import { createClient } from "@/lib/supabase/server";
import { canManage } from "@/lib/tenants";
import { loadMichaels, loadOrders, type OrderView, type ShipmentView } from "../data";
import { RetryImportButton, RetryShipmentButton } from "../forms";
import { michaelsAccess } from "../gate";
import { WatchingBanner } from "../watching";

export const metadata: Metadata = { title: "Michaels orders" };

const STATUS_WORDS: Record<string, { label: string; tone: BadgeTone; open: boolean }> = {
  PENDING_CONFIRMATION: { label: "Waiting to be confirmed", tone: "waiting", open: true },
  READY_TO_SHIP: { label: "Ready to ship", tone: "open", open: true },
  PARTIAL_FULFILLED: { label: "Partly shipped", tone: "open", open: true },
  FULFILLED: { label: "Shipped", tone: "good", open: false },
  PARTIAL_DELIVERED: { label: "Partly delivered", tone: "good", open: false },
  DELIVERED: { label: "Delivered", tone: "good", open: false },
  COMPLETED: { label: "Finished", tone: "closed", open: false },
  CANCELLED: { label: "Cancelled", tone: "closed", open: false },
};

const SHIP_WORDS: Record<ShipmentView["state"], { label: string; tone: BadgeTone }> = {
  sending: { label: "Sending", tone: "waiting" },
  sent: { label: "Sent to Michaels", tone: "good" },
  already: { label: "Michaels had it already", tone: "closed" },
  failed: { label: "Michaels didn't take it", tone: "bad" },
  unsure: { label: "Not sure it went", tone: "waiting" },
};

/** Where the order stands with the shop, in words. */
function shopBadge(order: OrderView): { label: string; tone: BadgeTone } | null {
  if (order.shop_order_id) {
    const name = order.shop_order_name ? ` as ${order.shop_order_name}` : "";
    return order.state === "imported"
      ? { label: `Brought into your shop${name}`, tone: "good" }
      : { label: `In your shop${name}`, tone: "good" };
  }
  if (order.import_state === "unsure" || order.import_state === "claimed") {
    return { label: "Not sure it was made", tone: "waiting" };
  }
  if (order.import_state === "failed") return { label: "Your shop turned it down", tone: "bad" };
  return null;
}

export default async function MichaelsOrdersPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const access = await michaelsAccess(slug, `/w/${slug}/stock/michaels/orders`);
  if (!access.ok) return access.upsell;
  const { tenant, role, entitlements } = access;
  const manager = canManage(role) && entitlements.canWrite;
  const supabase = await createClient();
  const [{ settings }, { orders, listings, items }] = await Promise.all([
    loadMichaels(supabase, tenant),
    loadOrders(supabase, tenant.id),
  ]);
  const resolve = buildOrderResolver(listings, items);
  const itemNames = new Map(items.map((item) => [item.id, item.name]));
  const day = (value: string | null) =>
    value
      ? new Intl.DateTimeFormat("en-US", {
          timeZone: tenant.timezone,
          month: "short",
          day: "numeric",
          year: "numeric",
        }).format(new Date(value))
      : "–";

  return (
    <>
      <PageHeader
        title="Michaels orders"
        description="Recent Michaels orders: which are in your shop, and what bringing the rest in would make."
        back={{ href: `/w/${tenant.slug}/stock`, label: "Stock" }}
      />
      <WatchingBanner settings={settings} timeZone={tenant.timezone} />

      {orders.length === 0 ? (
        <Card>
          <CardHeader>
            <CardTitle>No orders seen yet</CardTitle>
            <CardDescription>
              {settings.jobs.orders
                ? "Orders from the last 30 days that still need shipping, and the last week's finished ones, appear here after a look."
                : "Reading orders is switched off under Settings → Stock → Michaels."}
            </CardDescription>
          </CardHeader>
        </Card>
      ) : (
        <>
          <p className="text-muted-foreground text-sm">
            {ordersLiveNow(settings, new Date())
              ? [
                  settings.jobs.bring_in &&
                    "New open orders are brought into your shop as paid orders, once each.",
                  settings.jobs.confirm && "Orders in your shop are confirmed on Michaels.",
                  settings.jobs.tracking &&
                    "Shipments from your shop are sent back to Michaels with their tracking.",
                  "We keep no buyer's name or address.",
                ]
                  .filter(Boolean)
                  .join(" ")
              : "Each look finds which orders are in your shop already. Nothing else is done: nothing is made in your shop, confirmed or marked shipped, and we keep no buyer's name or address. Switch order work on under Settings → Stock → Michaels."}
          </p>
          {orders.map((order) => {
            const status = STATUS_WORDS[order.status] ?? {
              label: order.status,
              tone: "closed" as BadgeTone,
              open: false,
            };
            const preview = orderPreview(order, resolve);
            const shop = shopBadge(order);
            const canRetry =
              manager &&
              status.open &&
              !order.shop_order_id &&
              (order.import_state !== null || (order.attention?.includes("Bring it in") ?? false));
            return (
              <Card key={order.id}>
                <CardHeader>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <CardTitle className="font-mono text-base break-all">
                      {order.order_number}
                    </CardTitle>
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge tone={status.tone}>{status.label}</Badge>
                      {shop && <Badge tone={shop.tone}>{shop.label}</Badge>}
                      {order.confirmed_at && <Badge tone="good">Confirmed</Badge>}
                      {!shop &&
                        status.open &&
                        (preview.wouldCreate ? (
                          <Badge tone="good">Would become a shop order</Badge>
                        ) : (
                          <Badge tone="bad">Couldn&apos;t be brought in yet</Badge>
                        ))}
                    </div>
                  </div>
                  <CardDescription>
                    Placed {day(order.placed_at)}
                    {status.open && order.promise_ship_at
                      ? `, to ship by ${day(order.promise_ship_at)}`
                      : ""}
                    {order.grand_total ? `. Paid $${order.grand_total} on Michaels.` : "."}
                  </CardDescription>
                </CardHeader>
                <CardContent className="flex flex-col gap-3">
                  {order.attention && (
                    <div className="border-ochre bg-ochre-soft text-ochre-text rounded-md border px-3 py-2 text-sm">
                      {order.attention}
                    </div>
                  )}
                  {order.confirm_error && !order.confirmed_at && (
                    <p className="text-ochre-text text-sm">
                      Michaels didn&apos;t take the confirm: {order.confirm_error}
                    </p>
                  )}
                  {canRetry && (
                    <div className="flex flex-col gap-1">
                      <p className="text-muted-foreground text-xs">
                        Look for this order in your shop first. If it isn&apos;t there, the next
                        look brings it in (it searches your shop again before making anything).
                      </p>
                      <RetryImportButton
                        slug={tenant.slug}
                        orderNumber={order.order_number}
                        label={order.import_state ? "Try again" : "Bring it in"}
                      />
                    </div>
                  )}
                  {order.shipments.length > 0 && (
                    <ul className="flex flex-col gap-2 text-sm">
                      {order.shipments.map((ship) => (
                        <li key={ship.id} className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-xs break-all">
                            {ship.carrier ?? "Parcel"} {ship.tracking_number ?? ""}
                          </span>
                          <Badge tone={SHIP_WORDS[ship.state].tone}>
                            {SHIP_WORDS[ship.state].label}
                          </Badge>
                          {ship.error && ship.state !== "sent" && (
                            <span className="text-muted-foreground text-xs">{ship.error}</span>
                          )}
                          {manager &&
                            (ship.state === "unsure" ||
                              (ship.state === "failed" && ship.tries >= 3)) && (
                              <RetryShipmentButton slug={tenant.slug} shipmentId={ship.id} />
                            )}
                        </li>
                      ))}
                    </ul>
                  )}
                  {!shop && status.open && preview.problems.length > 0 && (
                    <ul className="text-brick list-disc pl-5 text-sm">
                      {preview.problems.map((problem) => (
                        <li key={problem}>{problem}</li>
                      ))}
                    </ul>
                  )}
                  {!shop && status.open && preview.wouldCreate && (
                    <p className="text-muted-foreground text-sm">
                      Bringing it in would make one paid shop order of {preview.units} unit
                      {preview.units === 1 ? "" : "s"} (${preview.itemsTotal} of items), with no
                      emails to the buyer, and take those units off your shop&apos;s count.
                    </p>
                  )}
                  {preview.lines.length > 0 && (
                    <div className="overflow-x-auto">
                      <table className="w-full min-w-[520px] text-left text-sm">
                        <thead className="text-muted-foreground text-xs">
                          <tr>
                            <th className="py-2 pr-3 font-semibold">Ordered on Michaels</th>
                            <th className="py-2 pr-3 font-semibold">In your shop</th>
                            <th className="py-2 pr-3 text-right font-semibold">Qty</th>
                            <th className="py-2 text-right font-semibold">Each</th>
                          </tr>
                        </thead>
                        <tbody className="divide-border divide-y">
                          {preview.lines.map((line) => (
                            <tr key={line.order_item_id}>
                              <td className="py-2 pr-3">
                                <div>{line.product_name ?? "Unnamed"}</div>
                                <div className="text-muted-foreground font-mono text-xs break-all">
                                  {line.seller_sku ??
                                    `Michaels no. ${line.michaels_sku_number ?? "?"}`}
                                </div>
                              </td>
                              <td className="py-2 pr-3">
                                {line.item_id ? (
                                  (itemNames.get(line.item_id) ?? "Matched")
                                ) : (
                                  <Badge tone="bad">SKU not known</Badge>
                                )}
                              </td>
                              <td className="py-2 pr-3 text-right tabular-nums">{line.quantity}</td>
                              <td className="py-2 text-right tabular-nums">
                                {line.unit_price ? `$${line.unit_price}` : "–"}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </CardContent>
              </Card>
            );
          })}
        </>
      )}
    </>
  );
}
