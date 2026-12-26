import { describe, expect, it } from "vitest";
import { z } from "zod";
import { classFeedAnswer, eventbriteUrl, feedInstant, type ClassFeedRow } from "./class-feed";

// The shape the website checks before it builds (its docs/DATA_CONTRACT.md §2).
const siteSchema = z.object({
  found: z.literal(true),
  joins_list: z.boolean(),
  classes: z.array(
    z.object({
      session_id: z.string().uuid(),
      service_slug: z.string().min(1),
      service_name: z.string().min(1),
      description: z.string().nullable(),
      location: z.string().nullable(),
      starts_at: z.string().datetime(),
      ends_at: z.string().datetime().nullable(),
      price_cents: z.number().int().nonnegative(),
      currency: z.string().nullable(),
      capacity: z.number().int().nonnegative(),
      seats_left: z.number().int(),
      bookings_closed: z.boolean().nullable(),
      eventbrite_url: z.string().url().nullable(),
    }),
  ),
});

const row = (over: Partial<ClassFeedRow> = {}): ClassFeedRow => ({
  session_id: "6f1b8d6e-4a54-4bb4-9b1e-2c2b7d5b0c11",
  service_slug: "intro-to-clay",
  service_name: "Intro to clay: hand-build a planter",
  description: "Bring an apron.",
  location: "The studio, 12 Kiln Lane",
  starts_at: "2027-01-16T15:00:00+00:00",
  ends_at: "2027-01-16T21:00:00+00:00",
  price_cents: 16500,
  capacity: 10,
  seats_left: 3,
  bookings_closed: false,
  eventbrite_event_id: null,
  ...over,
});

describe("the class list for a business's own website", () => {
  it("answers in exactly the agreed shape", () => {
    const answer = classFeedAnswer([row(), row({ eventbrite_event_id: "123" })], "USD");
    expect(siteSchema.parse(answer)).toEqual(answer);
    expect(answer).toEqual({
      found: true,
      joins_list: false,
      classes: [
        {
          session_id: "6f1b8d6e-4a54-4bb4-9b1e-2c2b7d5b0c11",
          service_slug: "intro-to-clay",
          service_name: "Intro to clay: hand-build a planter",
          description: "Bring an apron.",
          location: "The studio, 12 Kiln Lane",
          starts_at: "2027-01-16T15:00:00Z",
          ends_at: "2027-01-16T21:00:00Z",
          price_cents: 16500,
          currency: "usd",
          capacity: 10,
          seats_left: 3,
          bookings_closed: false,
          eventbrite_url: null,
        },
        expect.objectContaining({ eventbrite_url: "https://www.eventbrite.com/e/123" }),
      ],
    });
  });

  it("turns blank words into null and keeps numbers whole and never negative", () => {
    const [only] = (
      classFeedAnswer(
        [row({ description: "  ", location: "", seats_left: -2, capacity: 4.0, price_cents: 0 })],
        "usd",
      ) as { classes: unknown[] }
    ).classes as Record<string, unknown>[];
    expect(only).toMatchObject({
      description: null,
      location: null,
      seats_left: 0,
      capacity: 4,
      price_cents: 0,
    });
  });

  it("writes times in UTC with a Z, from any offset the database uses", () => {
    expect(feedInstant("2027-01-16 10:00:00-05")).toBe("2027-01-16T15:00:00Z");
    expect(feedInstant("2027-01-16T15:00:00.250Z")).toBe("2027-01-16T15:00:00.250Z");
    expect(() => feedInstant("someday")).toThrow();
  });

  it("links to Eventbrite only for a well-formed event number", () => {
    expect(eventbriteUrl("987654")).toBe("https://www.eventbrite.com/e/987654");
    expect(eventbriteUrl("12/../x")).toBeNull();
    expect(eventbriteUrl(null)).toBeNull();
  });

  it("answers an empty list for a workspace with nothing coming up", () => {
    expect(classFeedAnswer([], "usd")).toEqual({ found: true, joins_list: false, classes: [] });
  });

  it("says whether booking through the site puts people on the list", () => {
    expect(classFeedAnswer([], "usd", true)).toMatchObject({ joins_list: true });
  });
});
