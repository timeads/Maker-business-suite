import { describe, expect, it, vi } from "vitest";
import { EventbriteError, eventbriteUtc, type EventbriteClient } from "./client";
import { eventAlreadyThere, putDateOnEventbrite, type ClaimedNewEvent } from "./new-events";

vi.mock("../messages/alerts", () => ({ postAlert: vi.fn() }));
vi.mock("../module-access", () => ({ featureOpen: vi.fn(async () => true) }));

const job = (over: Partial<ClaimedNewEvent> = {}): ClaimedNewEvent => ({
  id: "n1",
  tenant_id: "t1",
  session_id: "s1",
  event_id: null,
  from_event_id: "1001",
  from_ticket_class_id: "77",
  from_event_name: "One Day Tufting Workshop",
  starts_at: "2027-02-06T15:00:00.000Z",
  ends_at: "2027-02-06T20:00:00.000Z",
  timezone: "America/New_York",
  tries: 1,
  ...over,
});

function client(over: Partial<EventbriteClient> = {}) {
  const calls: string[] = [];
  const fake: EventbriteClient = {
    organizations: async () => [],
    listEvents: async () => {
      calls.push("list");
      return [];
    },
    getTicketClass: async (_e, t) => ({
      id: t,
      name: "General admission",
      quantityTotal: 12,
      quantitySold: 0,
      hidden: false,
    }),
    updateTicketClass: async () => {},
    getOrder: async () => {
      throw new Error("not set");
    },
    listWebhooks: async () => [],
    createWebhook: async () => "1",
    getEvent: async (id) => {
      calls.push(`get ${id}`);
      return {
        id,
        name: "One Day Tufting Workshop",
        startUtc: "2027-02-06T15:00:00Z",
        status: "draft",
        ticketClasses: [
          { id: "501", name: "Early bird" },
          { id: "502", name: "General admission" },
        ],
      };
    },
    copyEvent: async (id) => {
      calls.push(`copy ${id}`);
      return "9001";
    },
    setEventTimes: async (id, start, end, tz) => {
      calls.push(`times ${id} ${start} ${end} ${tz}`);
    },
    publishEvent: async (id) => {
      calls.push(`publish ${id}`);
    },
    ...over,
  };
  return { fake, calls };
}

describe("putting a new date on Eventbrite", () => {
  it("copies, writes the copy down first, sets the time, publishes and picks the same ticket", async () => {
    const { fake, calls } = client();
    const noted: string[] = [];
    const result = await putDateOnEventbrite(job(), fake, "org", new Set(), async (id) => {
      noted.push(id);
      calls.push(`note ${id}`);
    });
    expect(result).toEqual({
      outcome: "done",
      eventId: "9001",
      ticketClassId: "502",
      name: "One Day Tufting Workshop",
      found: false,
    });
    expect(noted).toEqual(["9001"]);
    expect(calls).toEqual([
      "list",
      "copy 1001",
      "note 9001",
      "times 9001 2027-02-06T15:00:00.000Z 2027-02-06T20:00:00.000Z America/New_York",
      "get 9001",
      "publish 9001",
    ]);
  });

  it("links an event of the same name already at that minute instead of copying", async () => {
    const { fake, calls } = client({
      listEvents: async () => [
        {
          id: "7001",
          name: "Mini-tuft",
          startUtc: "2027-02-06T15:00:00Z",
          ticketClasses: [],
        },
        {
          id: "7002",
          name: "one day  tufting workshop",
          startUtc: "2027-02-06T15:00:00Z",
          ticketClasses: [],
        },
      ],
    });
    const result = await putDateOnEventbrite(job(), fake, "org", new Set(), async () => {
      throw new Error("no copy should be written down");
    });
    expect(result).toMatchObject({ outcome: "done", eventId: "7002", found: true });
    expect(calls.some((c) => c.startsWith("copy"))).toBe(false);
    expect(calls.some((c) => c.startsWith("times"))).toBe(false);
  });

  it("carries on from an earlier try's copy without copying again", async () => {
    const { fake, calls } = client();
    const result = await putDateOnEventbrite(
      job({ event_id: "9001" }),
      fake,
      "org",
      new Set(),
      async () => {},
    );
    expect(result).toMatchObject({ outcome: "done", eventId: "9001" });
    expect(calls.some((c) => c.startsWith("copy") || c === "list")).toBe(false);
  });

  it("is unsure when a copy gets no clear answer, and refused when Eventbrite says no", async () => {
    const unclear = client({
      copyEvent: async () => {
        throw new EventbriteError("x", 500, "", "Server error", "unknown");
      },
    });
    expect(
      await putDateOnEventbrite(job(), unclear.fake, "org", new Set(), async () => {}),
    ).toMatchObject({ outcome: "unsure" });

    const no = client({
      copyEvent: async () => {
        throw new EventbriteError("x", 400, "ARGUMENTS_ERROR", "Not allowed", "no");
      },
    });
    expect(
      await putDateOnEventbrite(job(), no.fake, "org", new Set(), async () => {}),
    ).toMatchObject({ outcome: "refused", detail: expect.stringContaining("Not allowed") });
  });

  it("doesn't publish an event that is live already, and says when publishing fails", async () => {
    const live = client({
      getEvent: async (id) => ({
        id,
        name: "One Day Tufting Workshop",
        startUtc: null,
        status: "live",
        ticketClasses: [{ id: "601", name: "Ticket" }],
      }),
    });
    const done = await putDateOnEventbrite(job(), live.fake, "org", new Set(), async () => {});
    expect(done).toMatchObject({ outcome: "done", ticketClassId: "601" });
    expect(live.calls.some((c) => c.startsWith("publish"))).toBe(false);

    const stuck = client({
      publishEvent: async () => {
        throw new EventbriteError("x", 400, "", "Add a ticket first", "no");
      },
    });
    expect(
      await putDateOnEventbrite(job(), stuck.fake, "org", new Set(), async () => {}),
    ).toMatchObject({ outcome: "refused", detail: expect.stringContaining("draft") });
  });

  it("asks for a linked date first when the workshop has none to copy", async () => {
    const { fake, calls } = client();
    const result = await putDateOnEventbrite(
      job({ from_event_id: null }),
      fake,
      "org",
      new Set(),
      async () => {},
    );
    expect(result).toMatchObject({ outcome: "refused" });
    expect(calls).toEqual([]);
  });
});

describe("an event already there", () => {
  const events = [
    { id: "1", name: "Rug night", startUtc: "2027-01-09T23:00:00Z", ticketClasses: [] },
    { id: "2", name: "Rug night", startUtc: "2027-01-09T23:00:00Z", ticketClasses: [] },
    { id: "3", name: "Rug night", startUtc: "2027-01-16T23:00:00Z", ticketClasses: [] },
  ];
  it("never guesses between two, and passes over linked ones", () => {
    expect(eventAlreadyThere("2027-01-09T23:00:00Z", "Rug night", events, new Set())).toBeNull();
    expect(eventAlreadyThere("2027-01-09T23:00:00Z", "Rug night", events, new Set(["1"]))?.id).toBe(
      "2",
    );
    expect(eventAlreadyThere("2027-01-16T23:00:30Z", "Rug night", events, new Set())?.id).toBe("3");
    expect(eventAlreadyThere("2027-01-16T23:00:00Z", "Other", events, new Set())).toBeNull();
  });
});

describe("Eventbrite's time form", () => {
  it("is whole seconds with a Z", () => {
    expect(eventbriteUtc("2027-02-06T15:00:00.000Z")).toBe("2027-02-06T15:00:00Z");
    expect(eventbriteUtc("2027-02-06T10:00:00-05:00")).toBe("2027-02-06T15:00:00Z");
  });
});
