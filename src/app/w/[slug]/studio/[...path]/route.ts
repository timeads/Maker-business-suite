import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { getUser } from "@/lib/auth";
import { getEntitlements } from "@/lib/entitlements";
import { SOCIAL_MODULE } from "@/lib/social/plan";
import { VIDEO_SOURCES_KEY, sourcesOn } from "@/lib/social/reel/sources";
import { STUDIO_POLICY, hasStudio, studioFile } from "@/lib/social/studio-files";
import { createClient } from "@/lib/supabase/server";
import { getTenantContext } from "@/lib/tenants";

const missing = () => new Response("Not found", { status: 404 });

/** Whether this person's workspace has the studio, and Social is theirs to open. */
async function mayOpen(slug: string, userId: string): Promise<boolean> {
  const ctx = await getTenantContext(slug, userId);
  if (!ctx) return false;
  const entitlements = await getEntitlements(ctx.tenant.id);
  if (!entitlements.can("module.social")) return false;
  const supabase = await createClient();
  const { data } = await supabase
    .from("configs")
    .select("body")
    .eq("tenant_id", ctx.tenant.id)
    .eq("module", SOCIAL_MODULE)
    .eq("key", VIDEO_SOURCES_KEY)
    .maybeSingle();
  return hasStudio(sourcesOn(data?.body));
}

/**
 * The studio's own files (`studio-files.ts`). A page is served only to
 * someone who may open the studio, its scripts to anyone signed in; the
 * pictures are the museums' public domain ones and need nobody.
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ slug: string; path: string[] }> },
) {
  const { slug, path: segments } = await params;
  const file = studioFile(segments);
  if (!file) return missing();
  if (!file.picture) {
    const user = await getUser();
    if (!user) return missing();
    if (file.type.startsWith("text/html") && !(await mayOpen(slug, user.id))) return missing();
  }
  let bytes: Buffer | null = null;
  for (const candidate of file.candidates) {
    bytes = await readFile(path.join(/* turbopackIgnore: true */ process.cwd(), candidate)).catch(
      () => null,
    );
    if (bytes) break;
  }
  if (!bytes) return missing();
  const etag = `"${createHash("sha256").update(bytes).digest("base64url").slice(0, 22)}"`;
  const headers = {
    "Content-Type": file.type,
    "Content-Security-Policy": STUDIO_POLICY,
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Cache-Control": file.picture ? "private, max-age=604800" : "private, no-cache",
    ETag: etag,
  };
  if (request.headers.get("if-none-match") === etag) {
    return new Response(null, { status: 304, headers });
  }
  return new Response(new Uint8Array(bytes), { headers });
}
