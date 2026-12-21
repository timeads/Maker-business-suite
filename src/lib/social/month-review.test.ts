import { describe, expect, it } from "vitest";
import {
  dayKeyOf,
  monthKeyOf,
  monthLabel,
  monthWeeks,
  nextToReview,
  previousInOrder,
  reviewOrder,
  reviewState,
  shiftMonth,
  startingMonth,
} from "./month-review";

const NY = "America/New_York";

describe("where a post stands", () => {
  it("reads drafts, sent back, scheduled, out and failed", () => {
    expect(reviewState({ status: "draft", review: null })).toBe("to_review");
    expect(reviewState({ status: "draft", review: "waiting" })).toBe("to_review");
    expect(reviewState({ status: "draft", review: "sent_back" })).toBe("sent_back");
    expect(reviewState({ status: "scheduled", review: null })).toBe("scheduled");
    expect(reviewState({ status: "publishing", review: null })).toBe("scheduled");
    expect(reviewState({ status: "published", review: null })).toBe("out");
    expect(reviewState({ status: "partial", review: null })).toBe("out");
    expect(reviewState({ status: "failed", review: null })).toBe("failed");
  });
});

describe("months and days on the workspace's clocks", () => {
  it("puts a late-evening post on its own day, not the next one in UTC", () => {
    // 11pm in New York on Jan 31 is Feb 1 in UTC.
    expect(monthKeyOf("2027-02-01T04:00:00Z", NY)).toBe("2027-01");
    expect(dayKeyOf("2027-02-01T04:00:00Z", NY)).toBe("2027-01-31");
  });

  it("moves between months across the year", () => {
    expect(shiftMonth("2026-12", 1)).toBe("2027-01");
    expect(shiftMonth("2027-01", -1)).toBe("2026-12");
    expect(shiftMonth("2027-03", 12)).toBe("2028-03");
    expect(monthLabel("2027-01")).toBe("January 2027");
  });

  it("lays a month out in weeks from Sunday", () => {
    const weeks = monthWeeks("2027-01"); // Jan 1 2027 is a Friday
    expect(weeks[0]).toEqual([null, null, null, null, null, "2027-01-01", "2027-01-02"]);
    expect(weeks.flat().filter(Boolean)).toHaveLength(31);
    expect(weeks.every((week) => week.length === 7)).toBe(true);
    expect(monthWeeks("2026-02").flat().filter(Boolean)).toHaveLength(28);
  });

  it("opens on the first month from now with drafts waiting", () => {
    expect(startingMonth("2026-12", ["2027-01", "2026-11"])).toBe("2027-01");
    expect(startingMonth("2026-12", ["2026-12", "2027-01"])).toBe("2026-12");
    expect(startingMonth("2026-12", [])).toBe("2026-12");
  });
});

describe("going through the drafts", () => {
  const row = (id: string, at: string | null, status = "draft", review: string | null = null) => ({
    id,
    status,
    review,
    planned_for: status === "draft" ? at : null,
    scheduled_for: status === "draft" ? null : at,
  });

  it("orders the drafts by when they'd go, timeless ones last, others left out", () => {
    const order = reviewOrder([
      row("c", "2027-01-09T15:00:00Z"),
      row("x", "2027-01-02T15:00:00Z", "scheduled"),
      row("n", null),
      row("a", "2027-01-05T15:00:00Z"),
      row("s", "2027-01-06T15:00:00Z", "draft", "sent_back"),
      row("b", "2027-01-05T15:00:00Z", "draft", "waiting"),
    ]).map((r) => r.id);
    expect(order).toEqual(["a", "b", "c", "n"]);
  });

  it("finds the next one not yet dealt with, going round", () => {
    const order = ["a", "b", "c", "d"];
    expect(nextToReview(order, null, new Set())).toBe("a");
    expect(nextToReview(order, "a", new Set(["a"]))).toBe("b");
    expect(nextToReview(order, "b", new Set(["a", "b", "c"]))).toBe("d");
    expect(nextToReview(order, "d", new Set(["b", "d"]))).toBe("a");
    expect(nextToReview(order, "c", new Set(order))).toBeNull();
    expect(nextToReview([], null, new Set())).toBeNull();
  });

  it("steps back one", () => {
    expect(previousInOrder(["a", "b"], "b")).toBe("a");
    expect(previousInOrder(["a", "b"], "a")).toBeNull();
    expect(previousInOrder(["a", "b"], null)).toBeNull();
  });
});
