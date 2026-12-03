import { describe, expect, it } from "vitest";
import { changeWords, hoursWords, per, reportRange, weekLabels } from "./report";

const NY = "America/New_York";

describe("which stretch a range means", () => {
  const now = new Date("2026-12-03T15:00:00Z");

  it("counts today in the last 7, 30 and 90 days, from local midnight", () => {
    expect(reportRange("7", now, NY)).toEqual({
      from: new Date("2026-11-27T05:00:00Z"),
      to: new Date("2026-12-04T05:00:00Z"),
    });
    // Back across the clock change at the start of November.
    expect(reportRange("90", now, NY).from).toEqual(new Date("2026-09-05T04:00:00Z"));
  });

  it("starts month and year to date on the first, in the workspace's timezone", () => {
    expect(reportRange("mtd", now, NY).from).toEqual(new Date("2026-12-01T05:00:00Z"));
    expect(reportRange("ytd", now, NY).from).toEqual(new Date("2026-01-01T05:00:00Z"));
    // Late evening on the last of the month in New York is still that month there.
    const late = new Date("2026-12-01T03:00:00Z");
    expect(reportRange("mtd", late, NY).from).toEqual(new Date("2026-11-01T04:00:00Z"));
  });
});

describe("words beside a figure", () => {
  it("says how a figure moved on the stretch before", () => {
    expect(changeWords(112, 100, "the 30 days before")).toBe("up 12% on the 30 days before");
    expect(changeWords(97, 100, "the 30 days before")).toBe("down 3% on the 30 days before");
    expect(changeWords(5, 5, "the 30 days before")).toBe("the same as the 30 days before");
    expect(changeWords(5, 0, "the 30 days before")).toBe("none the 30 days before");
    expect(changeWords(null, 3, "the 30 days before")).toBeNull();
  });

  it("says a margin's change as an amount, since it can cross zero", () => {
    const money = (value: number) => `$${value.toFixed(2)}`;
    expect(changeWords(-4, 6, "the 7 days before", { signed: true, format: money })).toBe(
      "down $10.00 on the 7 days before",
    );
  });

  it("reads hours and averages plainly", () => {
    expect(hoursWords(0.5)).toBe("under an hour");
    expect(hoursWords(1)).toBe("1 hour");
    expect(hoursWords(30.4)).toBe("30 hours");
    expect(hoursWords(60)).toBe("2.5 days");
    expect(hoursWords(null)).toBe("–");
    expect(per(10, 4)).toBe(2.5);
    expect(per(10, 0)).toBeNull();
    expect(per("12.50", "5")).toBe(2.5);
  });

  it("names a week by its Monday", () => {
    expect(weekLabels("2026-11-30")).toEqual({
      label: "Nov 30",
      longLabel: "Week of Nov 30, 2026",
    });
  });
});
