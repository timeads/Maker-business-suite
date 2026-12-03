import type { WidgetData } from "@/lib/dashboard/data";
import { Table, TableScroll, Td, Th } from "@/components/ui/table";
import { formatMoney } from "@/lib/dashboard/format";
import { cn } from "@/lib/utils";

/** A row's name: read with its figures, and kept in view while a wide table slides. */
const ROW_HEAD =
  "border-border/60 bg-card sticky left-0 z-[1] border-b py-2 pr-3 text-left align-top font-normal";

type ProfitData = Extract<WidgetData, { type: "profit_by_line" }>;

/**
 * Profit by line as a table: each step of the sum in its own column, so
 * every figure on the bars can be followed back to where it came from.
 */
export function ProfitTable({ data, currency }: { data: ProfitData; currency: string }) {
  const money = (cents: number) => formatMoney(cents / 100, currency);
  const less = (cents: number) => (cents === 0 ? "–" : `−${money(cents)}`);
  const withCogs = data.cogs === "shop_item_costs";
  const source = new Map(data.sources.map((row) => [row.id, row]));
  const withBooks = data.sources.some((row) => row.books !== 0);
  const withTyped = data.sources.some((row) => row.typed !== 0);
  const total = (pick: (row: ProfitData["rows"][number]) => number) =>
    data.rows.reduce((sum, row) => sum + pick(row), 0);
  return (
    <details className="text-sm">
      <summary className="text-muted-foreground hover:text-foreground cursor-pointer text-xs">
        See each step as a table
      </summary>
      <TableScroll className="mt-3">
        <Table className="min-w-[34rem]">
          <caption className="sr-only">How each line&apos;s profit is worked out</caption>
          <thead>
            <tr>
              <Th sticky>Line</Th>
              <Th numeric>Revenue</Th>
              {withBooks && <Th numeric>of it from your books</Th>}
              {withTyped && <Th numeric>of it typed in</Th>}
              {withCogs && <Th numeric>Cost of goods</Th>}
              <Th numeric>Its expenses</Th>
              <Th numeric>Share of shared</Th>
              <Th numeric>Monthly costs</Th>
              <Th numeric>Profit</Th>
            </tr>
          </thead>
          <tbody>
            {data.rows.map((row) => (
              <tr key={row.id}>
                <th scope="row" className={ROW_HEAD}>
                  {row.name}
                </th>
                <Td numeric>{money(row.revenue)}</Td>
                {withBooks && <Td numeric>{money(source.get(row.id)?.books ?? 0)}</Td>}
                {withTyped && <Td numeric>{money(source.get(row.id)?.typed ?? 0)}</Td>}
                {withCogs && <Td numeric>{less(row.cogs ?? 0)}</Td>}
                <Td numeric>{less(row.direct)}</Td>
                <Td numeric>{less(row.shared)}</Td>
                <Td numeric>{less(row.monthly)}</Td>
                <Td numeric className="font-medium">
                  {money(row.profit)}
                </Td>
              </tr>
            ))}
          </tbody>
          <tfoot className="font-medium">
            <tr>
              <th scope="row" className={cn(ROW_HEAD, "font-medium")}>
                All lines
              </th>
              <Td numeric>{money(total((row) => row.revenue))}</Td>
              {withBooks && (
                <Td numeric>{money(data.sources.reduce((sum, row) => sum + row.books, 0))}</Td>
              )}
              {withTyped && (
                <Td numeric>{money(data.sources.reduce((sum, row) => sum + row.typed, 0))}</Td>
              )}
              {withCogs && <Td numeric>{less(total((row) => row.cogs ?? 0))}</Td>}
              <Td numeric>{less(total((row) => row.direct))}</Td>
              <Td numeric>{less(total((row) => row.shared))}</Td>
              <Td numeric>{less(total((row) => row.monthly))}</Td>
              <Td numeric>{money(data.profit)}</Td>
            </tr>
          </tfoot>
        </Table>
      </TableScroll>
      <p className="text-muted-foreground mt-2 text-xs">
        {withCogs
          ? "Cost of goods comes from the item costs in your shop, where an item has one. "
          : "Cost of goods is counted in the expenses you sort into each line. "}
        {data.monthlyCosts > 0
          ? "Monthly costs are the ones you set in Settings, counted by the day for part of a month."
          : "No monthly costs set yet (rent split between lines, help, your own salary)."}
        {data.changedMonths > 0
          ? ` ${data.changedMonths === 1 ? "One month in this period has" : `${data.changedMonths} months in this period have`} a monthly cost typed in for that month alone.`
          : ""}
        {withTyped
          ? " Revenue typed in is for sales that reached neither your shop nor your books."
          : ""}
      </p>
    </details>
  );
}
