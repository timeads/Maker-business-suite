import type { SupabaseClient } from "@supabase/supabase-js";
import type { TestSettings } from "@/lib/email-list/test-send";
import { whenWords } from "@/lib/email-list/schedule-time";
import { SETTINGS_COLUMNS, setupSteps, type SetupSteps } from "./shared";

/** Sending's state for the Campaigns screens: the problem, the steps, who it's from. */
export async function loadSending(
  supabase: SupabaseClient,
  tenantId: string,
): Promise<{
  settings: (TestSettings & { track_opens: boolean; track_clicks: boolean }) | null;
  problem: string | null;
  steps: SetupSteps;
}> {
  const [{ data: settingsRow }, { data: problem, error }] = await Promise.all([
    supabase
      .from("email_list_settings")
      .select(`${SETTINGS_COLUMNS}, track_opens, track_clicks`)
      .eq("tenant_id", tenantId)
      .maybeSingle(),
    supabase.rpc("email_sending_problem", { p_tenant_id: tenantId }),
  ]);
  const settings = (settingsRow ?? null) as
    (TestSettings & { track_opens: boolean; track_clicks: boolean }) | null;
  const answer = error ? "unknown" : ((problem as string | null) ?? null);
  return { settings, problem: answer, steps: setupSteps(settings, answer) };
}

/** Names the class dates that session audiences point at: "Glazing, Sat, Mar 14 at 6:00 PM". */
export async function loadSessionNames(
  supabase: SupabaseClient,
  tenantId: string,
  audiences: unknown[],
  zone: string,
): Promise<Map<string, string>> {
  const ids = [
    ...new Set(
      audiences
        .map((a) => (a as { kind?: string; session_id?: string } | null) ?? {})
        .filter((a) => a.kind === "session" && typeof a.session_id === "string")
        .map((a) => a.session_id as string),
    ),
  ];
  const names = new Map<string, string>();
  if (ids.length === 0) return names;
  const { data } = await supabase
    .from("sessions")
    .select("id, starts_at, services(name)")
    .eq("tenant_id", tenantId)
    .in("id", ids);
  for (const row of (data ?? []) as {
    id: string;
    starts_at: string;
    services: { name: string } | { name: string }[] | null;
  }[]) {
    const service = Array.isArray(row.services) ? row.services[0] : row.services;
    names.set(row.id, `${service?.name ?? "a class"}, ${whenWords(row.starts_at, zone)}`);
  }
  return names;
}
