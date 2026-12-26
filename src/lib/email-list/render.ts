import type { SupabaseClient } from "@supabase/supabase-js";
import { normalizeDoc, renderDocHtml } from "../design";
import { parseFixedEmail, renderFixedEmail } from "../design/fixed-email";
import { whenWords } from "./schedule-time";

/**
 * What a campaign is made from (docs/email-list.md):
 *   - the HTML of a designed email, drawn the same way as the Emails page
 *     draws it (a Stitch email's `fixed`, otherwise the builder's `doc`),
 *     but WITHOUT the design's own hidden preview line: `campaignMessage`
 *     puts the campaign's preview text there, so it isn't there twice;
 *   - the class dates the "people booked on one class date" audience offers.
 */

export type EmailRow = { title: string; doc: unknown; fixed?: unknown };

export type CampaignContent = {
  html: string;
  /** What the email itself says its subject is (the dialog's first guess). */
  subject: string;
  /** The design's own preview line (the dialog's first guess). */
  previewText: string;
};

/** The HTML to send for a designed email, or null when it can't be drawn. */
export function campaignContent(row: EmailRow): CampaignContent | null {
  const title = (row.title ?? "").trim();
  try {
    if (row.fixed) {
      const fixed = parseFixedEmail(row.fixed);
      if (!fixed) return null;
      return {
        html: renderFixedEmail({ ...fixed, preheader: "" }, title),
        subject: title,
        previewText: fixed.preheader.trim(),
      };
    }
    const doc = normalizeDoc(row.doc);
    const previewText = doc.meta.previewText.trim();
    return {
      html: renderDocHtml({ ...doc, meta: { ...doc.meta, previewText: "" } }),
      subject: doc.meta.subject.trim() || title,
      previewText,
    };
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Class dates for the audience picker
// ---------------------------------------------------------------------------

/** How far back and ahead dates are offered. */
export const RECENT_DAYS = 14;
export const AHEAD_DAYS = 90;
const DAY = 86_400_000;

export type SessionRow = {
  id: string;
  starts_at: string;
  cancelled_at: string | null;
  service_name: string;
};

export type ClassDate = {
  id: string;
  /** "Wheel throwing basics · Sat, Mar 14 at 6:00 PM · 8 booked" */
  label: string;
  startsAt: string;
  booked: number;
  upcoming: boolean;
};

/**
 * The dates worth offering: uncancelled, with at least one confirmed
 * booking, from two weeks ago to three months ahead. Coming ones first,
 * soonest first; then recent ones, latest first.
 */
export function classDateChoices(
  sessions: SessionRow[],
  bookedBySession: Map<string, number>,
  zone: string,
  now: Date = new Date(),
): ClassDate[] {
  const from = now.getTime() - RECENT_DAYS * DAY;
  const to = now.getTime() + AHEAD_DAYS * DAY;
  const picked = sessions
    .filter((s) => !s.cancelled_at)
    .map((s) => ({ s, at: Date.parse(s.starts_at), booked: bookedBySession.get(s.id) ?? 0 }))
    .filter(({ at, booked }) => booked > 0 && at >= from && at <= to);
  const coming = picked.filter(({ at }) => at >= now.getTime()).sort((a, b) => a.at - b.at);
  const past = picked.filter(({ at }) => at < now.getTime()).sort((a, b) => b.at - a.at);
  return [...coming, ...past].map(({ s, at, booked }) => ({
    id: s.id,
    label: `${s.service_name.trim() || "Class"} · ${whenWords(s.starts_at, zone, now)} · ${booked} booked`,
    startsAt: new Date(at).toISOString(),
    booked,
    upcoming: at >= now.getTime(),
  }));
}

type Reader = Pick<SupabaseClient, "from">;

/**
 * Reads the class dates as the signed-in person may see them (RLS: someone
 * without Bookings sees none, and the picker says so). Empty on any error.
 */
export async function loadClassDates(
  supabase: Reader,
  tenantId: string,
  zone: string,
  now: Date = new Date(),
): Promise<ClassDate[]> {
  const from = new Date(now.getTime() - RECENT_DAYS * DAY).toISOString();
  const to = new Date(now.getTime() + AHEAD_DAYS * DAY).toISOString();
  const { data: sessions, error } = await supabase
    .from("sessions")
    .select("id, starts_at, cancelled_at, services(name)")
    .eq("tenant_id", tenantId)
    .is("cancelled_at", null)
    .gte("starts_at", from)
    .lte("starts_at", to)
    .order("starts_at", { ascending: true })
    .limit(300);
  if (error || !sessions?.length) return [];
  const rows: SessionRow[] = (
    sessions as {
      id: string;
      starts_at: string;
      cancelled_at: string | null;
      services: { name: string } | { name: string }[] | null;
    }[]
  ).map((s) => {
    const service = Array.isArray(s.services) ? s.services[0] : s.services;
    return {
      id: s.id,
      starts_at: s.starts_at,
      cancelled_at: s.cancelled_at,
      service_name: service?.name ?? "",
    };
  });
  // Read a page at a time: the API answers at most 1000 rows per request.
  const booked = new Map<string, number>();
  const ids = rows.map((r) => r.id);
  for (let start = 0; start < 50_000; start += 1000) {
    const { data: bookings, error: bookingsError } = await supabase
      .from("bookings")
      .select("session_id")
      .eq("tenant_id", tenantId)
      .eq("status", "confirmed")
      .in("session_id", ids)
      .order("id", { ascending: true })
      .range(start, start + 999);
    if (bookingsError) return [];
    const page = (bookings ?? []) as { session_id: string }[];
    for (const b of page) booked.set(b.session_id, (booked.get(b.session_id) ?? 0) + 1);
    if (page.length < 1000) break;
  }
  return classDateChoices(rows, booked, zone, now);
}
