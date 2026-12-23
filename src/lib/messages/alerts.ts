import type { SupabaseClient } from "@supabase/supabase-js";

type AlertApp = "bookings" | "helpdesk" | "social" | "money" | "stock" | "shipping";

/**
 * Tools whose heads-ups stay out of Messages (the owner's choice: Messages is
 * the team's own talk, and these tools show what needs doing on their pages).
 * Only an `urgent` heads-up from them still goes: the Michaels connection's
 * key warnings, which no page shows.
 */
const QUIET_APPS: ReadonlySet<AlertApp> = new Set(["bookings", "stock"]);

/**
 * Posts a heads-up from one of the workspace's tools into Messages (the
 * #alerts channel unless another is named). Never throws: a missed heads-up
 * must not undo the booking, post or reply that caused it.
 */
export async function postAlert(
  admin: SupabaseClient,
  tenantId: string,
  app: AlertApp,
  text: string,
  channel: string | null = null,
  /** A connection about to break (a key running out): posted even for a quiet tool. */
  options: { urgent?: boolean } = {},
): Promise<void> {
  if (QUIET_APPS.has(app) && !options.urgent) return;
  try {
    const { error } = await admin.rpc("post_app_chat_message", {
      p_tenant_id: tenantId,
      p_channel: channel,
      p_app: app,
      p_body: text,
    });
    if (error) console.error(`Could not post ${app} alert: ${error.message}`);
  } catch (err) {
    console.error(`Could not post ${app} alert`, err instanceof Error ? err.message : err);
  }
}
