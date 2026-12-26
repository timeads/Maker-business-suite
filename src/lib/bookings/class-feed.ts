/**
 * The class list a business's own website reads (`/api/book/classes`), built
 * at the site's build time and polled by its pages for places left. The site
 * checks the answer strictly and fails its build on anything else, so every
 * field here is pinned to the agreed shape. Pure, so it is tested without a
 * database.
 */

/** One row of `public_class_feed`, as the database hands it over. */
export type ClassFeedRow = {
  session_id: string;
  service_slug: string;
  service_name: string;
  description: string | null;
  location: string | null;
  starts_at: string;
  ends_at: string | null;
  price_cents: number;
  capacity: number;
  seats_left: number;
  bookings_closed: boolean | null;
  eventbrite_event_id: string | null;
};

export type FeedClass = {
  session_id: string;
  service_slug: string;
  service_name: string;
  description: string | null;
  location: string | null;
  starts_at: string;
  ends_at: string | null;
  price_cents: number;
  currency: string | null;
  capacity: number;
  seats_left: number;
  bookings_closed: boolean | null;
  eventbrite_url: string | null;
};

export type ClassFeedAnswer =
  | { found: false }
  | {
      found: true;
      classes: FeedClass[];
      /** Whether booking through the site puts the person on the list ("Add people who book to my list"). */
      joins_list: boolean;
    };

/** "2027-01-16T15:00:00Z": UTC, whole seconds unless the date has more. */
export function feedInstant(value: string): string {
  const instant = new Date(value);
  if (Number.isNaN(instant.getTime())) throw new Error("A class date could not be read");
  return instant.toISOString().replace(/\.000Z$/, "Z");
}

const wholeAtLeast = (value: unknown, min: number) => {
  const n = Number(value);
  return Number.isFinite(n) ? Math.max(min, Math.trunc(n)) : min;
};

const words = (value: string | null) => {
  const trimmed = value?.trim() ?? "";
  return trimmed ? trimmed : null;
};

/** Eventbrite event ids are digits only, so the link is always well formed. */
export function eventbriteUrl(eventId: string | null): string | null {
  return eventId && /^[0-9]{1,30}$/.test(eventId)
    ? `https://www.eventbrite.com/e/${eventId}`
    : null;
}

export function classFeedAnswer(
  rows: ClassFeedRow[],
  currency: string,
  joinsList = false,
): ClassFeedAnswer {
  const code = currency.trim().toLowerCase();
  return {
    found: true,
    joins_list: joinsList,
    classes: rows.map((row) => ({
      session_id: row.session_id,
      service_slug: row.service_slug,
      service_name: row.service_name,
      description: words(row.description),
      location: words(row.location),
      starts_at: feedInstant(row.starts_at),
      ends_at: row.ends_at ? feedInstant(row.ends_at) : null,
      price_cents: wholeAtLeast(row.price_cents, 0),
      currency: /^[a-z]{3}$/.test(code) ? code : null,
      capacity: wholeAtLeast(row.capacity, 0),
      seats_left: wholeAtLeast(row.seats_left, 0),
      bookings_closed: row.bookings_closed ?? null,
      eventbrite_url: eventbriteUrl(row.eventbrite_event_id),
    })),
  };
}
