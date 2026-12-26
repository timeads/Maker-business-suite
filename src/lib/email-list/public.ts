import type { SupabaseClient } from "@supabase/supabase-js";
import { getAdminClient, withTenant } from "../supabase/admin";
import { BOOKING_LIST_NOTICE } from "./audience";

/**
 * The line our public booking pages show under the booking form (and on the
 * booking's page just after booking) when the workspace has "Add people who
 * book to my list" on, so nobody joins a list they weren't told about.
 * Service role, for pages with no database access of their own. Shown
 * exactly when the database adds people who book (the setting alone, not
 * the plan), so the line and what happens never disagree. Null when off.
 */
export async function getListNotice(
  tenantId: string,
  admin: SupabaseClient = getAdminClient(),
): Promise<string | null> {
  return (await bookersJoinList(tenantId, admin)) ? BOOKING_LIST_NOTICE : null;
}

/**
 * Whether people who book online join the list ("Add people who book to my
 * list"). The class feed hands it to the business's website so its booking
 * forms show the same line. False when it can't be read.
 */
export async function bookersJoinList(
  tenantId: string,
  admin: SupabaseClient = getAdminClient(),
): Promise<boolean> {
  try {
    return await withTenant(
      tenantId,
      async (scope) => {
        const { data } = await scope
          .select("email_list_settings", "auto_add_bookers")
          .maybeSingle();
        return Boolean((data as { auto_add_bookers?: boolean } | null)?.auto_add_bookers);
      },
      admin,
    );
  } catch {
    return false;
  }
}
