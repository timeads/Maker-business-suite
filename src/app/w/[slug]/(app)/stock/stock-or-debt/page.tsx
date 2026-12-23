import type { Metadata } from "next";
import Link from "next/link";
import { Badge, type BadgeTone } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { Section } from "@/components/ui/section";
import { Stat, StatGrid } from "@/components/ui/stat";
import { Table, TableScroll, Td, Th } from "@/components/ui/table";
import { loadDebtBook } from "@/lib/dashboard/debt/data";
import { formatMoney } from "@/lib/dashboard/format";
import {
  percentFromBp,
  returnItems,
  stockOrDebt,
  VERDICT_WORDS,
  type ItemReturn,
  type Verdict,
} from "@/lib/stock/stock-or-debt";
import { createClient } from "@/lib/supabase/server";
import { canManage } from "@/lib/tenants";
import { loadStock } from "../data";
import { stockAccess } from "../gate";

export const metadata: Metadata = { title: "Stock or debt" };

const TONE: Record<Verdict, BadgeTone> = {
  protect: "good",
  worth: "open",
  below: "waiting",
  unknown: "closed",
};
const HEALTH_WORDS = {
  out: "Out",
  under: "Running low",
  healthy: "Fine",
  over: "Too much",
  nosales: "Not selling",
} as const;
// The full list is on the page itself; past this many the rest are counted.
const LIST_LIMIT = 300;

export default async function StockOrDebtPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const access = await stockAccess(slug, `/w/${slug}/stock/stock-or-debt`);
  if (!access.ok) return access.upsell;
  const { tenant, role, entitlements } = access;
  const header = (
    <PageHeader
      title="Stock or debt"
      description="Which items earn more on every dollar on the shelf than your debt costs, and how much a month to put into stock before the rest goes to paying debt down."
    />
  );
  if (!canManage(role) || entitlements.seesCosts !== true) {
    return (
      <>
        {header}
        <p className="text-muted-foreground text-sm">Stock or debt is for owners and admins.</p>
      </>
    );
  }

  const supabase = await createClient();
  const [stock, debts] = await Promise.all([
    loadStock(supabase, tenant),
    // Debts are owners' and admins' and need Money; without it there are none.
    entitlements.can("module.dashboard")
      ? loadDebtBook(supabase, tenant.id)
          .then((book) => book.debts)
          .catch(() => [])
      : Promise.resolve([]),
  ]);
  const result = stockOrDebt(
    returnItems(stock.rows, stock.settings.review_buffer_days),
    debts.map((d) => ({
      name: d.name,
      rateBp: d.rateBp,
      needsRate: d.needsRate,
      balance: d.balance,
      status: d.status,
    })),
  );
  const money = (cents: number) => formatMoney(cents / 100, tenant.currency, false, true);
  const base = `/w/${tenant.slug}`;
  const count = (units: number) => units.toLocaleString("en-US");
  const counts = (verdict: Verdict) => result.items.filter((i) => i.verdict === verdict).length;
  const dearest = result.dearest;
  const shown = result.items.slice(0, LIST_LIMIT);

  return (
    <>
      {header}

      {dearest ? (
        <p className="font-read text-sm">
          Your dearest debt is <strong>{dearest.name}</strong> at{" "}
          <strong>{percentFromBp(dearest.rateBp)}</strong> a year, with{" "}
          {money(dearest.balanceCents)} owed. A dollar in stock is worth keeping there when the item
          earns more than that on it in a year.
          {result.debtsWithoutRate > 0 && (
            <>
              {" "}
              {result.debtsWithoutRate} debt{result.debtsWithoutRate === 1 ? " has" : "s have"} no
              rate yet:{" "}
              <Link className="text-link underline" href={`${base}/dashboard/debts/accounts`}>
                add {result.debtsWithoutRate === 1 ? "it" : "them"}
              </Link>{" "}
              in case one costs more.
            </>
          )}
        </p>
      ) : (
        <Card>
          <CardHeader>
            <CardTitle as="h3">No debt rate to compare with</CardTitle>
            <CardDescription>
              {entitlements.can("module.dashboard") ? (
                <>
                  Add your debts and their rates on{" "}
                  <Link className="text-link underline" href={`${base}/dashboard/debts/accounts`}>
                    Money → Debts
                  </Link>
                  . Until then every item that sells at a profit counts as worth stocking.
                </>
              ) : (
                "Debts live in Money, which isn't open here. Every item that sells at a profit counts as worth stocking."
              )}
            </CardDescription>
          </CardHeader>
        </Card>
      )}

      <StatGrid cols={5}>
        <Stat
          label="Stock budget a month"
          value={money(result.monthlyBudgetCents)}
          note="Buying back a month of sales of the items that earn more than your debt costs"
        />
        <Stat
          label="Could go to debt instead"
          value={money(result.monthlyBelowCents)}
          tone={result.monthlyBelowCents > 0 ? "warn" : null}
          note={`A month of the ${counts("below")} item${counts("below") === 1 ? "" : "s"} that earn less: buy only what's needed`}
        />
        <Stat
          label="Order these first"
          value={money(result.orderFirstCents)}
          tone={result.weeklyLostCents > 0 ? "bad" : null}
          note={
            result.weeklyLostCents > 0
              ? `${money(result.weeklyLostCents)} of margin a week lost while they're out`
              : `${result.orderFirst.length} item${result.orderFirst.length === 1 ? "" : "s"} to order in the next two weeks`
          }
        />
        <Stat
          label="Cash sitting above need"
          value={money(result.cashToFreeCents)}
          note="Overstock and items that stopped selling, at cost: selling it down frees it once"
        />
        <Stat
          label="Already on its way"
          value={money(result.onOrderCents)}
          note="Sent orders still to arrive, at cost: already counted before anything more is suggested"
        />
      </StatGrid>

      <Section
        title="Order these first"
        description="Items worth stocking whose reorder date is in the next two weeks, the same dates as Everything (they count what's on its way): out first, then your best sellers, then the most margin a week. The amount is the reorder list's own."
      >
        <p className="text-sm">
          <Link className="text-link underline" href={`${base}/stock/items?show=due`}>
            Open these on Everything
          </Link>{" "}
          to tick them and draft an order.
        </p>
        {result.orderFirst.length === 0 ? (
          <p className="text-muted-foreground text-sm">
            Nothing worth stocking needs ordering in the next two weeks.
          </p>
        ) : (
          <TableScroll>
            <Table>
              <thead>
                <tr>
                  <Th>Item</Th>
                  <Th>Stock</Th>
                  <Th numeric>On hand</Th>
                  <Th numeric>On its way</Th>
                  <Th numeric>Order more</Th>
                  <Th numeric>At cost</Th>
                  <Th numeric>Margin a week</Th>
                  <Th numeric>Yearly return</Th>
                </tr>
              </thead>
              <tbody>
                {result.orderFirst.map((item) => (
                  <tr key={item.id}>
                    <Td>
                      <ItemName item={item} base={base} />
                    </Td>
                    <Td>
                      <Badge
                        tone={
                          item.health === "out"
                            ? "bad"
                            : item.health === "under"
                              ? "waiting"
                              : "open"
                        }
                      >
                        {HEALTH_WORDS[item.health]}
                      </Badge>
                    </Td>
                    <Td numeric>{count(item.onHand)}</Td>
                    <Td numeric>{item.onOrder > 0 ? count(item.onOrder) : "–"}</Td>
                    <Td numeric>{count(item.suggestedQty)}</Td>
                    <Td numeric>{money(item.orderCents)}</Td>
                    <Td numeric>{money(item.weeklyMarginCents)}</Td>
                    <Td numeric>{item.returnBp === null ? "–" : percentFromBp(item.returnBp)}</Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </TableScroll>
        )}
        {result.coming.length > 0 && (
          <>
            <h3 className="text-title-sm mt-2">Already on its way</h3>
            <p className="text-muted-foreground text-sm">
              Out or running low, but what you&apos;ve ordered covers them for now: nothing to buy
              until their reorder date.
            </p>
            <TableScroll>
              <Table>
                <thead>
                  <tr>
                    <Th>Item</Th>
                    <Th>Stock</Th>
                    <Th numeric>On hand</Th>
                    <Th numeric>On its way</Th>
                    <Th numeric>At cost</Th>
                    <Th numeric>Margin a week</Th>
                  </tr>
                </thead>
                <tbody>
                  {result.coming.map((item) => (
                    <tr key={item.id}>
                      <Td>
                        <ItemName item={item} base={base} />
                      </Td>
                      <Td>
                        <Badge tone={item.health === "out" ? "bad" : "waiting"}>
                          {HEALTH_WORDS[item.health]}
                        </Badge>
                      </Td>
                      <Td numeric>{count(item.onHand)}</Td>
                      <Td numeric>{count(item.onOrder)}</Td>
                      <Td numeric>{money(item.onOrderCents)}</Td>
                      <Td numeric>{money(item.weeklyMarginCents)}</Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </TableScroll>
          </>
        )}
        <p className="text-muted-foreground text-sm">
          Whatever is left after this and your usual buying can go to{" "}
          <Link className="text-link underline" href={`${base}/dashboard/debts`}>
            your payoff plan
          </Link>
          .
        </p>
      </Section>

      <Section
        title="Every item"
        description={`${counts("protect")} to keep in stock first, ${counts("worth")} worth stocking, ${counts("below")} earning less than your debt costs, ${counts("unknown")} we can't tell yet.`}
      >
        <TableScroll>
          <Table>
            <thead>
              <tr>
                <Th>Item</Th>
                <Th>What to do</Th>
                <Th numeric>On hand</Th>
                <Th numeric>On its way</Th>
                <Th numeric>Margin</Th>
                <Th numeric>Days on the shelf</Th>
                <Th numeric>Yearly return</Th>
                <Th numeric>A month&apos;s buying</Th>
                <Th numeric>Above need</Th>
              </tr>
            </thead>
            <tbody>
              {shown.map((item) => (
                <tr key={item.id}>
                  <Td>
                    <ItemName item={item} base={base} />
                  </Td>
                  <Td>
                    <Badge tone={TONE[item.verdict]}>
                      {item.missing ?? VERDICT_WORDS[item.verdict]}
                    </Badge>
                  </Td>
                  <Td numeric>{count(item.onHand)}</Td>
                  <Td numeric>{item.onOrder > 0 ? count(item.onOrder) : "–"}</Td>
                  <Td numeric>
                    {item.marginCents === null || item.costCents === null
                      ? "–"
                      : `${money(item.marginCents)} · ${Math.round((item.marginCents / item.costCents) * 100)}%`}
                  </Td>
                  <Td numeric>{item.daysHeld ?? "–"}</Td>
                  <Td numeric>{item.returnBp === null ? "–" : percentFromBp(item.returnBp)}</Td>
                  <Td numeric>{item.monthlyBuyCents > 0 ? money(item.monthlyBuyCents) : "–"}</Td>
                  <Td numeric>
                    {item.cashAboveNeedCents > 0 ? money(item.cashAboveNeedCents) : "–"}
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        </TableScroll>
        {result.items.length > shown.length && (
          <p className="text-muted-foreground text-sm">
            And {result.items.length - shown.length} more with less margin a week.
          </p>
        )}
      </Section>

      <Section title="How this is worked out">
        <Card>
          <CardContent className="font-read flex flex-col gap-2 pt-5 text-sm">
            <p>
              <strong>Yearly return</strong> is the margin on a dollar of cost times how many times
              a year that dollar comes back. One order of an item lasts its cover (or longer, when a
              case or a smallest order is more than that), so about half of it sits on the shelf,
              plus the safety stock and your review buffer. That&apos;s the days on the shelf.
            </p>
            <p>
              <strong>Keep in stock first</strong> is a best seller (the top fifth by revenue over
              90 days) that earns more than your dearest debt costs. <strong>Worth stocking</strong>{" "}
              earns more too. <strong>Earns less than your debt costs</strong>: each dollar put into
              it does more paying that debt down, so buy only what you need and let any extra run
              down.
            </p>
            <p>
              Costs and sales rates are the reorder list&apos;s own: sold-out days are left out of
              the rate, and the cost is yours, else what deliveries cost, else the shop&apos;s.
              What&apos;s on its way is every sent order still to arrive: it pushes the reorder date
              later and comes off what to order more of, so a delivery already coming is never
              bought twice. &quot;Order these first&quot; is Everything&apos;s &quot;Order now&quot;
              list, less the items that earn less than your debt costs. Nothing here is saved, and
              nothing is ordered or paid by this page.
            </p>
          </CardContent>
        </Card>
      </Section>
    </>
  );
}

function ItemName({ item, base }: { item: ItemReturn; base: string }) {
  return (
    <span className="flex flex-wrap items-center gap-2">
      <Link className="text-link" href={`${base}/stock/items/${item.id}`}>
        {item.name}
      </Link>
      {item.topSeller && <Badge tone="good">Best seller</Badge>}
    </span>
  );
}
