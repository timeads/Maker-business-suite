import { describe, expect, it } from "vitest";
import {
  gapOf,
  groupByTime,
  nearbyProject,
  projectSpans,
  spanWords,
  spreadPick,
} from "./photo-groups";

const at = (day: number, hour = 12) => new Date(Date.UTC(2026, 10, day, hour)).toISOString(); // November 2026

describe("grouping loose photos by when they were taken", () => {
  it("keeps photos within the gap together and splits at a longer one", () => {
    const groups = groupByTime(
      [
        { id: "c", at: at(18, 9) },
        { id: "a", at: at(17, 10) },
        { id: "b", at: at(17, 18) },
        { id: "d", at: at(24) },
        { id: "e", at: at(24, 13) },
      ],
      30,
    );
    expect(groups).toEqual([
      { ids: ["d", "e"], from: at(24), to: at(24, 13) },
      { ids: ["a", "b", "c"], from: at(17, 10), to: at(18, 9) },
    ]);
  });

  it("chains days a little apart into one group, but not past the gap", () => {
    const days = [17, 18, 19, 20, 21, 22].map((d) => ({ id: `n${d}`, at: at(d) }));
    expect(groupByTime(days, 30)).toHaveLength(1);
    expect(groupByTime(days, 6)).toHaveLength(6);
  });

  it("leaves out photos with no usable time and handles none", () => {
    expect(groupByTime([{ id: "x", at: "not a time" }], 30)).toEqual([]);
    expect(groupByTime([], 30)).toEqual([]);
  });

  it("reads the gap from the address, falling back to about a day", () => {
    expect(gapOf("week")).toBe("week");
    expect(gapOf("nonsense")).toBe("day");
    expect(gapOf(undefined)).toBe("day");
  });
});

describe("offering a group to an existing project", () => {
  const spans = projectSpans(
    [
      { id: "p1", name: "Blue rug" },
      { id: "p2", name: "Workshop" },
      { id: "p3", name: "Empty" },
    ],
    [
      { project_id: "p1", at: at(10) },
      { project_id: "p1", at: at(12) },
      { project_id: "p2", at: at(20) },
    ],
  );

  it("works out each project's span and skips one with no photos", () => {
    expect(spans.map((s) => [s.id, s.from, s.to])).toEqual([
      ["p1", at(10), at(12)],
      ["p2", at(20), at(20)],
    ]);
  });

  it("offers the one project the group sits beside", () => {
    expect(nearbyProject({ ids: ["x"], from: at(13), to: at(13) }, spans, 30)?.id).toBe("p1");
    expect(nearbyProject({ ids: ["x"], from: at(11), to: at(11) }, spans, 30)?.id).toBe("p1");
    expect(nearbyProject({ ids: ["x"], from: at(16), to: at(16) }, spans, 30)).toBeNull();
  });

  it("never guesses between two", () => {
    expect(nearbyProject({ ids: ["x"], from: at(12), to: at(20) }, spans, 30)).toBeNull();
  });
});

describe("words and picks", () => {
  const NY = "America/New_York";
  it("says the span plainly", () => {
    expect(spanWords(at(17), at(22), NY)).toBe("Nov 17 – 22, 2026");
    expect(spanWords(at(2), at(2, 20), NY)).toBe("Nov 2, 2026");
    expect(spanWords(at(29), new Date(Date.UTC(2026, 11, 2, 12)).toISOString(), NY)).toBe(
      "Nov 29 – Dec 2, 2026",
    );
  });

  it("spreads a pick across the list", () => {
    expect(spreadPick([1, 2, 3, 4, 5, 6, 7], 3)).toEqual([1, 4, 7]);
    expect(spreadPick([1, 2], 3)).toEqual([1, 2]);
  });
});
