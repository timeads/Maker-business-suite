import { describe, expect, it } from "vitest";
import { defaultDoc } from "../design";
import { campaignContent, classDateChoices, loadClassDates, type SessionRow } from "./render";

const fixed = {
  v: 1,
  width: 600,
  pageBg: "#ece8e3",
  pageSpace: 24,
  fonts: [],
  preheader: "Three new colours this week",
  root: {
    t: "box",
    id: "root",
    dir: "col",
    children: [
      {
        t: "text",
        id: "hello",
        runs: [{ text: "Hello from the studio" }],
        size: 20,
        lineHeight: 28,
        color: "#222222",
        font: "Arial, sans-serif",
        weight: 400,
        align: "left",
      },
    ],
  },
};

describe("campaignContent", () => {
  it("draws a builder email without its own preview line, and offers its subject", () => {
    const doc = defaultDoc();
    doc.meta = { subject: "Spring classes are open", previewText: "Book before Friday" };
    const content = campaignContent({ title: "Spring", doc })!;
    expect(content.subject).toBe("Spring classes are open");
    expect(content.previewText).toBe("Book before Friday");
    expect(content.html).toContain("<html");
    // campaignMessage adds the campaign's preview line; the design's isn't there twice.
    expect(content.html).not.toContain("Book before Friday");
  });

  it("falls back to the email's title for the subject", () => {
    const doc = defaultDoc();
    expect(campaignContent({ title: "  May news ", doc })!.subject).toBe("May news");
  });

  it("draws a Stitch email from `fixed`, not the doc", () => {
    const content = campaignContent({ title: "Stitched", doc: {}, fixed })!;
    expect(content).not.toBeNull();
    expect(content.subject).toBe("Stitched");
    expect(content.previewText).toBe("Three new colours this week");
    expect(content.html).not.toContain("Three new colours this week");
    expect(content.html).toContain("<html");
  });

  it("says null when a Stitch email can't be read", () => {
    expect(campaignContent({ title: "Broken", doc: {}, fixed: { v: 9 } })).toBeNull();
  });
});

describe("classDateChoices", () => {
  const now = new Date("2027-03-10T12:00:00Z");
  const session = (id: string, startsAt: string, extra: Partial<SessionRow> = {}): SessionRow => ({
    id,
    starts_at: startsAt,
    cancelled_at: null,
    service_name: "Wheel basics",
    ...extra,
  });

  it("offers coming dates soonest first, then recent ones latest first", () => {
    const sessions = [
      session("past-old", "2027-03-01T23:00:00Z"),
      session("soon", "2027-03-12T23:00:00Z"),
      session("past-new", "2027-03-08T23:00:00Z"),
      session("later", "2027-04-20T22:00:00Z"),
    ];
    const booked = new Map(sessions.map((s) => [s.id, 3]));
    const dates = classDateChoices(sessions, booked, "America/New_York", now);
    expect(dates.map((d) => d.id)).toEqual(["soon", "later", "past-new", "past-old"]);
    expect(dates[0]).toMatchObject({ upcoming: true, booked: 3 });
    expect(dates[0].label).toBe("Wheel basics · Fri, Mar 12 at 6:00 PM · 3 booked");
    expect(dates[2].upcoming).toBe(false);
  });

  it("leaves out dates nobody is booked on, cancelled ones, and ones too far either way", () => {
    const sessions = [
      session("empty", "2027-03-12T23:00:00Z"),
      session("cancelled", "2027-03-12T23:00:00Z", { cancelled_at: "2027-03-05T00:00:00Z" }),
      session("long-ago", "2027-02-01T23:00:00Z"),
      session("far-off", "2027-09-01T23:00:00Z"),
      session("ok", "2027-03-11T23:00:00Z", { service_name: "  " }),
    ];
    const booked = new Map([
      ["cancelled", 2],
      ["long-ago", 2],
      ["far-off", 2],
      ["ok", 1],
    ]);
    const dates = classDateChoices(sessions, booked, "UTC", now);
    expect(dates.map((d) => d.id)).toEqual(["ok"]);
    expect(dates[0].label.startsWith("Class · ")).toBe(true);
  });
});

describe("loadClassDates", () => {
  type Call = { table: string; filters: unknown[][] };

  function fakeClient(tables: Record<string, unknown[]>, calls: Call[]) {
    return {
      from(table: string) {
        const call: Call = { table, filters: [] };
        calls.push(call);
        const chain: Record<string, unknown> = {};
        for (const name of ["select", "eq", "is", "gte", "lte", "order", "limit", "in", "range"]) {
          chain[name] = (...args: unknown[]) => {
            call.filters.push([name, ...args]);
            return chain;
          };
        }
        chain.then = (resolve: (v: unknown) => void) =>
          resolve({ data: tables[table] ?? [], error: null });
        return chain;
      },
    };
  }

  it("asks for this workspace's dates and counts only confirmed bookings", async () => {
    const calls: Call[] = [];
    const client = fakeClient(
      {
        sessions: [
          {
            id: "s1",
            starts_at: "2027-03-12T23:00:00Z",
            cancelled_at: null,
            services: { name: "Glazing" },
          },
        ],
        bookings: [{ session_id: "s1" }, { session_id: "s1" }],
      },
      calls,
    );
    const dates = await loadClassDates(
      client as never,
      "tenant-1",
      "UTC",
      new Date("2027-03-10T12:00:00Z"),
    );
    expect(dates).toHaveLength(1);
    expect(dates[0]).toMatchObject({ id: "s1", booked: 2 });
    expect(calls[0].filters).toContainEqual(["eq", "tenant_id", "tenant-1"]);
    expect(calls[1].filters).toContainEqual(["eq", "tenant_id", "tenant-1"]);
    expect(calls[1].filters).toContainEqual(["eq", "status", "confirmed"]);
  });
});
