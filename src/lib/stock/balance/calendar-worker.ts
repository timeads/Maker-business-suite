import type { SupabaseClient } from "@supabase/supabase-js";
import type { TokenDeps } from "../../connections/tokens";
import { formatMoney } from "../../dashboard/format";
import { getGoogleCalendarAccess, type GoogleCalendarAccess } from "../../google-calendar/access";
import {
  GoogleCalendarError,
  createGoogleCalendarClient,
  type GoogleCalendarClient,
} from "../../google-calendar/client";
import { moduleOpen } from "../../module-access";
import { billEvents } from "./calendar";
import { planBillsCalendar, type KnownBillEvent } from "./calendar-sync";
import { loadBalances } from "./load";

/**
 * The worker's bills calendar job (Settings → Stock → Bills on your calendar).
 * About once an hour (sooner on "Bring it up to date now"), each workspace that
 * named a bills calendar has its open supplier bills written to it through the
 * Google Calendar connection Bookings uses: the business's own service
 * account, writing to a calendar the business shared with it. Only events we
 * made are touched, by the ids we gave them. A problem is written down for the
 * settings page; it never stops the worker or the other workspaces.
 */

type Claimed = {
  tenant_id: string;
  slug: string;
  timezone: string;
  currency: string;
  calendar_id: string;
};

export type BillsCalendarDeps = {
  tokenDeps?: TokenDeps;
  site?: string;
  access?: (tenantId: string) => Promise<GoogleCalendarAccess>;
  client?: (access: GoogleCalendarAccess & { calendarId: string }) => Promise<GoogleCalendarClient>;
  open?: (tenantId: string) => Promise<boolean>;
};

export const BILLS_APP_NAME = "Maker Business Suite";

function words(err: unknown, robot: string): string {
  if (err instanceof GoogleCalendarError) {
    if (err.isAuthError) {
      return "Google didn't accept your service account's key. Connect Google Calendar again with a new key.";
    }
    if (err.isNotFound || err.isForbidden) {
      return `Google won't let your service account change the bills calendar. Share it with ${robot} and choose "Make changes to events".`;
    }
    return `Google said: ${err.words}`.slice(0, 300);
  }
  return "We couldn't reach Google Calendar. We'll try again shortly.";
}

type Result = {
  written: unknown[];
  settled: { key: string; title: string }[];
  removed: string[];
  problem: string;
  counts: Record<string, number>;
};

/** One workspace's run. Returns what to write down. */
export async function syncBillsCalendar(
  admin: SupabaseClient,
  claimed: Claimed,
  deps: BillsCalendarDeps = {},
): Promise<Result> {
  const counts = { created: 0, updated: 0, paid: 0, removed: 0, unchanged: 0, failed: 0 };
  const result: Result = { written: [], settled: [], removed: [], problem: "", counts };

  let access: GoogleCalendarAccess;
  try {
    access = await (deps.access ?? ((t) => getGoogleCalendarAccess(t, deps.tokenDeps)))(
      claimed.tenant_id,
    );
  } catch {
    return {
      ...result,
      problem: "Your Google Calendar key can't be read. Connect Google Calendar again.",
    };
  }
  const robot = access.account.client_email;

  let known: KnownBillEvent[];
  let balances: Awaited<ReturnType<typeof loadBalances>>;
  try {
    const [rows, loaded] = await Promise.all([
      admin
        .from("stock_bill_calendar_events")
        .select("event_key, event_id, pay_day, fingerprint, title, settled_at")
        .eq("tenant_id", claimed.tenant_id)
        .limit(5000),
      loadBalances(admin, { id: claimed.tenant_id, timezone: claimed.timezone || "UTC" }),
    ]);
    if (rows.error) throw rows.error;
    known = (rows.data ?? []).map((row) => ({
      event_key: row.event_key as string,
      event_id: row.event_id as string,
      pay_day: String(row.pay_day).slice(0, 10),
      fingerprint: row.fingerprint as string,
      title: (row.title as string) ?? "",
      settled: row.settled_at !== null,
    }));
    balances = loaded;
  } catch {
    return { ...result, problem: "We couldn't read your balances. We'll try again shortly." };
  }

  const bills = billEvents(
    balances.accounts
      .filter((account) => account.ledger.length > 0)
      .map((account) => ({
        supplierId: account.supplierId,
        supplierName: account.name,
        aging: account.aging,
      })),
    balances.today,
    (amount) => formatMoney(Number(amount), claimed.currency || "USD"),
  ).map((bill) => ({ ...bill, supplierId: bill.key.slice(0, bill.key.indexOf(":")) }));

  const site = (deps.site ?? "").replace(/\/+$/, "");
  const plan = planBillsCalendar(bills, known, {
    today: balances.today,
    appName: BILLS_APP_NAME,
    link: site.startsWith("https://")
      ? (id) => `${site}/w/${claimed.slug}/stock/balances/${id}`
      : undefined,
  });
  counts.unchanged = plan.unchanged;
  if (plan.write.length + plan.settle.length + plan.remove.length === 0) return result;

  let client: GoogleCalendarClient;
  try {
    client = await (deps.client ?? ((a) => createGoogleCalendarClient(a)))({
      ...access,
      calendarId: claimed.calendar_id,
    });
  } catch (err) {
    return { ...result, problem: words(err, robot) };
  }

  const stop = (err: unknown) =>
    err instanceof GoogleCalendarError && (err.isAuthError || err.isForbidden);
  for (const item of plan.write) {
    const keep = () =>
      result.written.push({
        key: item.key,
        supplier_id: item.supplierId,
        pay_day: item.payDay,
        event_id: item.event.id,
        fingerprint: item.fingerprint,
        title: item.title,
      });
    try {
      const outcome = item.known
        ? (await client.update(item.event), "updated" as const)
        : await client.upsert(item.event);
      counts[outcome] += 1;
      keep();
    } catch (err) {
      let failure = err;
      // An event we made that someone deleted by hand: make it again.
      if (item.known && err instanceof GoogleCalendarError && err.isNotFound) {
        try {
          counts[await client.upsert(item.event)] += 1;
          keep();
          continue;
        } catch (again) {
          failure = again;
        }
      }
      counts.failed += 1;
      result.problem ||= words(failure, robot);
      if (stop(failure)) return result;
    }
  }
  for (const item of plan.settle) {
    try {
      await client.patch(item.eventId, { summary: item.title });
      counts.paid += 1;
      result.settled.push({ key: item.key, title: item.title });
    } catch (err) {
      // Deleted by hand: nothing left to retitle, so it's settled all the same.
      if (err instanceof GoogleCalendarError && (err.isNotFound || err.status === 410)) {
        result.settled.push({ key: item.key, title: item.title });
        continue;
      }
      counts.failed += 1;
      result.problem ||= words(err, robot);
      if (stop(err)) return result;
    }
  }
  for (const item of plan.remove) {
    try {
      await client.remove(item.eventId);
      counts.removed += 1;
      result.removed.push(item.key);
    } catch (err) {
      counts.failed += 1;
      result.problem ||= words(err, robot);
      if (stop(err)) return result;
    }
  }
  return result;
}

/** Claims the due workspaces and runs each. Returns how many ran. */
export async function drainBillsCalendars(
  admin: SupabaseClient,
  deps: BillsCalendarDeps = {},
): Promise<number> {
  const { data, error } = await admin.rpc("claim_bills_calendar_syncs", { p_limit: 5 });
  if (error) throw new Error(`Could not claim bills calendar runs: ${error.message}`);
  const claimed = (data ?? []) as Claimed[];
  for (const row of claimed) {
    let result: Result;
    try {
      const open = await (deps.open ?? ((t) => moduleOpen(t, "stock", admin)))(row.tenant_id);
      result = open
        ? await syncBillsCalendar(admin, row, deps)
        : {
            written: [],
            settled: [],
            removed: [],
            counts: {},
            problem: "Stock isn't part of this workspace's plan right now.",
          };
    } catch {
      result = {
        written: [],
        settled: [],
        removed: [],
        counts: {},
        problem:
          "Something went wrong keeping your bills calendar in step. We'll try again shortly.",
      };
    }
    const { error: finishError } = await admin.rpc("finish_bills_calendar_sync", {
      p_tenant_id: row.tenant_id,
      p_calendar_id: row.calendar_id,
      p_written: result.written,
      p_settled: result.settled,
      p_removed: result.removed,
      p_problem: result.problem,
      p_counts: result.counts,
    });
    if (finishError) console.error(`bills calendar ${row.slug}: ${finishError.message}`);
    else
      console.log(
        `bills calendar ${row.slug}: ${JSON.stringify(result.counts)}${result.problem ? " (problem)" : ""}`,
      );
  }
  return claimed.length;
}
