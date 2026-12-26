import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { listCsv, type ListExportRow } from "@/lib/email-list/csv";
import { getEntitlements } from "@/lib/entitlements";
import { createClient } from "@/lib/supabase/server";
import { canManage, getTenantContext } from "@/lib/tenants";

/** Rows read per request (the database hands out at most this many at once). */
const CHUNK = 1000;
/** The list's own limit. */
const MAX = 100_000;

/** Your list as a spreadsheet, for owners and admins: everyone, whatever their status. */
export async function GET(_request: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const user = await requireUser(`/w/${slug}/social/emails/list`);
  const ctx = await getTenantContext(slug, user.id);
  const missing = new NextResponse("Not found", { status: 404 });
  if (!ctx) return missing;
  const entitlements = await getEntitlements(ctx.tenant.id);
  if (!entitlements.can("module.social")) return missing;
  if (!canManage(ctx.role)) {
    return new NextResponse("Only owners and admins can download the list.", { status: 403 });
  }

  const supabase = await createClient();
  const rows: ListExportRow[] = [];
  for (let from = 0; from < MAX; from += CHUNK) {
    const { data, error } = await supabase
      .from("subscribers")
      .select(
        "email, name, status, source, tags, consent_at, consent_text, confirmed_at, unsubscribed_at",
      )
      .eq("tenant_id", ctx.tenant.id)
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
      .range(from, from + CHUNK - 1);
    if (error) {
      return new NextResponse("We couldn't read your list. Try again in a moment.", {
        status: 500,
      });
    }
    const chunk = (data ?? []) as ListExportRow[];
    rows.push(...chunk);
    if (chunk.length < CHUNK) break;
  }

  const day = new Intl.DateTimeFormat("en-CA", { timeZone: ctx.tenant.timezone }).format(
    new Date(),
  );
  return new NextResponse(listCsv(rows), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="your-list-${day}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
