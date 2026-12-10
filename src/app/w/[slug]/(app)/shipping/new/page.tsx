import type { Metadata } from "next";
import { PageHeader } from "@/components/ui/page-header";
import { calcStart } from "@/lib/shipping/by-hand";
import { createClient } from "@/lib/supabase/server";
import { loadBoxes } from "../data";
import { shippingAccess } from "../gate";
import { NewShipmentForm } from "./new-shipment-form";

export const metadata: Metadata = { title: "New shipment" };

export default async function NewShipmentPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { slug } = await params;
  const access = await shippingAccess(slug, `/w/${slug}/shipping/new`);
  if (!access.ok) return access.upsell;
  const { tenant } = access;
  const supabase = await createClient();
  const [boxes, query] = await Promise.all([loadBoxes(supabase, tenant.id), searchParams]);
  const start = calcStart(
    query,
    boxes.map((box) => box.id),
  );
  const fromCalculator = Object.keys(query).some((name) =>
    ["zip", "box", "lb", "oz", "service"].includes(name),
  );
  return (
    <>
      <PageHeader
        title="New shipment"
        description="Send something that isn't a shop order: a gift, a replacement, a sample. It joins the to-ship list, and you buy its label like any other."
      />
      <NewShipmentForm
        slug={tenant.slug}
        start={start}
        fromCalculator={fromCalculator}
        boxes={boxes.map((box) => ({
          id: box.id,
          name: box.name,
          length: String(Number(box.length_in)),
          width: String(Number(box.width_in)),
          height: String(Number(box.height_in)),
        }))}
      />
    </>
  );
}
