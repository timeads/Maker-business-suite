import { withTenant } from "../supabase/admin";
import { BOOKING_LIST_NOTICE } from "./audience";

/**
 * The line our public booking pages show under the booking form (and on the
 * booking's page just after booking) when the workspace has "Add people who
 * book to my list" on, so nobody joins a list they weren't told about.
 * Service role, for pages with no database access of their own. Shown
 * exactly when the database adds people who book (the setting alone, not
 * the plan), so the line and what happens never disagree. Null when off.
 */
export async function getListNotice(tenantId: string): Promise<string | null> {
  const on = await withTenant(tenantId, async (scope) => {
    const { data } = await scope.select("email_list_settings", "auto_add_bookers").maybeSingle();
    return Boolean((data as { auto_add_bookers?: boolean } | null)?.auto_add_bookers);
  });
  return on ? BOOKING_LIST_NOTICE : null;
}
