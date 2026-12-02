import type { SupabaseClient } from "@supabase/supabase-js";
import type { TokenDeps } from "../connections/tokens";
import { moduleOpen } from "../module-access";
import { getGoogleCalendarAccess, type GoogleCalendarAccess } from "./access";
import {
  GoogleCalendarError,
  createGoogleCalendarClient,
  type GoogleCalendarClient,
} from "./client";
import { planCalendar, type CalendarDate } from "./events";

/**
 * The worker's Google Calendar job. About every fifteen minutes (sooner on a
 * manager's "Sync now"), each workspace with a connected calendar has its
 * dates from a day ago to six months ahead written to it: new and changed
 * dates are written, and the events we made for cancelled or removed dates
 * are taken off. Only events we made are ever touched, by the id we gave
 * them. A problem is written down for the settings page; it never stops the
 * worker or the other workspaces.
 */

const WINDOW_BACK_MS = 24 * 3600_000;
const WINDOW_AHEAD_MS = 183 * 24 * 3600_000;

type Claimed = { tenant_id: string; slug: string; timezone: string };

export type CalendarRunDeps = {
  tokenDeps?: TokenDeps;
  site?: string;
  now?: () => Date;
  access?: (tenantId: string) => Promise<GoogleCalendarAccess>;
  client?: (access: GoogleCalendarAccess) => Promise<GoogleCalendarClient>;
  open?: (tenantId: string) => Promise<boolean>;
};

function words(err: unknown, robot: string): string {
  if (err instanceof GoogleCalendarError) {
    if (err.isAuthError) {
      return "Google didn't accept your service account's key. Connect Google Calendar again with a new key.";
    }
    if (err.isNotFound || err.isForbidden) {
      return `Google won't let your service account change the calendar. Share it with ${robot} and choose "Make changes to events".`;
    }
    return `Google said: ${err.words}`.slice(0, 300);
  }
  return "We couldn't reach Google Calendar. We'll try again shortly.";
}

/** One workspace's run. Returns what to write down. */
export async function syncCalendar(
  admin: SupabaseClient,
  claimed: Claimed,
  deps: CalendarRunDeps = {},
): Promise<{
  written: unknown[];
  removed: string[];
  problem: string;
  counts: Record<string, number>;
}> {
  const now = deps.now?.() ?? new Date();
  const counts = { created: 0, updated: 0, removed: 0, unchanged: 0, failed: 0 };
  const written: { session_id: string; event_id: string; fingerprint: string }[] = [];
  const removed: string[] = [];

  let access: GoogleCalendarAccess;
  try {
    access = await (deps.access ?? ((t) => getGoogleCalendarAccess(t, deps.tokenDeps)))(
      claimed.tenant_id,
    );
  } catch {
    return {
      written,
      removed,
      counts,
      problem: "Your Google Calendar key can't be read. Connect Google Calendar again.",
    };
  }
  const robot = access.account.client_email;

  const from = new Date(now.getTime() - WINDOW_BACK_MS);
  const to = new Date(now.getTime() + WINDOW_AHEAD_MS);
  const { data, error } = await admin.rpc("calendar_sessions", {
    p_tenant_id: claimed.tenant_id,
    p_from: from.toISOString(),
    p_to: to.toISOString(),
  });
  if (error) {
    return {
      written,
      removed,
      counts,
      problem: "We couldn't read your dates. We'll try again shortly.",
    };
  }

  const site = (deps.site ?? "").replace(/\/+$/, "");
  const plan = planCalendar((data ?? []) as CalendarDate[], {
    timeZone: claimed.timezone || "UTC",
    from,
    to,
    now,
    dateUrl: site.startsWith("https://")
      ? (id) => `${site}/w/${claimed.slug}/bookings/sessions/${id}`
      : undefined,
  });
  counts.unchanged = plan.unchanged;
  if (plan.write.length === 0 && plan.remove.length === 0) {
    return { written, removed, counts, problem: "" };
  }

  let client: GoogleCalendarClient;
  try {
    client = await (deps.client ?? ((a) => createGoogleCalendarClient(a)))(access);
  } catch (err) {
    return { written, removed, counts, problem: words(err, robot) };
  }

  let problem = "";
  for (const item of plan.write) {
    try {
      const outcome = item.known
        ? (await client.update(item.event), "updated")
        : await client.upsert(item.event);
      counts[outcome] += 1;
      written.push({
        session_id: item.sessionId,
        event_id: item.event.id,
        fingerprint: item.fingerprint,
      });
    } catch (err) {
      // An event we made that someone deleted by hand: make it again.
      if (item.known && err instanceof GoogleCalendarError && err.isNotFound) {
        try {
          counts[await client.upsert(item.event)] += 1;
          written.push({
            session_id: item.sessionId,
            event_id: item.event.id,
            fingerprint: item.fingerprint,
          });
          continue;
        } catch (again) {
          err = again;
        }
      }
      counts.failed += 1;
      problem ||= words(err, robot);
      if (err instanceof GoogleCalendarError && (err.isAuthError || err.isForbidden)) break;
    }
  }
  if (!problem || counts.created + counts.updated > 0) {
    for (const item of plan.remove) {
      try {
        await client.remove(item.eventId);
        counts.removed += 1;
        removed.push(item.sessionId);
      } catch (err) {
        counts.failed += 1;
        problem ||= words(err, robot);
        if (err instanceof GoogleCalendarError && (err.isAuthError || err.isForbidden)) break;
      }
    }
  }
  return { written, removed, counts, problem };
}

/** Claims the due workspaces and runs each. Returns how many ran. */
export async function drainCalendarSyncs(
  admin: SupabaseClient,
  deps: CalendarRunDeps = {},
): Promise<number> {
  const { data, error } = await admin.rpc("claim_calendar_syncs", { p_limit: 5 });
  if (error) throw new Error(`Could not claim calendar syncs: ${error.message}`);
  const claimed = (data ?? []) as Claimed[];
  for (const row of claimed) {
    let result: Awaited<ReturnType<typeof syncCalendar>>;
    try {
      const open = await (deps.open ?? ((t) => moduleOpen(t, "bookings", admin)))(row.tenant_id);
      result = open
        ? await syncCalendar(admin, row, deps)
        : {
            written: [],
            removed: [],
            counts: {},
            problem: "Bookings isn't part of this workspace's plan right now.",
          };
    } catch {
      result = {
        written: [],
        removed: [],
        counts: {},
        problem: "Something went wrong keeping your calendar in step. We'll try again shortly.",
      };
    }
    const { error: finishError } = await admin.rpc("finish_calendar_sync", {
      p_tenant_id: row.tenant_id,
      p_written: result.written,
      p_removed: result.removed,
      p_problem: result.problem,
      p_counts: result.counts,
    });
    if (finishError) console.error(`calendar sync ${row.slug}: ${finishError.message}`);
    else
      console.log(
        `calendar sync ${row.slug}: ${JSON.stringify(result.counts)}${result.problem ? " (problem)" : ""}`,
      );
  }
  return claimed.length;
}
