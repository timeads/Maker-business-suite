import { describe, expect, it } from "vitest";
import { isTimeZone, utcToZoned, whenWords, zonedToUtc } from "./schedule-time";

describe("zonedToUtc", () => {
  it("reads a winter time in New York as five hours behind UTC", () => {
    expect(zonedToUtc("2027-01-15", "09:30", "America/New_York")).toEqual({
      iso: "2027-01-15T14:30:00.000Z",
      shifted: false,
    });
  });

  it("reads a summer time in New York as four hours behind UTC", () => {
    expect(zonedToUtc("2027-07-04", "18:00", "America/New_York")?.iso).toBe(
      "2027-07-04T22:00:00.000Z",
    );
  });

  it("handles the hours either side of spring forward", () => {
    // 2027-03-14: New York's clocks jump from 2:00 to 3:00.
    expect(zonedToUtc("2027-03-14", "01:59", "America/New_York")?.iso).toBe(
      "2027-03-14T06:59:00.000Z",
    );
    expect(zonedToUtc("2027-03-14", "03:00", "America/New_York")?.iso).toBe(
      "2027-03-14T07:00:00.000Z",
    );
  });

  it("moves a time in the skipped hour later, and says so", () => {
    // 2:30 doesn't happen that night; it goes at 3:30 EDT.
    const moment = zonedToUtc("2027-03-14", "02:30", "America/New_York");
    expect(moment).toEqual({ iso: "2027-03-14T07:30:00.000Z", shifted: true });
    expect(utcToZoned(moment!.iso, "America/New_York")).toEqual({
      date: "2027-03-14",
      time: "03:30",
    });
  });

  it("takes the first of a time that happens twice in autumn", () => {
    // 2027-11-07: 1:30 AM happens in EDT, then again in EST. The first is 05:30 UTC.
    expect(zonedToUtc("2027-11-07", "01:30", "America/New_York")).toEqual({
      iso: "2027-11-07T05:30:00.000Z",
      shifted: false,
    });
    expect(zonedToUtc("2027-11-07", "02:30", "America/New_York")?.iso).toBe(
      "2027-11-07T07:30:00.000Z",
    );
  });

  it("follows Europe's own change dates and southern-hemisphere summers", () => {
    // London goes to BST on the last Sunday of March (2027-03-28), a fortnight after the US.
    expect(zonedToUtc("2027-03-20", "10:00", "Europe/London")?.iso).toBe(
      "2027-03-20T10:00:00.000Z",
    );
    expect(zonedToUtc("2027-03-29", "10:00", "Europe/London")?.iso).toBe(
      "2027-03-29T09:00:00.000Z",
    );
    // Sydney is UTC+11 in January (summer), UTC+10 in July.
    expect(zonedToUtc("2027-01-10", "08:00", "Australia/Sydney")?.iso).toBe(
      "2027-01-09T21:00:00.000Z",
    );
    expect(zonedToUtc("2027-07-10", "08:00", "Australia/Sydney")?.iso).toBe(
      "2027-07-09T22:00:00.000Z",
    );
  });

  it("handles zones with no daylight saving and half-hour offsets", () => {
    expect(zonedToUtc("2027-07-01", "12:00", "America/Phoenix")?.iso).toBe(
      "2027-07-01T19:00:00.000Z",
    );
    expect(zonedToUtc("2027-07-01", "12:00", "Asia/Kolkata")?.iso).toBe("2027-07-01T06:30:00.000Z");
    expect(zonedToUtc("2027-07-01", "12:00", "UTC")?.iso).toBe("2027-07-01T12:00:00.000Z");
  });

  it("turns down dates, times and zones that aren't real", () => {
    expect(zonedToUtc("2027-02-30", "09:00", "America/New_York")).toBeNull();
    expect(zonedToUtc("2027-13-01", "09:00", "America/New_York")).toBeNull();
    expect(zonedToUtc("2027-01-01", "24:00", "America/New_York")).toBeNull();
    expect(zonedToUtc("2027-01-01", "9am", "America/New_York")).toBeNull();
    expect(zonedToUtc("tomorrow", "09:00", "America/New_York")).toBeNull();
    expect(zonedToUtc("2027-01-01", "09:00", "Mars/Olympus_Mons")).toBeNull();
    expect(isTimeZone("Mars/Olympus_Mons")).toBe(false);
    expect(isTimeZone("America/Chicago")).toBe(true);
  });
});

describe("utcToZoned", () => {
  it("gives the date and time on the workspace's clock, across midnight", () => {
    expect(utcToZoned("2027-01-16T03:15:00.000Z", "America/Los_Angeles")).toEqual({
      date: "2027-01-15",
      time: "19:15",
    });
    expect(utcToZoned("2027-07-16T03:15:00.000Z", "America/Los_Angeles")).toEqual({
      date: "2027-07-15",
      time: "20:15",
    });
    expect(utcToZoned("not a date", "UTC")).toBeNull();
  });

  it("goes there and back for every hour of a spring-forward day", () => {
    for (let hour = 0; hour < 24; hour++) {
      if (hour === 2) continue; // the skipped hour, covered above
      const time = `${String(hour).padStart(2, "0")}:15`;
      const moment = zonedToUtc("2027-03-14", time, "America/New_York")!;
      expect(utcToZoned(moment.iso, "America/New_York")).toEqual({ date: "2027-03-14", time });
    }
  });
});

describe("whenWords", () => {
  it("says the day and time on the workspace's clock", () => {
    const now = new Date("2027-01-01T12:00:00Z");
    expect(whenWords("2027-03-14T13:30:00.000Z", "America/New_York", now)).toBe(
      "Sun, Mar 14 at 9:30 AM",
    );
    expect(whenWords("2028-01-02T15:00:00.000Z", "America/New_York", now)).toBe(
      "Sun, Jan 2, 2028 at 10:00 AM",
    );
  });
});
