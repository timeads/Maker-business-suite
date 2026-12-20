import { describe, expect, it } from "vitest";
import { GoogleCalendarError, type GoogleCalendarClient } from "./client";
import type { CalendarDate } from "./events";
import { drainCalendarSyncs } from "./worker";

const A = "1e3c9b2a-4f5d-4a6b-8c7d-9e0f1a2b3c4d";
const B = "2e3c9b2a-4f5d-4a6b-8c7d-9e0f1a2b3c4d";
const date = (over: Partial<CalendarDate>): CalendarDate => ({
  session_id: A,
  starts_at: "2027-03-06T15:00:00.000Z",
  ends_at: null,
  cancelled: false,
  private: false,
  bookings_closed: false,
  workshop: "Rug basics",
  location: "",
  duration_minutes: 120,
  taken: 1,
  capacity: 8,
  shared_capacity: null,
  shared_taken: null,
  seats_left: 7,
  event_id: null,
  fingerprint: null,
  synced_at: null,
  gone: false,
  ...over,
});

function fakeAdmin(dates: CalendarDate[]) {
  const finished: Record<string, unknown>[] = [];
  const admin = {
    rpc: async (name: string, args: Record<string, unknown>) => {
      if (name === "claim_calendar_syncs") {
        return {
          data: [{ tenant_id: "t1", slug: "studio", timezone: "America/New_York" }],
          error: null,
        };
      }
      if (name === "calendar_sessions") return { data: dates, error: null };
      if (name === "finish_calendar_sync") {
        finished.push(args);
        return { data: null, error: null };
      }
      throw new Error(name);
    },
  };
  return { admin: admin as never, finished };
}

const access = async () => ({
  connectionId: "c1",
  calendarId: "studio@group.calendar.google.com",
  account: { client_email: "robot@p.iam.gserviceaccount.com", private_key: "x" },
});

describe("keeping a calendar in step", () => {
  it("writes new dates, takes off cancelled ones, and writes down what it did", async () => {
    const { admin, finished } = fakeAdmin([
      date({}),
      date({ session_id: B, cancelled: true, event_id: "2e3c9b2a4f5d4a6b8c7d9e0f1a2b3c4d" }),
    ]);
    const seen: string[] = [];
    const client: GoogleCalendarClient = {
      calendarInfo: async () => ({ name: "", accessRole: "writer" }),
      upsert: async (e) => (seen.push(`upsert ${e.id}`), "created"),
      update: async (e) => void seen.push(`update ${e.id}`),
      patch: async (id) => void seen.push(`patch ${id}`),
      remove: async (id) => void seen.push(`remove ${id}`),
    };
    await drainCalendarSyncs(admin, {
      access,
      client: async () => client,
      open: async () => true,
      now: () => new Date("2027-03-01T12:00:00Z"),
    });
    expect(seen).toEqual([
      "upsert 1e3c9b2a4f5d4a6b8c7d9e0f1a2b3c4d",
      "remove 2e3c9b2a4f5d4a6b8c7d9e0f1a2b3c4d",
    ]);
    expect(finished[0]).toMatchObject({
      p_tenant_id: "t1",
      p_removed: [B],
      p_problem: "",
      p_counts: { created: 1, removed: 1, failed: 0 },
    });
    expect((finished[0].p_written as { session_id: string }[])[0].session_id).toBe(A);
  });

  it("writes down a refusal in plain words, names the robot, and keeps nothing it didn't write", async () => {
    const { admin, finished } = fakeAdmin([date({})]);
    const client: GoogleCalendarClient = {
      calendarInfo: async () => ({ name: "", accessRole: "writer" }),
      upsert: async () => {
        throw new GoogleCalendarError(403, "Forbidden");
      },
      update: async () => {},
      patch: async () => {},
      remove: async () => {},
    };
    await drainCalendarSyncs(admin, {
      access,
      client: async () => client,
      open: async () => true,
      now: () => new Date("2027-03-01T12:00:00Z"),
    });
    expect(finished[0].p_written).toEqual([]);
    expect(finished[0].p_problem).toContain("robot@p.iam.gserviceaccount.com");
  });

  it("does nothing on the calendar for a workspace without Bookings", async () => {
    const { admin, finished } = fakeAdmin([date({})]);
    await drainCalendarSyncs(admin, { access, open: async () => false });
    expect(finished[0].p_problem).toMatch(/plan/);
    expect(finished[0].p_written).toEqual([]);
  });
});
