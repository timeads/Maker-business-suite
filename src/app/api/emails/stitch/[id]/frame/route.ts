import { NextResponse } from "next/server";
import { getEntitlements } from "@/lib/entitlements";
import { stitchFrameCsp, stitchFramePage } from "@/lib/stitch/frame";
import { createClient } from "@/lib/supabase/server";

/**
 * A Stitch design's page, for the measuring frame on the design's page
 * (docs/stitch-emails.md). Read as the signed-in member, so row-level
 * security decides whether it is theirs; anyone else gets "Not found". The
 * page runs in a sandbox of its own under a tight policy (lib/stitch/frame.ts).
 */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const missing = () => new NextResponse("Not found", { status: 404 });
  if (!/^[0-9a-f-]{36}$/i.test(id)) return missing();
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return missing();
  const { data } = await supabase
    .from("stitch_designs")
    .select("tenant_id, html")
    .eq("id", id)
    .maybeSingle();
  const design = data as { tenant_id: string; html: string | null } | null;
  if (!design?.html) return missing();
  if (!(await getEntitlements(design.tenant_id)).can("module.social")) return missing();
  const nonce = Buffer.from(crypto.getRandomValues(new Uint8Array(18))).toString("base64");
  return new NextResponse(stitchFramePage(design.html, nonce), {
    headers: {
      "content-type": "text/html; charset=utf-8",
      "content-security-policy": stitchFrameCsp(nonce),
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
      "referrer-policy": "no-referrer",
    },
  });
}
