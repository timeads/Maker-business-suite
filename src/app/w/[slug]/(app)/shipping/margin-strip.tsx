import Link from "next/link";
import { Stat, StatGrid } from "@/components/ui/stat";
import { formatMoney } from "@/lib/dashboard/format";

/** The part of `shipping_report` the strip shows. */
export type MarginReport = {
  parcels: number;
  postage: number;
  collected: number;
  margin: number;
};

/**
 * The last 30 days of shipping at a glance on To ship: what postage cost,
 * what shoppers paid for shipping and the difference, with the full report
 * on Sent. Shown only to those who see costs; the page decides that.
 */
export function MarginStrip({
  report,
  currency,
  href,
}: {
  report: MarginReport | null;
  currency: string;
  href: string;
}) {
  if (!report || report.parcels === 0) return null;
  const money = (value: number) => formatMoney(Number(value), currency);
  const margin = Number(report.margin);
  return (
    <section aria-labelledby="margin-strip-title" className="flex flex-col gap-2">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="margin-strip-title" className="text-title-sm">
          Shipping, last 30 days
        </h2>
        <Link href={href} className="text-meta font-semibold underline underline-offset-2">
          See the full report
        </Link>
      </div>
      <StatGrid cols={3} className="grid-cols-3">
        <Stat
          label="Postage spent"
          value={money(report.postage)}
          note={`${report.parcels} ${report.parcels === 1 ? "parcel" : "parcels"}`}
        />
        <Stat label="Shoppers paid" value={money(report.collected)} note="for shipping" />
        <Stat
          label="Margin"
          value={money(margin)}
          tone={margin < 0 ? "bad" : null}
          note={margin < 0 ? "shipping cost you more than it brought in" : "kept after postage"}
        />
      </StatGrid>
    </section>
  );
}
