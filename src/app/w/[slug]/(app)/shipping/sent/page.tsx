import type { Metadata } from "next";
import Link from "next/link";
import { PairedColumns } from "@/components/charts/paired-columns";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { Section } from "@/components/ui/section";
import { Stat, StatGrid, type StatTone } from "@/components/ui/stat";
import { Table, TableScroll, Td, Th } from "@/components/ui/table";
import { formatMoney, prepareSharedTimeCharts } from "@/lib/dashboard/format";
import { countryName } from "@/lib/shipping/carriers";
import {
  BEFORE_WORDS,
  RANGE_NAMES,
  REPORT_RANGES,
  changeWords,
  hoursWords,
  isReportRange,
  num,
  per,
  reportRange,
  weekLabels,
  type ReportRange,
  type ShippingDashboard,
} from "@/lib/shipping/report";
import { createClient } from "@/lib/supabase/server";
import { cn } from "@/lib/utils";
import { canManage } from "@/lib/tenants";
import { loadShippingSetup } from "../data";
import { undoWords } from "@/lib/shipping/shop-steps";
import { ParcelForm, VoidButton } from "../forms";
import { shippingAccess } from "../gate";
import { WidePage } from "@/components/ui/wide-page";

export const metadata: Metadata = { title: "Sent parcels" };

type Parcel = {
  id: string;
  number: number;
  order_name: string | null;
  recipient: string | null;
  destination: string | null;
  carrier: string;
  service: string;
  tracking_number: string;
  tracking_url: string | null;
  cost: number | null;
  shipped_at: string;
  voided_at: string | null;
  shop_status: string;
  shop_error: string | null;
  label_provider: string | null;
  label_url: string | null;
  label_mode: string | null;
  label_refund_status: string | null;
  /** On an order that went in another order's parcel: that parcel. */
  merged_with: string | null;
  /** 'import' for a label brought across from a spreadsheet. */
  source?: string;
};

const PARCEL_COLUMNS =
  "id, number, order_name, recipient, destination, carrier, service, tracking_number, tracking_url, shipped_at, voided_at, shop_status, shop_error, notify_customer, label_provider, label_url, label_mode, label_refund_status, merged_with, source";

type Tile = {
  label: string;
  value: string;
  note?: string | null;
  tone?: StatTone | null;
};

export default async function SentParcelsPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ range?: string }>;
}) {
  const { slug } = await params;
  const asked = (await searchParams).range;
  const range: ReportRange = isReportRange(asked) ? asked : "30";
  const access = await shippingAccess(slug, `/w/${slug}/shipping/sent`);
  if (!access.ok) return access.upsell;
  const { tenant, role, entitlements } = access;
  const supabase = await createClient();
  const { from, to } = reportRange(range, new Date(), tenant.timezone);
  // What anything cost is for those who see costs (docs/roles.md).
  const costs = entitlements.seesCosts;
  const [{ data }, setup, { data: reported, error: reportError }] = await Promise.all([
    supabase
      .from("shipments")
      .select(costs ? `${PARCEL_COLUMNS}, cost` : PARCEL_COLUMNS)
      .eq("tenant_id", tenant.id)
      .order("shipped_at", { ascending: false })
      .order("number", { ascending: false })
      .limit(300),
    loadShippingSetup(supabase, tenant.id),
    supabase.rpc("shipping_dashboard", {
      p_tenant_id: tenant.id,
      p_from: from.toISOString(),
      p_to: to.toISOString(),
      p_timezone: tenant.timezone,
    }),
  ]);
  if (reportError) console.error("shipping_dashboard failed", reportError.code);
  const parcels = (data ?? []) as unknown as (Parcel & { notify_customer?: boolean })[];
  // What became of undoing voided parcels in the shop. Asked apart and allowed to fail,
  // so the list still opens on a database from before this was kept.
  const { data: undoRows } = await supabase
    .from("shipments")
    .select("id, shop_undo_status, shop_undo_error")
    .eq("tenant_id", tenant.id)
    .neq("shop_undo_status", "none")
    .order("number", { ascending: false })
    .limit(300);
  const undoOf = new Map(
    (
      (undoRows ?? []) as { id: string; shop_undo_status: string; shop_undo_error: string | null }[]
    ).map((row) => [row.id, undoWords(row.shop_undo_status, row.shop_undo_error)]),
  );
  // An order that went in another order's parcel points at it.
  const numberOf = new Map(parcels.map((parcel) => [parcel.id, parcel.number]));
  const report = (reported ?? null) as ShippingDashboard | null;
  const money = (value: number) => formatMoney(Number(value), tenant.currency);
  const signed = (value: number) =>
    `${value < 0 ? "−" : value > 0 ? "+" : ""}${money(Math.abs(value))}`;
  const home = setup.settings.ship_from_country;
  const when = new Intl.DateTimeFormat("en-US", {
    timeZone: tenant.timezone,
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
  const day = new Intl.DateTimeFormat("en-US", {
    timeZone: tenant.timezone,
    month: "short",
    day: "numeric",
  });
  const manager = canManage(role) && entitlements.canWrite;
  const before = BEFORE_WORDS[range];
  const place = (country: string, region: string | null) =>
    country === home
      ? (region ?? countryName(country))
      : [region, countryName(country)].filter(Boolean).join(", ");

  const tiles: Tile[] = [];
  if (report) {
    const n = report.now;
    const b = report.before;
    const plural = (count: number, one: string) => `${count} ${one}${count === 1 ? "" : "s"}`;
    if (costs) {
      const priced = num(n.priced_labels) ?? 0;
      const margin = num(n.margin) ?? 0;
      const hasMargin = priced > 0 && (num(n.paid_orders) ?? 0) > 0;
      tiles.push(
        {
          label: "Shipping margin",
          value: hasMargin ? signed(margin) : "–",
          note: hasMargin
            ? changeWords(margin, num(b.margin), before, { signed: true, format: money })
            : "shows once labels have a cost",
          tone: hasMargin ? (margin < 0 ? "bad" : "good") : null,
        },
        {
          label: "Label spend",
          value: priced > 0 ? money(num(n.spend) ?? 0) : "–",
          note: [plural(n.labels, "label"), changeWords(num(n.spend), num(b.spend), before)]
            .filter(Boolean)
            .join(" · "),
        },
        {
          label: "Shipping collected",
          value: n.orders ? money(num(n.collected) ?? 0) : "–",
          note:
            changeWords(num(n.collected), num(b.collected), before) ??
            "what shoppers paid at checkout",
        },
        {
          label: "Avg label cost",
          value: (() => {
            const avg = per(n.spend, n.priced_labels);
            return avg === null ? "–" : money(avg);
          })(),
          note: changeWords(per(n.spend, n.priced_labels), per(b.spend, b.priced_labels), before),
        },
      );
    } else {
      tiles.push(
        {
          label: "Labels",
          value: String(n.labels),
          note: changeWords(n.labels, b.labels, before),
        },
        {
          label: "Orders sent",
          value: String(n.orders),
          note: changeWords(n.orders, b.orders, before),
        },
      );
    }
    tiles.push({
      label: "Order to ship",
      value: hoursWords(num(n.hours)),
      note: (() => {
        const nowHours = num(n.hours);
        const thenHours = num(b.hours);
        if (nowHours === null) return "from order placed to label";
        if (thenHours === null) return "on average, order placed to label";
        const diff = nowHours - thenHours;
        if (Math.abs(diff) < 1) return `about the same as ${before}`;
        return `${hoursWords(Math.abs(diff))} ${diff < 0 ? "faster" : "slower"} than ${before}`;
      })(),
      tone: null,
    });
    if (costs && (num(n.savings_known) ?? 0) > 0) {
      tiles.push({
        label: "Negotiated savings",
        value: money(num(n.savings) ?? 0),
        note: `off list price on ${plural(num(n.savings_known) ?? 0, "label")}`,
      });
    }
    if (costs && (num(n.compared) ?? 0) > 0) {
      const over = num(n.over_paid) ?? 0;
      tiles.push({
        label: "Labels over paid",
        value: String(over),
        note: `of ${plural(num(n.compared) ?? 0, "order")}: the label cost more than the shopper paid`,
        tone: over > 0 ? "warn" : null,
      });
    }
    if (n.scan_known > 0) {
      const share = Math.round((n.scan_yes / n.scan_known) * 100);
      tiles.push({
        label: "Scan-verified",
        value: `${share}%`,
        note: `${n.scan_yes} of ${plural(n.scan_known, "label")} packed at Scan & pack`,
      });
    }
  }

  // Shipping collected against label spend, week by week: side by side on one
  // scale, collected in the series colour and spend in brick (owner's say).
  const weekly =
    report && costs && report.weeks.length > 0
      ? (() => {
          const points = (pick: (week: ShippingDashboard["weeks"][number]) => number) =>
            report.weeks.map((week) => ({
              key: week.week,
              ...weekLabels(week.week),
              value: pick(week),
            }));
          const shared = prepareSharedTimeCharts(
            [points((w) => num(w.collected) ?? 0), points((w) => num(w.spend) ?? 0)],
            "money",
            tenant.currency,
          );
          const total = (pick: (week: ShippingDashboard["weeks"][number]) => number) =>
            money(report.weeks.reduce((sum, week) => sum + pick(week), 0));
          const net = report.weeks.map((week) =>
            money((num(week.collected) ?? 0) - (num(week.spend) ?? 0)),
          );
          return {
            ticks: shared.ticks,
            net,
            first: {
              name: "Shipping collected",
              total: total((w) => num(w.collected) ?? 0),
              points: shared.series[0],
            },
            second: {
              name: "Label spend",
              total: total((w) => num(w.spend) ?? 0),
              points: shared.series[1],
            },
          };
        })()
      : null;

  const rangeHref = (key: ReportRange) =>
    key === "30"
      ? `/w/${tenant.slug}/shipping/sent`
      : `/w/${tenant.slug}/shipping/sent?range=${key}`;
  const nothingYet = report !== null && report.now.labels === 0 && report.now.orders === 0;

  return (
    <>
      <WidePage />
      <PageHeader
        title="Sent"
        description={
          costs
            ? "What shipping cost you against what shoppers paid, and every parcel you've recorded, newest first."
            : "How much went out, and every parcel you've recorded, newest first."
        }
      />

      {report && (
        <Section
          title="Report"
          description={`${day.format(from)} to ${day.format(new Date(to.getTime() - 1))}, each figure set against ${before}.`}
          actions={
            manager ? (
              <Link
                href={`/w/${tenant.slug}/settings/shipping/import`}
                className="text-meta font-semibold underline underline-offset-2"
              >
                Bring earlier labels across
              </Link>
            ) : null
          }
        >
          <nav aria-label="Report range" className="-mt-1 flex flex-wrap gap-1">
            {REPORT_RANGES.map((key) => (
              <Link
                key={key}
                href={rangeHref(key)}
                scroll={false}
                aria-current={key === range ? "page" : undefined}
                className={cn(
                  "rounded-full px-3 py-1 text-sm whitespace-nowrap transition-colors duration-150",
                  key === range ? "bg-teal font-semibold text-white" : "text-text-2 hover:bg-hover",
                )}
              >
                {RANGE_NAMES[key]}
              </Link>
            ))}
          </nav>

          {nothingYet ? (
            <Card>
              <CardContent className="pt-5">
                <p className="text-muted-foreground text-sm">
                  Nothing went out in these days.{" "}
                  {manager
                    ? "Labels you bought before can be brought across from Settings → Shipping."
                    : ""}
                </p>
              </CardContent>
            </Card>
          ) : (
            <>
              <StatGrid cols={4}>
                {tiles.map((tile) => (
                  <Stat
                    key={tile.label}
                    label={tile.label}
                    value={tile.value}
                    note={tile.note ?? undefined}
                    tone={tile.tone ?? null}
                  />
                ))}
              </StatGrid>

              {weekly && (
                <Card>
                  <CardHeader>
                    <CardTitle as="h3">Shipping collected vs label spend</CardTitle>
                    <CardDescription>
                      Week by week, from Monday. Collected counts each order once, in the week its
                      first label went.
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    <PairedColumns
                      first={weekly.first}
                      second={weekly.second}
                      ticks={weekly.ticks}
                      differences={weekly.net}
                      differenceLabel="Margin"
                      periodHeading="Week"
                    />
                  </CardContent>
                </Card>
              )}

              <div className="grid gap-4 lg:grid-cols-2">
                {report.services.length > 0 && (
                  <Card>
                    <CardHeader>
                      <CardTitle as="h3">By service</CardTitle>
                    </CardHeader>
                    <CardContent>
                      <TableScroll>
                        <Table>
                          <thead>
                            <tr>
                              <Th>Service</Th>
                              <Th numeric>Labels</Th>
                              {costs && <Th numeric>Avg cost</Th>}
                              {costs && <Th numeric>Margin</Th>}
                            </tr>
                          </thead>
                          <tbody>
                            {report.services.map((row) => {
                              const avg = per(row.spend, row.priced_labels);
                              const margin = num(row.margin);
                              return (
                                <tr key={`${row.carrier}-${row.service}`}>
                                  <Td>
                                    {row.carrier}
                                    {row.service && (
                                      <span className="text-muted-foreground text-meta block">
                                        {row.service}
                                      </span>
                                    )}
                                  </Td>
                                  <Td numeric>{row.labels}</Td>
                                  {costs && <Td numeric>{avg === null ? "–" : money(avg)}</Td>}
                                  {costs && (
                                    <Td
                                      numeric
                                      className={cn(
                                        (num(row.priced_labels) ?? 0) > 0 &&
                                          margin !== null &&
                                          margin < 0 &&
                                          "text-brick",
                                      )}
                                    >
                                      {(num(row.priced_labels) ?? 0) > 0 && margin !== null
                                        ? signed(margin)
                                        : "–"}
                                    </Td>
                                  )}
                                </tr>
                              );
                            })}
                          </tbody>
                        </Table>
                      </TableScroll>
                    </CardContent>
                  </Card>
                )}

                {report.destinations.length > 0 && (
                  <Card>
                    <CardHeader>
                      <CardTitle as="h3">Top destinations</CardTitle>
                    </CardHeader>
                    <CardContent>
                      <TableScroll>
                        <Table>
                          <thead>
                            <tr>
                              <Th>Where</Th>
                              <Th numeric>Labels</Th>
                              {costs && <Th numeric>Avg cost</Th>}
                            </tr>
                          </thead>
                          <tbody>
                            {report.destinations.map((row) => {
                              const avg = per(row.spend, row.priced_labels);
                              return (
                                <tr key={`${row.country}-${row.region ?? ""}`}>
                                  <Td>{place(row.country, row.region)}</Td>
                                  <Td numeric>{row.labels}</Td>
                                  {costs && <Td numeric>{avg === null ? "–" : money(avg)}</Td>}
                                </tr>
                              );
                            })}
                          </tbody>
                        </Table>
                      </TableScroll>
                    </CardContent>
                  </Card>
                )}
              </div>

              {report.recent.length > 0 && (
                <Card>
                  <CardHeader>
                    <CardTitle as="h3">Recent labels</CardTitle>
                    <CardDescription>
                      The latest orders sent in these days, one row each.
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    <TableScroll>
                      <Table className={costs ? "min-w-[640px]" : "min-w-[420px]"}>
                        <thead>
                          <tr>
                            <Th sticky>Order</Th>
                            <Th>Customer chose</Th>
                            <Th>Shipped with</Th>
                            {costs && <Th numeric>Paid</Th>}
                            {costs && <Th numeric>Label cost</Th>}
                            {costs && <Th numeric>Margin</Th>}
                          </tr>
                        </thead>
                        <tbody>
                          {report.recent.map((row, index) => {
                            const margin = num(row.margin);
                            const paid = num(row.paid);
                            const cost = num(row.cost);
                            return (
                              <tr key={`${row.order_name ?? ""}-${index}`}>
                                <Td sticky>
                                  {row.order_name ?? "–"}
                                  <span className="text-muted-foreground text-meta block">
                                    {day.format(new Date(row.shipped_at))}
                                    {row.imported ? " · brought across" : ""}
                                  </span>
                                </Td>
                                <Td>{row.chose ?? "–"}</Td>
                                <Td>
                                  {row.carrier ?? "–"}
                                  {row.service && (
                                    <span className="text-muted-foreground text-meta block">
                                      {row.service}
                                      {row.labels && row.labels > 1 ? ` · ${row.labels} boxes` : ""}
                                    </span>
                                  )}
                                </Td>
                                {costs && <Td numeric>{paid === null ? "–" : money(paid)}</Td>}
                                {costs && <Td numeric>{cost === null ? "–" : money(cost)}</Td>}
                                {costs && (
                                  <Td
                                    numeric
                                    className={cn(margin !== null && margin < 0 && "text-brick")}
                                  >
                                    {margin === null ? "–" : signed(margin)}
                                  </Td>
                                )}
                              </tr>
                            );
                          })}
                        </tbody>
                      </Table>
                    </TableScroll>
                  </CardContent>
                </Card>
              )}
            </>
          )}
        </Section>
      )}

      <Section title="Every parcel" description="Newest first. Undone parcels are greyed out.">
        <Card>
          <CardContent className="pt-5">
            {parcels.length === 0 ? (
              <p className="text-muted-foreground text-sm">
                Nothing sent yet. Parcels show here once you record them.
              </p>
            ) : (
              <TableScroll>
                <Table className="min-w-[760px]">
                  <thead>
                    <tr>
                      <Th>Parcel</Th>
                      <Th>To</Th>
                      <Th>Carrier</Th>
                      <Th>Tracking</Th>
                      {costs && <Th numeric>Postage</Th>}
                      <Th>Sent</Th>
                      {manager && <Th aria-label="Undo" />}
                    </tr>
                  </thead>
                  <tbody>
                    {parcels.map((parcel) => {
                      const imported = parcel.source === "import";
                      return (
                        <tr key={parcel.id} className={parcel.voided_at ? "opacity-55" : undefined}>
                          <Td className="tabular-nums">
                            {imported ? (parcel.order_name ?? "–") : parcel.number}
                            {!imported && parcel.order_name && (
                              <span className="text-muted-foreground text-meta block">
                                {parcel.order_name}
                              </span>
                            )}
                            {parcel.merged_with && (
                              <span className="text-muted-foreground text-meta block">
                                went in parcel{" "}
                                {numberOf.get(parcel.merged_with) ?? "with another order"}
                              </span>
                            )}
                            {!parcel.merged_with && parcel.order_name?.includes(" + ") && (
                              <span className="text-muted-foreground text-meta block">
                                sent together
                              </span>
                            )}
                          </Td>
                          <Td>
                            <span className="font-read">{parcel.recipient ?? "–"}</span>
                            <span className="text-muted-foreground text-meta block">
                              {parcel.destination}
                            </span>
                          </Td>
                          <Td>
                            {parcel.carrier}
                            <span className="text-muted-foreground text-meta block">
                              {parcel.service}
                            </span>
                          </Td>
                          <Td>
                            {parcel.tracking_url ? (
                              <a
                                href={parcel.tracking_url}
                                className="text-ochre-text font-medium hover:underline"
                                rel="noreferrer"
                                target="_blank"
                              >
                                {parcel.tracking_number}
                              </a>
                            ) : (
                              <span className="break-all">{parcel.tracking_number || "–"}</span>
                            )}
                            <span className="mt-0.5 flex flex-wrap gap-1">
                              {imported && <Badge>Brought across</Badge>}
                              {parcel.voided_at && !parcel.label_refund_status && (
                                <Badge>Undone</Badge>
                              )}
                              {parcel.voided_at && parcel.label_refund_status && (
                                <Badge tone="waiting">Label voided · refund requested</Badge>
                              )}
                              {parcel.label_mode === "test" && (
                                <Badge tone="waiting">Test label</Badge>
                              )}
                              {parcel.voided_at && undoOf.get(parcel.id) && (
                                <span title={undoOf.get(parcel.id)!.detail ?? undefined}>
                                  <Badge tone={undoOf.get(parcel.id)!.tone}>
                                    {undoOf.get(parcel.id)!.text}
                                  </Badge>
                                </span>
                              )}
                              {!parcel.voided_at && parcel.shop_status === "sent" && (
                                <Badge tone="good">Marked in shop</Badge>
                              )}
                              {!parcel.voided_at &&
                                ["pending", "sending"].includes(parcel.shop_status) && (
                                  <Badge tone="open">Telling your shop</Badge>
                                )}
                              {!parcel.voided_at && parcel.shop_status === "failed" && (
                                <Badge tone="bad">Shop not updated</Badge>
                              )}
                            </span>
                            {!parcel.voided_at && parcel.shop_status === "failed" && (
                              <span className="text-muted-foreground text-meta block">
                                {parcel.shop_error}
                              </span>
                            )}
                            {!parcel.voided_at && parcel.label_url && (
                              <a
                                href={parcel.label_url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-ochre-text text-meta block font-medium hover:underline"
                              >
                                Print label
                              </a>
                            )}
                          </Td>
                          {costs && (
                            <Td numeric>
                              {parcel.cost == null
                                ? "–"
                                : formatMoney(Number(parcel.cost), tenant.currency)}
                            </Td>
                          )}
                          <Td className="whitespace-nowrap">
                            {when.format(new Date(parcel.shipped_at))}
                          </Td>
                          {manager && (
                            <Td className="text-right">
                              {/* An order that rode along is undone from the parcel it went in;
                                  history brought across has nothing to undo in a shop. */}
                              {!parcel.voided_at && !parcel.merged_with && !imported && (
                                <VoidButton
                                  slug={tenant.slug}
                                  shipmentId={parcel.id}
                                  label={Boolean(parcel.label_provider)}
                                  source={parcel.label_provider}
                                  inShop={{
                                    sent: parcel.shop_status === "sent",
                                    emailed:
                                      parcel.shop_status === "sent" &&
                                      parcel.notify_customer === true,
                                    canUndo: setup.canSend,
                                  }}
                                />
                              )}
                            </Td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </Table>
              </TableScroll>
            )}
          </CardContent>
        </Card>
      </Section>

      {entitlements.canWrite && (
        <Card>
          <CardHeader>
            <CardTitle>Record a parcel that isn&apos;t an order</CardTitle>
            <CardDescription>A replacement, a sample, something for a stockist.</CardDescription>
          </CardHeader>
          <CardContent>
            <ParcelForm
              slug={tenant.slug}
              orderId={null}
              lines={[]}
              defaultCarrier={setup.settings.default_carrier}
              shopOffered={false}
              shopDefault={false}
              notifyDefault={false}
              currency={tenant.currency}
            />
          </CardContent>
        </Card>
      )}
    </>
  );
}
