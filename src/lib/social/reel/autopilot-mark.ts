import type { SupabaseClient } from "@supabase/supabase-js";
import { withTenant } from "../../supabase/admin";

/**
 * Whether a video was asked for by the autopilot, which tells the team itself
 * once the video is worth a look. Unsure is no: one heads-up too many beats
 * one too few.
 */
export async function madeByAutopilot(
  admin: SupabaseClient,
  tenantId: string,
  by: "id" | "post_id",
  value: string,
): Promise<boolean> {
  try {
    const { data } = await withTenant(
      tenantId,
      async (scope) =>
        scope
          .select("reel_renders", "autopilot_run_id")
          .eq(by, value)
          .not("autopilot_run_id", "is", null)
          .limit(1),
      admin,
    );
    return Array.isArray(data) && data.length > 0;
  } catch {
    return false;
  }
}
