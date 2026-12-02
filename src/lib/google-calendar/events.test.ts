import { describe, expect, it } from "vitest";
import { desiredEvent, eventIdFor, fingerprint, planCalendar, type CalendarDate } from "./events";

const ID = "1e3c9b2a-4f5d-4a6b-8c7d-9e0f1a2b3c4d";
const base: CalendarDate = {
  session_id: ID,
  starts_at: "2027-03-06T15:00:00.000Z",
  ends_at: null,
  cancelled: false,
  private: false,
  bookings_closed: false,
  workshop: "Rug basics",
  location: "Main studio",
  duration_minutes: 180,
  taken: 4,
  capacity: 10,
  shared_capacity: null,
  shared_taken: null,
  seats_left: 6,
  event_id: null,
  fingerprint: null,
  synced_at: null,
  gone: false,
};
const NY = "America/New_York";
const now = new Date("2027-03-01T12:00:00Z");
const window = {
  timeZone: NY,
  from: new Date("2027-02-28T12:00:00Z"),
  to: new Date("2027-09-01T00:00:00Z"),
  now,
};

describe("an event for a date", () => {
  it("uses the date's own id, so it can never be made twice", () => {
    expect(eventIdFor(ID)).toBe("1e3c9b2a4f5d4a6b8c7d9e0f1a2b3c4d");
    expect(eventIdFor(ID)).toMatch(/^[a-v0-9]{5,1024}$/);
  });

  it("says what's taken and left, where, and when, on the workspace's clock", () => {
    const e = desiredEvent(base, {
      timeZone: NY,
      dateUrl: "https://app.example/w/s/bookings/sessions/x",
    });
    expect(e.summary).toBe("Rug basics · 4/10");
    expect(e.location).toBe("Main studio");
    expect(e.description).toContain("4 of 10 places taken");
    expect(e.description).toContain("6 places left");
    expect(e.description).toContain("Starts 10:00 AM ET");
    expect(e.description).toContain("https://app.example/w/s/bookings/sessions/x");
    expect(e.start).toEqual({ dateTime: "2027-03-06T15:00:00.000Z", timeZone: NY });
    expect(e.end.dateTime).toBe("2027-03-06T18:00:00.000Z");
    expect(e.extendedProperties.private.mbs_session).toBe(ID);
  });

  it("keeps the local start right across the clock change", () => {
    // 2027-03-14 is the spring change in New York: 10am is 14:00 UTC after it.
    const after = desiredEvent(
      { ...base, starts_at: "2027-03-20T14:00:00.000Z" },
      { timeZone: NY },
    );
    expect(after.description).toContain("Starts 10:00 AM ET");
  });

  it("uses the date's own end when it has one", () => {
    const e = desiredEvent({ ...base, ends_at: "2027-03-06T16:30:00.000Z" }, { timeZone: NY });
    expect(e.end.dateTime).toBe("2027-03-06T16:30:00.000Z");
  });

  it("marks private dates, full dates, shared rooms and dates over the limit", () => {
    expect(desiredEvent({ ...base, private: true }, { timeZone: NY }).summary).toBe(
      "Private · Rug basics · 4 booked",
    );
    const full = desiredEvent(
      { ...base, taken: 12, seats_left: 0, shared_capacity: 14, shared_taken: 14 },
      { timeZone: NY },
    ).description;
    expect(full).toContain("(over the limit)");
    expect(full).toContain("Shared room: 14 of 14 taken");
    expect(full).toContain("Full");
  });
});

describe("planning a run", () => {
  it("makes new dates, leaves unchanged ones, and takes off cancelled and removed ones", () => {
    const written = desiredEvent(base, { timeZone: NY });
    const plan = planCalendar(
      [
        base,
        {
          ...base,
          session_id: "2e3c9b2a-4f5d-4a6b-8c7d-9e0f1a2b3c4d",
          event_id: "2e3c9b2a4f5d4a6b8c7d9e0f1a2b3c4d",
          fingerprint: fingerprint({ ...written, id: "2e3c9b2a4f5d4a6b8c7d9e0f1a2b3c4d" }),
          synced_at: "2027-03-01T11:00:00Z",
        },
        {
          ...base,
          session_id: "3e3c9b2a-4f5d-4a6b-8c7d-9e0f1a2b3c4d",
          cancelled: true,
          event_id: "3e3c",
        },
        {
          ...base,
          session_id: "4e3c9b2a-4f5d-4a6b-8c7d-9e0f1a2b3c4d",
          gone: true,
          starts_at: null,
          event_id: "4e3c",
        },
        { ...base, session_id: "5e3c9b2a-4f5d-4a6b-8c7d-9e0f1a2b3c4d", cancelled: true },
      ],
      window,
    );
    expect(plan.write.map((w) => w.sessionId)).toEqual([ID]);
    expect(plan.write[0].known).toBe(false);
    expect(plan.unchanged).toBe(1);
    expect(plan.remove.map((r) => r.eventId)).toEqual(["3e3c", "4e3c"]);
  });

  it("writes again when a date changed, or a day has passed", () => {
    const e = desiredEvent(base, { timeZone: NY });
    const stored = {
      ...base,
      event_id: e.id,
      fingerprint: fingerprint(e),
      synced_at: "2027-03-01T11:00:00Z",
    };
    expect(planCalendar([stored], window).unchanged).toBe(1);
    expect(planCalendar([{ ...stored, taken: 5, seats_left: 5 }], window).write[0].known).toBe(
      true,
    );
    expect(
      planCalendar([{ ...stored, synced_at: "2027-02-27T11:00:00Z" }], window).write,
    ).toHaveLength(1);
  });

  it("leaves dates outside the window alone", () => {
    expect(planCalendar([{ ...base, starts_at: "2028-01-01T15:00:00Z" }], window).write).toEqual(
      [],
    );
  });
});
