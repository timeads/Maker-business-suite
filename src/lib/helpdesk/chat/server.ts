import { createHash, randomBytes } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { parseBrandKit, BRAND_MODULE, KIT_KEY } from "../../brand/kit";
import { moduleOpen } from "../../module-access";
import { getAdminClient, withTenant } from "../../supabase/admin";
import { HELPDESK_MODULE } from "../config";
import { CHAT_FALLBACK_WORDS, CHAT_KEY, parseChatConfig, type ChatConfig } from "./config";
import { chatOpen } from "./rules";

/**
 * The website chat's public side, for the routes under /api/chat/<workspace>.
 * No session: every step names the workspace, is checked here (the help desk
 * on its plan, chat switched on, the page's origin, how often this visitor
 * asks) and runs as a service-role function. The chat's secret is made here
 * and handed to the page once; only its hash is kept.
 */

const SLUG = /^[a-z0-9-]{1,80}$/;

export type ChatWorkspace = {
  tenantId: string;
  name: string;
  timezone: string;
  config: ChatConfig;
  /** Addresses the bubble may run on. */
  origins: string[];
  accent: string;
};

export const chatConfigured = () => Boolean(process.env.SUPABASE_SECRET_KEY);

/** Our own addresses from the brand kit's site and the shop: https, with and without www. */
export function originsFor(
  config: ChatConfig,
  facts: { site: string | null; shopDomain: string | null },
): string[] {
  const out = new Set(config.origins);
  const host = (facts.site ?? "").trim().toLowerCase().split("/")[0];
  if (/^([a-z0-9-]+\.)+[a-z]{2,}$/.test(host)) {
    const bare = host.replace(/^www\./, "");
    out.add(`https://${bare}`);
    out.add(`https://www.${bare}`);
  }
  if (facts.shopDomain && /^[a-z0-9-]+\.myshopify\.com$/.test(facts.shopDomain)) {
    out.add(`https://${facts.shopDomain}`);
  }
  return [...out];
}

export async function findChatWorkspace(
  slug: string,
  admin: SupabaseClient = getAdminClient(),
): Promise<ChatWorkspace | null> {
  if (!SLUG.test(slug)) return null;
  const { data: tenant } = await admin
    .from("tenants")
    .select("id, name, timezone")
    .eq("slug", slug)
    .maybeSingle();
  if (!tenant) return null;
  const tenantId = String(tenant.id);
  if (!(await moduleOpen(tenantId, "helpdesk", admin))) return null;
  return withTenant(
    tenantId,
    async (scope) => {
      const [{ data: configs }, { data: kits }, { data: shop }] = await Promise.all([
        scope.select("configs", "key, body").eq("module", HELPDESK_MODULE).eq("key", CHAT_KEY),
        scope.select("configs", "key, body").eq("module", BRAND_MODULE).eq("key", KIT_KEY),
        scope
          .select("connections", "external_account_id")
          .eq("provider", "shopify")
          .eq("status", "active")
          .maybeSingle(),
      ]);
      const config = parseChatConfig((configs as { body?: unknown }[] | null)?.[0]?.body);
      if (!config.on) return null;
      const kit = parseBrandKit((kits as { body?: unknown }[] | null)?.[0]?.body);
      const shopDomain = (shop as { external_account_id?: unknown } | null)?.external_account_id;
      return {
        tenantId,
        name: String(tenant.name),
        timezone: String(tenant.timezone || "UTC"),
        config,
        origins: originsFor(config, {
          site: kit?.site ?? null,
          shopDomain: typeof shopDomain === "string" ? shopDomain : null,
        }),
        accent: config.color || kit?.colors[0]?.hex || "#1f3b33",
      };
    },
    admin,
  );
}

/** What the bubble needs to draw itself. Nothing private. */
export function publicSettings(found: ChatWorkspace, now = Date.now()) {
  const { config } = found;
  return {
    on: true,
    open: chatOpen(config, now, found.timezone),
    title: config.title || CHAT_FALLBACK_WORDS.title(found.name),
    greeting: config.greeting || CHAT_FALLBACK_WORDS.greeting,
    assistant_name: config.assistant_name || CHAT_FALLBACK_WORDS.assistant_name,
    away_message: config.away_message || CHAT_FALLBACK_WORDS.away_message,
    color: found.accent,
    position: config.position,
  };
}

export const newSecret = () => randomBytes(32).toString("hex");
export const secretHash = (secret: string) => createHash("sha256").update(secret).digest("hex");
export const SECRET = /^[0-9a-f]{64}$/;

/** A fingerprint of the visitor for counting, good for one day and one workspace. */
export function chatVisitorKey(tenantId: string, address: string, now = new Date()): string {
  return createHash("sha256")
    .update(
      [
        "chat",
        process.env.SUPABASE_SECRET_KEY ?? "",
        tenantId,
        now.toISOString().slice(0, 10),
        address.trim().toLowerCase() || "unknown",
      ].join("|"),
    )
    .digest("hex")
    .slice(0, 40);
}

/** How often one visitor may do each thing. */
export const CHAT_LIMITS = {
  start: { limit: 5, seconds: 3600 },
  send: { limit: 60, seconds: 600 },
  poll: { limit: 400, seconds: 600 },
} as const;

export async function chatAllowed(
  admin: SupabaseClient,
  tenantId: string,
  kind: keyof typeof CHAT_LIMITS,
  key: string,
): Promise<boolean> {
  const rule = CHAT_LIMITS[kind];
  const { data, error } = await admin.rpc("help_centre_allow", {
    p_tenant_id: tenantId,
    p_kind: `chat_${kind}`,
    p_key: key,
    p_limit: rule.limit,
    p_seconds: rule.seconds,
  });
  return !error && data === true;
}
