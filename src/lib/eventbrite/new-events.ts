import type { SupabaseClient } from "@supabase/supabase-js";
import type { TokenDeps } from "../connections/tokens";
import { postAlert } from "../messages/alerts";
import { featureOpen } from "../module-access";
import { getEventbriteAccess } from "./access";
import {
  EventbriteError,
  createEventbriteClient,
  type EventbriteAccess,
  type EventbriteClient,
  type EventbriteEvent,
} from "./client";
import { pickTicketClass } from "./events";

/**
 * Events made for new dates, and moved with them (the owner's choice;
 * docs/eventbrite.md, "Events made for you").
 *
 * A new date of a workshop already sold on Eventbrite is put on by copying
 * the event its latest linked date sells through, setting the copy's day and
 * time, publishing it and linking it. Before copying, an event of the same
 * name already at that very minute (one made by hand, or an earlier copy
 * whose time was set) is linked instead, so nothing is doubled. The copy is
 * the only step that can't safely be asked twice: its id is written down the
 * moment Eventbrite gives it, and a copy we never heard back about waits for
 * a person. Setting a time and publishing are safe to ask again.
 *
 * Nothing here cancels, unpublishes or deletes anything on Eventbrite.
 */

export type ClaimedNewEvent = {
  id: string;
  tenant_id: string;
  session_id: string;
  /** The copy, once Eventbrite gave its id (an earlier try got that far). */
  event_id: string | null;
  from_event_id: string | null;
  from_ticket_class_id: string | null;
  from_event_name: string | null;
  starts_at: string;
  ends_at: string;
  timezone: string;
  tries: number;
};

export type NewEventResult =
  | { outcome: "done"; eventId: string; ticketClassId: string | null; name: string; found: boolean }
  | { outcome: "refused" | "unsure"; detail: string };

/** Tries a refusal gets by itself before it waits for a manager (the database's number). */
export const NEW_EVENT_TRIES = 3;

const minute = (iso: string | null) => {
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isFinite(t) ? Math.floor(t / 60_000) : null;
};
const sameName = (a: string, b: string) =>
  a.trim().toLowerCase().replace(/\s+/g, " ") === b.trim().toLowerCase().replace(/\s+/g, " ");

/**
 * An event already on Eventbrite for this date: the source's name at the
 * date's very minute, linked to no date. Two such: no guess.
 */
export function eventAlreadyThere(
  startsAt: string,
  name: string,
  events: EventbriteEvent[],
  taken: ReadonlySet<string>,
): EventbriteEvent | null {
  const at = minute(startsAt);
  if (at === null || !name) return null;
  const same = events.filter(
    (e) => !taken.has(e.id) && minute(e.startUtc) === at && sameName(e.name, name),
  );
  return same.length === 1 ? same[0] : null;
}

const said = (err: unknown) =>
  err instanceof EventbriteError
    ? err.isAuthError
      ? "Eventbrite didn't accept your token. Reconnect Eventbrite under Connections."
      : err.words
    : "We couldn't reach Eventbrite.";

/**
 * Puts one date on Eventbrite. `note` writes the copy's id down; it is called
 * before anything else is asked, and if it throws the copy's id is in the
 * error the caller keeps.
 */
export async function putDateOnEventbrite(
  job: ClaimedNewEvent,
  client: EventbriteClient,
  organizationId: string,
  taken: ReadonlySet<string>,
  note: (eventId: string) => Promise<void>,
): Promise<NewEventResult> {
  if (!job.from_event_id) {
    return {
      outcome: "refused",
      detail:
        "Link one of this workshop's dates to its Eventbrite event first: new dates are copied from it.",
    };
  }
  const sourceName = job.from_event_name ?? "";
  const label = sourceName ? `“${sourceName}”` : "the workshop's event";
  let eventId = job.event_id;
  let found = false;

  if (!eventId) {
    let events: EventbriteEvent[];
    try {
      events = await client.listEvents(organizationId, ["draft", "live", "started"]);
    } catch (err) {
      return { outcome: "refused", detail: `We couldn't read your events: ${said(err)}` };
    }
    const there = eventAlreadyThere(job.starts_at, sourceName, events, taken);
    if (there) {
      eventId = there.id;
      found = true;
    } else {
      try {
        eventId = await client.copyEvent(job.from_event_id);
      } catch (err) {
        if (err instanceof EventbriteError && err.applied === "no") {
          return { outcome: "refused", detail: `Eventbrite wouldn't copy ${label}: ${said(err)}` };
        }
        return {
          outcome: "unsure",
          detail: `We asked Eventbrite for a copy of ${label} and didn't get a clear answer, so there may be a draft copy there. Look in your Eventbrite drafts, delete it or leave it, then press Try again.`,
        };
      }
      await note(eventId);
    }
  }

  // The day and time: set on a copy (it starts with the source's); an event
  // found at the right minute is the person's own and left as it is.
  if (!found) {
    try {
      await client.setEventTimes(eventId, job.starts_at, job.ends_at, job.timezone);
    } catch (err) {
      return {
        outcome: "refused",
        detail: `The copy is made, but Eventbrite wouldn't take its day and time: ${said(err)}`,
      };
    }
  }

  let event;
  try {
    event = await client.getEvent(eventId);
  } catch (err) {
    return { outcome: "refused", detail: `We couldn't read the new event back: ${said(err)}` };
  }
  if (event.status === "draft") {
    try {
      await client.publishEvent(eventId);
    } catch (err) {
      return {
        outcome: "refused",
        detail: `The event is on Eventbrite as a draft, but it wouldn't publish: ${said(err)}`,
      };
    }
  }

  // The ticket type to keep in step: the one named like the source's, else the first.
  let wanted: string | null = null;
  if (job.from_ticket_class_id) {
    try {
      const source = await client.getTicketClass(job.from_event_id, job.from_ticket_class_id);
      wanted = event.ticketClasses.find((t) => sameName(t.name, source.name))?.id ?? null;
    } catch {
      // The first ticket type will do.
    }
  }
  return {
    outcome: "done",
    eventId,
    ticketClassId: pickTicketClass(event, wanted),
    name: event.name,
    found,
  };
}

export type NewEventDeps = {
  tokenDeps?: TokenDeps;
  access?: (tenantId: string) => Promise<EventbriteAccess>;
  client?: (access: EventbriteAccess) => EventbriteClient;
  open?: (tenantId: string) => Promise<boolean>;
  alert?: typeof postAlert;
};

function connectionsFor(deps: NewEventDeps) {
  const cache = new Map<string, Promise<{ client: EventbriteClient; organizationId: string }>>();
  return (tenantId: string) => {
    let found = cache.get(tenantId);
    if (!found) {
      found = (deps.access ?? ((id) => getEventbriteAccess(id, deps.tokenDeps)))(tenantId).then(
        (access) => ({
          client: (deps.client ?? ((a) => createEventbriteClient(a)))(access),
          organizationId: access.organizationId,
        }),
      );
      found.catch(() => cache.delete(tenantId));
      cache.set(tenantId, found);
    }
    return found;
  };
}

const whenWords = (iso: string, timezone: string) =>
  new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(new Date(iso));

/** Puts every new date due one on Eventbrite. Returns how many were handled. */
export async function drainEventbriteNewEvents(
  admin: SupabaseClient,
  deps: NewEventDeps = {},
): Promise<number> {
  const { data, error } = await admin.rpc("claim_eventbrite_new_events", { p_limit: 10 });
  if (error) throw new Error(`Could not claim new Eventbrite events: ${error.message}`);
  const jobs = (data ?? []) as ClaimedNewEvent[];
  if (jobs.length === 0) return 0;
  const connectionFor = connectionsFor(deps);
  const open = deps.open ?? ((id: string) => featureOpen(id, "eventbrite", admin));
  const alert = deps.alert ?? postAlert;
  const takenBy = new Map<string, Set<string>>();
  const takenFor = async (tenantId: string) => {
    let taken = takenBy.get(tenantId);
    if (!taken) {
      const { data: rows } = await admin
        .from("eventbrite_listings")
        .select("event_id")
        .eq("tenant_id", tenantId);
      taken = new Set(((rows ?? []) as { event_id: string }[]).map((r) => r.event_id));
      takenBy.set(tenantId, taken);
    }
    return taken;
  };

  for (const job of jobs) {
    let result: NewEventResult;
    if (!(await open(job.tenant_id))) {
      result = {
        outcome: "refused",
        detail: "Eventbrite isn't part of this workspace's plan right now.",
      };
    } else {
      let connection;
      try {
        connection = await connectionFor(job.tenant_id);
      } catch {
        connection = null;
      }
      if (!connection || !connection.organizationId) {
        result = {
          outcome: "refused",
          detail: "Eventbrite isn't connected right now. Reconnect it under Connections.",
        };
      } else {
        const taken = await takenFor(job.tenant_id);
        try {
          result = await putDateOnEventbrite(
            job,
            connection.client,
            connection.organizationId,
            taken,
            async (eventId) => {
              const { error: noteError } = await admin.rpc("note_eventbrite_new_event", {
                p_id: job.id,
                p_event_id: eventId,
                p_from_event_id: job.from_event_id,
              });
              if (noteError) {
                throw new Error(`Eventbrite made event ${eventId}, but we couldn't write it down.`);
              }
            },
          );
        } catch (err) {
          result = {
            outcome: "unsure",
            detail:
              err instanceof Error && err.message.startsWith("Eventbrite made event")
                ? `${err.message} Link that event to the date by hand.`
                : "Something went wrong part-way through. Look in your Eventbrite drafts, then press Try again.",
          };
        }
        if (result.outcome === "done") taken.add(result.eventId);
      }
    }

    const { error: finishError } = await admin.rpc("finish_eventbrite_new_event", {
      p_id: job.id,
      p_outcome: result.outcome,
      p_detail: result.outcome === "done" ? null : result.detail,
      p_event_id: result.outcome === "done" ? result.eventId : null,
      p_ticket_class_id: result.outcome === "done" ? result.ticketClassId : null,
      p_event_name: result.outcome === "done" ? result.name : null,
      p_found: result.outcome === "done" ? result.found : false,
    });
    if (finishError) {
      console.error(`could not finish new Eventbrite event ${job.id}: ${finishError.message}`);
    }
    const what = `${job.from_event_name ? `“${job.from_event_name}” on ` : "the date "}${whenWords(job.starts_at, job.timezone)}`;
    if (result.outcome === "unsure") {
      await alert(
        admin,
        job.tenant_id,
        "bookings",
        `We may not have put ${what} on Eventbrite: ${result.detail}`,
      );
    } else if (result.outcome === "refused" && job.tries >= NEW_EVENT_TRIES) {
      await alert(
        admin,
        job.tenant_id,
        "bookings",
        `We couldn't put ${what} on Eventbrite: ${result.detail} Press “Try again” on Bookings → Eventbrite once it's sorted.`,
      );
    }
  }
  return jobs.length;
}

export type ClaimedMove = {
  id: string;
  tenant_id: string;
  session_id: string;
  event_id: string;
  event_name: string;
  starts_at: string;
  ends_at: string;
  timezone: string;
  move_tries: number;
};

/** Moves each linked event whose date moved here. Returns how many were handled. */
export async function drainEventbriteMoves(
  admin: SupabaseClient,
  deps: NewEventDeps = {},
): Promise<number> {
  const { data, error } = await admin.rpc("claim_eventbrite_moves", { p_limit: 20 });
  if (error) throw new Error(`Could not claim Eventbrite moves: ${error.message}`);
  const moves = (data ?? []) as ClaimedMove[];
  if (moves.length === 0) return 0;
  const connectionFor = connectionsFor(deps);
  const open = deps.open ?? ((id: string) => featureOpen(id, "eventbrite", admin));
  const alert = deps.alert ?? postAlert;
  for (const move of moves) {
    let detail: string | null = null;
    if (!(await open(move.tenant_id))) {
      detail = "Eventbrite isn't part of this workspace's plan right now.";
    } else {
      try {
        const { client } = await connectionFor(move.tenant_id);
        await client.setEventTimes(move.event_id, move.starts_at, move.ends_at, move.timezone);
      } catch (err) {
        detail = `Eventbrite wouldn't take the new day and time: ${said(err)}`;
      }
    }
    const { error: finishError } = await admin.rpc("finish_eventbrite_move", {
      p_id: move.id,
      p_done: detail === null,
      p_starts_at: move.starts_at,
      p_ends_at: move.ends_at,
      p_detail: detail,
    });
    if (finishError) {
      console.error(`could not finish Eventbrite move ${move.id}: ${finishError.message}`);
    }
    if (detail && move.move_tries >= NEW_EVENT_TRIES) {
      const event = move.event_name ? `“${move.event_name}”` : "a linked event";
      await alert(
        admin,
        move.tenant_id,
        "bookings",
        `We couldn't move ${event} on Eventbrite to ${whenWords(move.starts_at, move.timezone)}: ${detail} Change it on Eventbrite, or press “Try again” on Bookings → Eventbrite.`,
      );
    }
  }
  return moves.length;
}
