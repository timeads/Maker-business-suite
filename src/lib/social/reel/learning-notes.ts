import type { SupabaseClient } from "@supabase/supabase-js";
import { postAlert } from "../../messages/alerts";
import { withTenant } from "../../supabase/admin";
import type { TenantSelect } from "../business-facts";
import { SOCIAL_MODULE } from "../plan";
import { AUTOPILOT_KEY, autopilotFor, parseAutopilot } from "./autopilot";
import { loadVideoResults, weeklyNote, whatWorks } from "./learn";

type Due = { tenant_id: string; brand_id: string; week: string };

/**
 * The week's note about what works, one per brand on the autopilot
 * (docs/social-autopilot.md, step 5). Written by code from the numbers, kept
 * in `social_learning_notes`, and told to the team only the first time.
 */
export async function sendLearningNotes(
  admin: SupabaseClient,
  now: Date = new Date(),
): Promise<number> {
  const { data, error } = await admin.rpc("social_learning_notes_due", { p_limit: 5 });
  if (error) throw new Error(`Could not list the notes due: ${error.message}`);
  let sent = 0;
  for (const due of (data ?? []) as Due[]) {
    try {
      if (await sendNote(admin, due, now)) sent += 1;
    } catch (err) {
      // One brand's trouble never holds up another's note; it is due again next time.
      console.error(`learning note ${due.brand_id}: ${err instanceof Error ? err.message : err}`);
    }
  }
  return sent;
}

async function sendNote(admin: SupabaseClient, due: Due, now: Date): Promise<boolean> {
  const { data: tenant, error: tenantError } = await admin
    .from("tenants")
    .select("timezone")
    .eq("id", due.tenant_id)
    .maybeSingle();
  if (tenantError || !tenant) throw new Error("Could not read the workspace");
  const { name, lines } = await withTenant(
    due.tenant_id,
    async (scope) => {
      const [{ data: brand }, { data: config }] = await Promise.all([
        scope.select("brands", "name, is_default").eq("id", due.brand_id).maybeSingle(),
        scope
          .select("configs", "body")
          .eq("module", SOCIAL_MODULE)
          .eq("key", AUTOPILOT_KEY)
          .maybeSingle(),
      ]);
      const b = brand as unknown as { name: string; is_default: boolean } | null;
      if (!b) throw new Error("Could not read the brand");
      const videos = await loadVideoResults(
        scope.select as unknown as TenantSelect,
        { id: due.brand_id, isDefault: b.is_default },
        now,
      );
      const setting = autopilotFor(
        parseAutopilot((config as unknown as { body: unknown } | null)?.body),
        due.brand_id,
      );
      return {
        name: b.name,
        lines: weeklyNote(whatWorks(videos, tenant.timezone as string), setting.learn),
      };
    },
    admin,
  );
  const { data: first, error: fileError } = await admin.rpc("file_social_learning_note", {
    p_tenant_id: due.tenant_id,
    p_brand_id: due.brand_id,
    p_week: due.week,
    p_lines: lines,
  });
  if (fileError) throw new Error(`Could not keep the note: ${fileError.message}`);
  if (first !== true) return false;
  await postAlert(
    admin,
    due.tenant_id,
    "social",
    `This week's note on ${name ? `${name}'s` : "your"} videos.\n${lines.join("\n")}`,
  );
  return true;
}
