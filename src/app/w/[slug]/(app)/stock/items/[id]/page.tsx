import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { HowWorkedOut } from "@/components/setup/how-worked-out";
import { formatMoney } from "@/lib/dashboard/format";
import { COST_SOURCE_LABELS } from "@/lib/stock/cost";
import { caseLabel } from "@/lib/stock/engine";
import {
  costExplained,
  leadTimeFrom,
  orderByExplained,
  salesRateExplained,
  suggestionExplained,
} from "@/lib/stock/explain";
import { closureNote } from "@/lib/stock/views";
import {
  HEALTH_LABELS,
  NOT_PLANNED_LABELS,
  explainSuggestion,
  notPlannedReason,
  relativeDay,
} from "@/lib/stock/plan";
import { createClient } from "@/lib/supabase/server";
import { canManage } from "@/lib/tenants";
import { loadStock } from "../../data";
import Link from "next/link";
import { ItemCostForm, ItemPlanForm, ReorderSwitch } from "../../forms";
import { KitPartsForm } from "../../kit-form";
import { stockAccess } from "../../gate";

export const metadata: Metadata = { title: "Stock item" };

export default async function StockItemPage({
  params,
}: {
  params: Promise<{ slug: string; id: string }>;
}) {
  const { slug, id } = await params;
  const access = await stockAccess(slug, `/w/${slug}/stock/items/${id}`);
  if (!access.ok) return access.upsell;
  const { tenant, role, entitlements } = access;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();

  const { rows, suppliers, settings, today, kitParts } = await loadStock(
    await createClient(),
    tenant,
  );
  const row = rows.find((r) => r.item.id === id);
  if (!row) notFound();
  const { plan, health, item } = row;
  // A closure at the supplier moved the order-by date earlier: say why.
  const closure = closureNote(row, today);
  const left = notPlannedReason(row);
  const cases = caseLabel(row.suggestedQty, row.casePack);
  const manager = canManage(role) && entitlements.canWrite;
  const base = `/w/${tenant.slug}`;
  // Where the days that matter most are changed: this item's own figure is
  // below, a supplier's on its page, the usual ones in Settings.
  const leadChange = !manager
    ? null
    : leadTimeFrom(row) === "supplier" && row.supplier
      ? {
          href: `${base}/stock/suppliers/${row.supplier.id}`,
          label: `Change ${row.supplier.name}'s days`,
        }
      : leadTimeFrom(row) === "usual"
        ? { href: `${base}/settings/stock`, label: "Change the usual figures" }
        : null;
  // Kits: what is inside this one, and the kits this one goes into.
  const byId = new Map(rows.map((r) => [r.item.id, r]));
  const inThisKit = kitParts
    .filter((part) => part.kit_item_id === item.id)
    .flatMap((part) => {
      const found = byId.get(part.part_item_id);
      return found
        ? [{ id: found.item.id, name: found.name, sku: found.item.sku, quantity: part.quantity }]
        : [];
    });
  const goesInto = kitParts
    .filter((part) => part.part_item_id === item.id)
    .flatMap((part) => {
      const kit = byId.get(part.kit_item_id);
      return kit ? [{ id: kit.item.id, name: kit.name, quantity: part.quantity }] : [];
    });
  const kitIds = new Set(kitParts.map((part) => part.kit_item_id));
  // One level deep: a kit can't be a part, and a part can't have its own recipe.
  const choices = goesInto.length
    ? []
    : rows
        .filter((r) => r.item.id !== item.id && !kitIds.has(r.item.id))
        .map((r) => ({ id: r.item.id, name: r.name, sku: r.item.sku }));
  const sold = (total: number, inKits: number) =>
    inKits > 0 ? `${total} (${inKits} in kits)` : String(total);
  const facts = [
    ["On the shelf", String(item.on_hand)],
    ["On its way", String(row.onOrder)],
    ["Sold in 30 days", sold(plan.sales30d, row.kitUnits30)],
    ["Sold in 90 days", sold(plan.sales90d, row.kitUnits90)],
    [
      "Sells about",
      plan.isDeadStock ? "nothing lately" : `${plan.velocityPerMonth.toFixed(1)} a month`,
    ],
    // Days with none to sell don't count against how fast it sells.
    ...(row.soldOutDays > 0 ? [["Sold-out days left out", String(row.soldOutDays)]] : []),
    ["Runs out", relativeDay(plan.stockOutDate, today)],
    ["Order by", relativeDay(plan.reorderDate, today)],
    // What it costs is for owners and admins once tools are chosen per person.
    ...(entitlements.seesCosts
      ? [
          [
            "Costs you",
            row.cost.source === "none"
              ? "not set"
              : `${formatMoney(row.unitCost, tenant.currency)} (${COST_SOURCE_LABELS[row.cost.source]})`,
          ],
        ]
      : []),
    ["Sells for", row.price == null ? "–" : formatMoney(row.price, tenant.currency)],
    ["Comes in", row.casePack ? `cases of ${row.casePack}` : "single units"],
    ["Smallest order", row.minimum > 1 ? String(row.minimum) : "no minimum"],
    ["Supplier's code", item.supplier_sku ?? "–"],
  ];

  const figure = (value: { toNumber(): number } | null, none: string) =>
    value ? formatMoney(value.toNumber(), tenant.currency) : none;
  const costs: [string, string, boolean][] = [
    ["Your own figure", figure(row.cost.own, "none typed"), row.cost.source === "own"],
    [
      "Average of your deliveries",
      figure(row.cost.average, "nothing checked in yet"),
      row.cost.source === "average",
    ],
    ["In your shop", figure(row.cost.shop, "not set"), row.cost.source === "shop"],
  ];

  return (
    <>
      <PageHeader
        back={{ href: `/w/${tenant.slug}/stock/items`, label: "Everything" }}
        title={row.name}
        description={[item.sku, row.supplier?.name ?? "No supplier yet"]
          .filter(Boolean)
          .join(" · ")}
      >
        <Badge
          tone={
            health.health === "out"
              ? "bad"
              : health.health === "under"
                ? "waiting"
                : health.health === "healthy"
                  ? "good"
                  : "closed"
          }
        >
          {HEALTH_LABELS[health.health]}
        </Badge>
        {left && <Badge tone="closed">Not reordered</Badge>}
      </PageHeader>

      <Card>
        <CardHeader>
          <CardTitle>
            {left
              ? "Left out of reordering"
              : row.suggestedQty > 0
                ? `Order ${row.suggestedQty}${cases ? ` (${cases})` : ""}`
                : "Nothing to order"}
          </CardTitle>
          <CardDescription>
            {left ? `${NOT_PLANNED_LABELS[left]}. ` : ""}
            {health.reason}
            {closure ? ` ${closure.why}` : ""}
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <dl className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-4">
            {facts.map(([label, value]) => (
              <div key={label}>
                <dt className="text-muted-foreground text-xs font-semibold">{label}</dt>
                <dd className="text-sm tabular-nums">{value}</dd>
              </div>
            ))}
          </dl>
          <div className="bg-panel font-read rounded-md px-3 py-2 text-sm">
            <p>
              <span className="text-muted-foreground">How we got there: </span>
              {explainSuggestion(row, today)}
            </p>
            <p className="text-muted-foreground mt-1 text-xs">The sum: {plan.explain}</p>
          </div>
          <div className="flex flex-col gap-2">
            <HowWorkedOut
              label="How the order-by date is worked out"
              lines={orderByExplained(row, settings, today)}
              change={leadChange}
            />
            <HowWorkedOut
              label="How the amount to order is worked out"
              lines={suggestionExplained(row)}
              change={leadChange}
            />
            <HowWorkedOut
              label="How the sales rate is measured"
              lines={salesRateExplained(row, settings)}
              change={
                manager ? { href: `${base}/settings/stock`, label: "Busy seasons on or off" } : null
              }
            />
          </div>
        </CardContent>
      </Card>

      {goesInto.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Goes into these kits</CardTitle>
            <CardDescription>
              Each sale of these kits counts toward this item&apos;s sales rate.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="flex flex-col gap-1 text-sm">
              {goesInto.map((kit) => (
                <li key={kit.id}>
                  <Link className="text-link underline" href={`${base}/stock/items/${kit.id}`}>
                    {kit.name}
                  </Link>
                  {kit.quantity > 1 && (
                    <span className="text-muted-foreground"> · {kit.quantity} in each</span>
                  )}
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}

      {goesInto.length === 0 && (manager || inThisKit.length > 0) && (
        <Card>
          <CardHeader>
            <CardTitle>What&apos;s in this kit</CardTitle>
            <CardDescription>
              If this item is sold as a set of other items, list them here. Every sale of it, past
              and future, then counts toward each part&apos;s sales rate. Your counts and your shop
              don&apos;t change.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {manager ? (
              <KitPartsForm
                slug={tenant.slug}
                kitId={item.id}
                parts={inThisKit}
                choices={choices}
              />
            ) : (
              <ul className="flex flex-col gap-1 text-sm">
                {inThisKit.map((part) => (
                  <li key={part.id}>
                    <Link className="text-link underline" href={`${base}/stock/items/${part.id}`}>
                      {part.name}
                    </Link>
                    {part.quantity > 1 && (
                      <span className="text-muted-foreground"> · {part.quantity} in each</span>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      )}

      {manager && (left === null || left === "hidden" || left === "paused") && (
        <Card>
          <CardHeader>
            <CardTitle>Reordering</CardTitle>
          </CardHeader>
          <CardContent>
            <ReorderSwitch
              slug={tenant.slug}
              itemId={item.id}
              hidden={item.hidden}
              paused={Boolean(item.dont_reorder)}
            />
          </CardContent>
        </Card>
      )}
      {manager && left === "tag" && (
        <Card>
          <CardHeader className="pb-5">
            <CardTitle>Reordering</CardTitle>
            <CardDescription>
              This one is left out because its product is tagged “{row.skippedByTag}” in your shop,
              and that tag is under Settings → Stock (&quot;Never reorder anything with these
              tags&quot;). Take the tag off there, or off the product, to bring it back.
            </CardDescription>
          </CardHeader>
        </Card>
      )}
      {manager && left === "rule" && (
        <Card>
          <CardHeader className="pb-5">
            <CardTitle>Reordering</CardTitle>
            <CardDescription>
              This one is left out because its name matches a word under Settings → Stock
              (&quot;Never reorder anything with these words&quot;). Take the word off there to
              bring it back.
            </CardDescription>
          </CardHeader>
        </Card>
      )}

      {entitlements.seesCosts && (
        <Card>
          <CardHeader>
            <CardTitle>What it costs you</CardTitle>
            <CardDescription>
              We use your own figure if you&apos;ve typed one, then the average of what your
              checked-in deliveries cost, then the cost in your shop. Suggested orders and new order
              lines start from it.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <HowWorkedOut
              label="Which cost is used"
              lines={costExplained(row, (amount) => formatMoney(amount, tenant.currency))}
            />
            <dl className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-3">
              {costs.map(([label, value, used]) => (
                <div key={label}>
                  <dt className="text-muted-foreground text-xs font-semibold">{label}</dt>
                  <dd className="text-sm tabular-nums">
                    {value} {used && <Badge tone="good">Used</Badge>}
                  </dd>
                </div>
              ))}
            </dl>
            {manager && (
              <ItemCostForm
                slug={tenant.slug}
                itemId={item.id}
                ownCost={row.cost.own?.toFixed(2) ?? null}
                usual={(row.cost.average ?? row.cost.shop)?.toFixed(2) ?? null}
              />
            )}
          </CardContent>
        </Card>
      )}

      {manager && (
        <Card>
          <CardHeader>
            <CardTitle>Planning for this item</CardTitle>
          </CardHeader>
          <CardContent>
            <ItemPlanForm
              slug={tenant.slug}
              itemId={item.id}
              suppliers={suppliers
                .filter((s) => !s.archived_at || s.id === item.supplier_id)
                .map((s) => ({ id: s.id, name: s.name }))}
              values={item}
              fallback={{
                lead: row.supplier?.lead_time_days ?? settings.default_lead_time_days,
                cover: row.supplier?.coverage_days ?? settings.default_coverage_days,
                moq: row.supplier?.moq_applies_to === "sku" ? row.supplier.moq : 1,
              }}
            />
          </CardContent>
        </Card>
      )}
    </>
  );
}
