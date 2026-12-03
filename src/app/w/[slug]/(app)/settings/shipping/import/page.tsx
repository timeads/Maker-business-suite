import type { Metadata } from "next";
import { SectionHeading } from "@/components/settings/section-heading";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableScroll, Td, Th } from "@/components/ui/table";
import { isShippingImportFormat } from "@/lib/shipping/import/history";
import { SHIPPING_IMPORT_TITLES, shippingCountLines } from "@/lib/shipping/import/words";
import { createClient } from "@/lib/supabase/server";
import { canManage } from "@/lib/tenants";
import { shippingAccess } from "../../../shipping/gate";
import { ShippingManagersOnly } from "../managers-only";
import { ShippingImporter } from "./importer";

export const metadata: Metadata = { title: "Bring your shipping history across" };

const GUIDE: { title: string; about: string; columns: [string, string][] }[] = [
  {
    title: SHIPPING_IMPORT_TITLES.redo,
    about:
      "Redo writes one row for each box. We add each order's boxes up: the label cost is every box's rate together, and what the shopper paid for shipping is counted once. The customer's name is never read.",
    columns: [
      ["Order", "The order number, like #1001. Boxes with the same number are one order."],
      ["Order Date", "When the order was placed."],
      ["Shipped Date", "When the box went out."],
      ["Tracking Number", "The box's tracking number."],
      ["Shipping Selection", "What the shopper chose at checkout."],
      ["Rate", "What the box's label cost."],
      ["Shipping Paid by Customer", "What the shopper paid for shipping (once per order)."],
      ["Delivery Status", "A box marked voided or cancelled isn't counted."],
    ],
  },
  {
    title: SHIPPING_IMPORT_TITLES.helpdesk,
    about:
      "One row for each label. Labels it bought through Redo are kept by order, the same way as Redo's own file, so you can bring both files in without counting anything twice. Voided labels are kept as undone and never count.",
    columns: [
      ["id", "The label's own number in the earlier app."],
      ["order_name, order_id", "The order, matched to your shop's records."],
      ["carrier, service_name", "Who carried it and how."],
      ["tracking_numbers", "Every box's number, with spaces between."],
      ["boxes, cost, list_cost", "How many boxes, what the label cost, and its list price."],
      ["shipping_paid", "What the shopper paid for shipping."],
      ["order_created_at, created_at", "When the order was placed and the label bought."],
      ["requested_service", "What the shopper chose at checkout."],
      ["dest_state, dest_country", "Where it went."],
      ["scan_verified", "1 when it was scanned as it was packed."],
      ["source, status, voided_at", "Redo labels, and voided ones."],
    ],
  },
];

/** Settings → Shipping → Bring your shipping history across. Owners and admins. */
export default async function ShippingImportPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const access = await shippingAccess(slug, `/w/${slug}/settings/shipping/import`);
  if (!access.ok) return access.upsell;
  const { tenant, role, entitlements } = access;
  const heading = (
    <SectionHeading
      back={{ href: `/w/${tenant.slug}/shipping`, label: "Shipping" }}
      title="Bring your shipping history across"
      description="Labels you bought before, from Redo or your earlier app, so Sent and Money show the whole picture."
    />
  );
  if (!canManage(role)) {
    return (
      <>
        {heading}
        <ShippingManagersOnly />
      </>
    );
  }

  const supabase = await createClient();
  const { data: past } = await supabase
    .from("shipping_imports")
    .select("id, format, file_name, counts, created_at")
    .eq("tenant_id", tenant.id)
    .order("created_at", { ascending: false })
    .limit(30);
  const when = new Intl.DateTimeFormat("en-US", {
    timeZone: tenant.timezone,
    dateStyle: "medium",
    timeStyle: "short",
  });

  return (
    <>
      {heading}
      <Card>
        <CardHeader>
          <CardTitle>Bring in a file</CardTitle>
          <CardDescription>
            You&apos;ll see what a file would change before anything is saved. Bringing the same
            file in twice changes nothing, and the file itself isn&apos;t kept. History is only
            history: nothing is ever sent to your shop, and your to-ship list stays as it is.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {entitlements.canWrite ? (
            <ShippingImporter slug={tenant.slug} />
          ) : (
            <p className="text-muted-foreground text-sm">
              This workspace is read-only because its plan has ended. Pick a plan to bring history
              in.
            </p>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>What each file needs</CardTitle>
          <CardDescription>
            We tell the two apart by the column names on the first line. Capitals and spaces in them
            don&apos;t matter, and columns we don&apos;t know are ignored. Dates without a time zone
            are read on your workspace&apos;s clock.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-2">
          {GUIDE.map((guide) => (
            <details key={guide.title} className="border-border rounded-lg border px-3 py-2">
              <summary className="cursor-pointer text-sm font-semibold">{guide.title}</summary>
              <p className="font-read text-muted-foreground mt-2 text-sm">{guide.about}</p>
              <TableScroll className="mt-2">
                <Table>
                  <thead>
                    <tr>
                      <Th>Column</Th>
                      <Th>What it&apos;s used for</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {guide.columns.map(([name, about]) => (
                      <tr key={name}>
                        <Td className="text-meta font-mono">{name}</Td>
                        <Td className="font-read">{about}</Td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
              </TableScroll>
            </details>
          ))}
        </CardContent>
      </Card>

      {(past ?? []).length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>What&apos;s been brought in</CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="divide-border flex flex-col divide-y text-sm">
              {(past ?? []).map((row) => {
                const format = String(row.format);
                return (
                  <li key={row.id as string} className="flex flex-wrap gap-x-4 gap-y-1 py-2">
                    <span className="w-48 font-semibold">
                      {isShippingImportFormat(format) ? SHIPPING_IMPORT_TITLES[format] : format}
                    </span>
                    <span className="font-read min-w-0 flex-1 basis-56">
                      {isShippingImportFormat(format)
                        ? shippingCountLines(format, row.counts as never, true).join("; ")
                        : ""}
                      {row.file_name ? (
                        <span className="text-muted-foreground"> · {row.file_name as string}</span>
                      ) : null}
                    </span>
                    <span className="text-muted-foreground">
                      {when.format(new Date(row.created_at as string))}
                    </span>
                  </li>
                );
              })}
            </ul>
          </CardContent>
        </Card>
      )}
    </>
  );
}
