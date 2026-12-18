import { NextResponse } from "next/server";
import { getEntitlements } from "@/lib/entitlements";
import { createClient } from "@/lib/supabase/server";
import { getTenantContext } from "@/lib/tenants";
import { fetchSiteBytes, onSiteUrl, sniffPhotoType } from "@/lib/website/fetch-bytes";

/**
 * One photo from the workspace's own live site, for "Import from my site": the browser can't
 * read it straight from the site (the site's CORS would refuse), so it asks here, then resizes
 * and uploads it like any photo. Only a signed-in member who can open Website, only an address
 * on the host of the live address the workspace saved, fetched by `fetchSiteBytes` (https, same
 * host, redirects by hand, timeout, 25 MB), and only bytes that say they are a JPEG, PNG or WebP
 * are handed back, with that type and never cached.
 */
export async function GET(request: Request) {
  const fail = (status: number, words: string) =>
    new NextResponse(words, {
      status,
      headers: {
        "cache-control": "private, no-store",
        "content-type": "text/plain; charset=utf-8",
        "x-content-type-options": "nosniff",
      },
    });

  const params = new URL(request.url).searchParams;
  const slug = params.get("workspace") ?? "";
  const target = params.get("url") ?? "";
  if (!/^[a-z0-9-]{1,100}$/i.test(slug) || !target) return fail(400, "Not found");

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return fail(401, "Sign in first.");

  // Only a member of the workspace: anyone else gets "not found".
  const ctx = await getTenantContext(slug, user.id);
  if (!ctx) return fail(404, "Not found");
  const tenantId = ctx.tenant.id;
  if (!(await getEntitlements(tenantId)).can("module.website")) return fail(404, "Not found");

  const { data: site } = await supabase
    .from("website_sites")
    .select("live_url")
    .eq("tenant_id", tenantId)
    .maybeSingle();
  const liveUrl = (site as { live_url: string | null } | null)?.live_url ?? null;
  if (!liveUrl) return fail(409, "Save your site's address first.");
  if (!onSiteUrl(liveUrl, target)) return fail(400, "That photo isn't on your site.");

  const got = await fetchSiteBytes(liveUrl, target, { accept: "image/*" });
  if ("error" in got) return fail(502, got.error);
  if (!got.ok) return fail(502, "Your site didn't hand that photo over.");
  const type = sniffPhotoType(got.bytes);
  if (!type) return fail(415, "That file isn't a JPEG, PNG or WebP photo.");

  return new NextResponse(got.bytes as BodyInit, {
    status: 200,
    headers: {
      "content-type": type,
      "content-length": String(got.bytes.byteLength),
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; sandbox",
    },
  });
}
