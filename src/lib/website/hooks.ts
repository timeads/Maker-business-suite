/**
 * Server-only. Calls a workspace's build hook (any deploy-hook address that
 * takes a POST) to rebuild its live site or its preview.
 *
 * The address lives in Vault and is read here only, through the service-role
 * `website_hook_url`, named by the workspace (CLAUDE.md rule 2). It is a
 * secret: it is never logged, never returned and never put in a reason, and
 * neither is a fetch error's own message (which can carry it).
 *
 * The address is fenced like every other request we make to an address a
 * person typed: a public https name by its text (`checkSiteAddress`), and
 * every address it leads to public (`resolvesPublicly`), looked up just
 * before the POST. Redirects are never followed.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { getAdminClient, withTenant } from "../supabase/admin";
import { defaultResolve, resolvesPublicly, type Resolve } from "./public-host";
import { checkSiteAddress } from "./safe-fetch";
import type { HookKind } from "./types";

/** `missing` when no hook is saved, so nothing was called (not a failed build). */
export type HookResult = { ok: true } | { ok: false; reason: string; missing?: true };

export const HOOK_TIMEOUT_MS = 10_000;

export type HookDeps = {
  admin?: SupabaseClient;
  fetch?: typeof fetch;
  /** Every address a host name leads to (the system's lookup by default). */
  resolve?: Resolve;
  timeoutMs?: number;
};

const NAMES: Record<HookKind, string> = { publish: "publish", preview: "preview" };

export async function callHook(
  tenantId: string,
  kind: HookKind,
  deps: HookDeps = {},
): Promise<HookResult> {
  if (kind !== "publish" && kind !== "preview") {
    return { ok: false, reason: "That isn't a kind of build." };
  }
  const fetcher = deps.fetch ?? fetch;
  let address: string | null;
  try {
    const admin = deps.admin ?? getAdminClient();
    address = await withTenant(
      tenantId,
      async () => {
        const { data, error } = await admin.rpc("website_hook_url", {
          p_tenant_id: tenantId,
          p_kind: kind,
        });
        if (error) throw new Error("hook address unreadable");
        return typeof data === "string" && data.trim() !== "" ? data.trim() : null;
      },
      admin,
    );
  } catch {
    return { ok: false, reason: `We couldn't read your ${NAMES[kind]} hook. Please try again.` };
  }
  if (!address) {
    return {
      ok: false,
      missing: true,
      reason: `There's no ${NAMES[kind]} hook saved yet. An owner or admin can add it in Settings → Website.`,
    };
  }
  const url = checkSiteAddress(address);
  if ("error" in url) {
    return {
      ok: false,
      reason: `Your ${NAMES[kind]} hook isn't an address we can call. Save it again in Settings → Website.`,
    };
  }

  if (!(await resolvesPublicly(url.hostname, deps.resolve ?? defaultResolve))) {
    return {
      ok: false,
      reason: `Your ${NAMES[kind]} hook doesn't lead to a public website. Save it again in Settings → Website.`,
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), deps.timeoutMs ?? HOOK_TIMEOUT_MS);
  try {
    const response = await fetcher(url.toString(), {
      method: "POST",
      body: "",
      redirect: "manual",
      signal: controller.signal,
    });
    await response.body?.cancel().catch(() => undefined);
    if (response.status >= 200 && response.status < 300) return { ok: true };
    return {
      ok: false,
      reason: `Your site's host turned the ${NAMES[kind]} hook down (it answered ${response.status}). Check the hook in Settings → Website.`,
    };
  } catch {
    return {
      ok: false,
      reason: controller.signal.aborted
        ? "Your site's host didn't answer in time."
        : "We couldn't reach your site's host.",
    };
  } finally {
    clearTimeout(timer);
  }
}
