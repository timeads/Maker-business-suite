import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import type { IncomingParcel } from "@/lib/stock/data";
import { ParcelButtons } from "./home-parts";

const day = (value: string) =>
  new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric" }).format(
    new Date(`${value}T12:00:00Z`),
  );

/**
 * One card per tracking number still travelling on an open order: where it
 * is, when it's due, which order and what's in it (TuftStock's dashboard
 * cards). Drawn on Stock and on Home alike.
 */
export function ParcelCards({
  slug,
  parcels,
  canEdit,
}: {
  slug: string;
  parcels: IncomingParcel[];
  canEdit: boolean;
}) {
  const stock = `/w/${slug}/stock`;
  return (
    <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
      {parcels.map((parcel) => (
        <li
          key={parcel.id}
          className="border-border bg-card flex flex-col gap-2 rounded-lg border p-3 text-sm"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Badge tone={parcel.late ? "bad" : parcel.status.tone}>
              {parcel.late && parcel.status.label !== "Late"
                ? `${parcel.status.label}, late`
                : parcel.status.label}
            </Badge>
            <span className="text-muted-foreground text-xs">
              {parcel.expectedOn ? `Due ${day(parcel.expectedOn)}` : "No date yet"}
            </span>
          </div>
          <div>
            <span className="font-semibold">{parcel.carrier || "Carrier not set"}</span>{" "}
            {parcel.url ? (
              <a
                href={parcel.url}
                target="_blank"
                rel="noreferrer"
                className="text-link font-mono text-xs underline-offset-2 hover:underline"
              >
                {parcel.tracking}
              </a>
            ) : (
              <span className="font-mono text-xs">{parcel.tracking}</span>
            )}
            <span className="text-muted-foreground block text-xs">
              <Link
                href={`${stock}/orders/${parcel.orderNumber}`}
                className="font-mono hover:underline"
              >
                {parcel.orderReference}
              </Link>{" "}
              · {parcel.supplierName}
            </span>
          </div>
          {parcel.items.length > 0 ? (
            <p className="font-read text-xs">
              {parcel.items.map((item) => `${item.quantity} × ${item.name}`).join(", ")}
            </p>
          ) : (
            <p className="text-muted-foreground text-xs">
              What&apos;s in it hasn&apos;t been said yet
            </p>
          )}
          {parcel.note && <p className="text-muted-foreground font-read text-xs">{parcel.note}</p>}
          {canEdit && (
            <div className="mt-auto">
              <ParcelButtons
                slug={slug}
                orderId={parcel.orderId}
                shipmentId={parcel.id}
                canCheck={parcel.canCheck}
              />
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}
