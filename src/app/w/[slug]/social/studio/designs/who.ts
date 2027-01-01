import { getUser } from "@/lib/auth";
import { getEntitlements } from "@/lib/entitlements";
import { getTenantContext } from "@/lib/tenants";

/** Whose designs these are: the person signed in, in this workspace, with Social theirs to open. */
export async function designsOf(slug: string) {
  const user = await getUser();
  if (!user) return null;
  const ctx = await getTenantContext(slug, user.id);
  if (!ctx) return null;
  const entitlements = await getEntitlements(ctx.tenant.id);
  if (!entitlements.can("module.social")) return null;
  return { tenantId: ctx.tenant.id, userId: user.id, canWrite: entitlements.canWrite };
}

/** The same answer for "not yours" and "not there". */
export const missing = () =>
  new Response("Not found", { status: 404, headers: { "cache-control": "private, no-store" } });
