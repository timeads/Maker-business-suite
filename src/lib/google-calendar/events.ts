import { createHash } from "node:crypto";
import { formatTime, zoneLabel } from "../bookings/slots";

/**
 * What a workspace's Google Calendar should show for its dates, worked out
 * without asking anything of anyone (tested in events.test.ts). One event per
 * date that isn't cancelled; places come from the database's own figures
 * (`calendar_sessions`, the same rules every page uses).
 *
 * The event's id is the date's own id (a uuid's hex digits are what Google
 * allows), so a date always maps to the same event: a second run, or a run
 * that lost its notes, can't make a second copy. Every event we write also
 * carries a private mark naming its date.
 */

export const OWNER_MARK = "mbs_session";

export type CalendarDate = {
  session_id: string;
  starts_at: string | null;
  ends_at: string | null;
  cancelled: boolean;
  private: boolean;
  bookings_closed: boolean;
  workshop: string | null;
  location: string | null;
  duration_minutes: number | null;
  taken: number | null;
  capacity: number | null;
  shared_capacity: number | null;
  shared_taken: number | null;
  seats_left: number | null;
  event_id: string | null;
  fingerprint: string | null;
  synced_at: string | null;
  /** Our event for a date that no longer exists. */
  gone: boolean;
};

export type CalendarEvent = {
  id: string;
  summary: string;
  location: string;
  description: string;
  start: { dateTime: string; timeZone: string };
  end: { dateTime: string; timeZone: string };
  status: "confirmed";
  extendedProperties: { private: Record<string, string> };
};

/** Google's event id for a date: its uuid's hex digits. */
export function eventIdFor(sessionId: string): string {
  return sessionId.toLowerCase().replace(/[^0-9a-f]/g, "");
}

export function desiredEvent(
  date: CalendarDate,
  options: { timeZone: string; dateUrl?: string },
): CalendarEvent {
  const name = (date.workshop ?? "").trim() || "Workshop";
  const starts = new Date(date.starts_at ?? 0);
  const minutes = date.duration_minutes && date.duration_minutes > 0 ? date.duration_minutes : 120;
  const ends =
    date.ends_at && Date.parse(date.ends_at) > starts.getTime()
      ? new Date(date.ends_at)
      : new Date(starts.getTime() + minutes * 60_000);
  const taken = Math.max(0, date.taken ?? 0);
  const capacity = Math.max(0, date.capacity ?? 0);

  const summary = date.private
    ? `Private · ${name} · ${taken} booked`
    : `${name} · ${taken}/${capacity}`;

  const lines: string[] = [];
  if (date.private) {
    lines.push(`Private date: ${taken} booked`);
  } else {
    lines.push(
      `${taken} of ${capacity} places taken${taken > capacity ? " (over the limit)" : ""}`,
    );
    if (date.shared_capacity !== null && date.shared_taken !== null) {
      lines.push(`Shared room: ${date.shared_taken} of ${date.shared_capacity} taken`);
    }
    lines.push(
      (date.seats_left ?? 0) > 0
        ? `${date.seats_left} ${date.seats_left === 1 ? "place" : "places"} left`
        : "Full",
    );
  }
  if (date.bookings_closed) lines.push("Online booking closed for this date");
  lines.push(
    `Starts ${formatTime(starts.toISOString(), options.timeZone)} ${zoneLabel(options.timeZone, starts)}`,
  );
  if (options.dateUrl) lines.push("", `Who's coming: ${options.dateUrl}`);
  lines.push("", "Kept in step with your bookings. Changes made here are replaced.");

  return {
    id: eventIdFor(date.session_id),
    summary,
    location: (date.location ?? "").trim(),
    description: lines.join("\n"),
    start: { dateTime: starts.toISOString(), timeZone: options.timeZone },
    end: { dateTime: ends.toISOString(), timeZone: options.timeZone },
    status: "confirmed",
    extendedProperties: { private: { [OWNER_MARK]: date.session_id } },
  };
}

/** A hash of what an event says, to tell whether it needs writing again. */
export function fingerprint(event: CalendarEvent): string {
  return createHash("sha256")
    .update(
      JSON.stringify([
        event.summary,
        event.location,
        event.description,
        event.start.dateTime,
        event.end.dateTime,
        event.start.timeZone,
      ]),
    )
    .digest("hex");
}

export type CalendarPlan = {
  /** Events to write (made or changed). */
  write: { sessionId: string; event: CalendarEvent; fingerprint: string; known: boolean }[];
  /** Events of ours to take off, with the date they were for. */
  remove: { sessionId: string; eventId: string }[];
  unchanged: number;
};

/** A day: written events are written again after this, in case someone edited them by hand. */
const REFRESH_MS = 24 * 3600_000;

/**
 * Compares what the dates call for with what we last wrote. Dates in the
 * window that aren't cancelled are written when new, changed, or not
 * written for a day; events we made for cancelled or removed dates go.
 * Dates outside the window that we once wrote are left alone, unless they
 * were cancelled or removed.
 */
export function planCalendar(
  dates: CalendarDate[],
  options: {
    timeZone: string;
    from: Date;
    to: Date;
    now: Date;
    dateUrl?: (sessionId: string) => string;
  },
): CalendarPlan {
  const plan: CalendarPlan = { write: [], remove: [], unchanged: 0 };
  for (const date of dates) {
    if (date.gone || date.cancelled || !date.starts_at) {
      if (date.event_id) plan.remove.push({ sessionId: date.session_id, eventId: date.event_id });
      continue;
    }
    const at = Date.parse(date.starts_at);
    if (at < options.from.getTime() || at >= options.to.getTime()) continue;
    const event = desiredEvent(date, {
      timeZone: options.timeZone,
      dateUrl: options.dateUrl?.(date.session_id),
    });
    const print = fingerprint(event);
    const fresh =
      date.synced_at !== null && options.now.getTime() - Date.parse(date.synced_at) < REFRESH_MS;
    if (date.event_id === event.id && date.fingerprint === print && fresh) {
      plan.unchanged += 1;
      continue;
    }
    plan.write.push({
      sessionId: date.session_id,
      event,
      fingerprint: print,
      known: date.event_id === event.id,
    });
  }
  return plan;
}
