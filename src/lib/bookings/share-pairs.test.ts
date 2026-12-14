import { describe, expect, it } from "vitest";
import { sameTimePairs, type ShareDate } from "./share-pairs";

const now = new Date("2027-01-01T12:00:00Z");
const date = (id: string, starts: string, group: string | null = null): ShareDate => ({
  id,
  starts_at: starts,
  ends_at: new Date(new Date(starts).getTime() + 3 * 3600_000).toISOString(),
  seat_group_id: group,
});

describe("sameTimePairs", () => {
  it("pairs dates of the two workshops that start together", () => {
    const mini = [date("m1", "2027-02-06T15:00:00Z"), date("m2", "2027-02-13T15:00:00Z")];
    const day = [date("d1", "2027-02-06T15:00:00Z"), date("d2", "2027-02-13T15:00:00Z")];
    expect(sameTimePairs(mini, day, now)).toEqual([
      ["m1", "d1"],
      ["m2", "d2"],
    ]);
  });

  it("matches the same moment however the time is written", () => {
    expect(
      sameTimePairs(
        [date("m1", "2027-02-06T15:00:00Z")],
        [date("d1", "2027-02-06T15:00:00.000+00:00")],
        now,
      ),
    ).toEqual([["m1", "d1"]]);
  });

  it("leaves out dates already sharing, dates over, and dates with no partner", () => {
    const mini = [
      date("shared", "2027-01-09T15:00:00Z", "g1"),
      date("past", "2026-12-19T15:00:00Z"),
      date("alone", "2027-04-09T15:00:00Z"),
      date("ok", "2027-02-20T15:00:00Z"),
    ];
    const day = [
      date("d-shared", "2027-01-09T15:00:00Z", "g1"),
      date("d-past", "2026-12-19T15:00:00Z"),
      date("d-ok", "2027-02-20T15:00:00Z"),
      date("d-other", "2027-02-20T20:00:00Z"),
    ];
    expect(sameTimePairs(mini, day, now)).toEqual([["ok", "d-ok"]]);
  });

  it("uses each date once", () => {
    const mini = [date("m1", "2027-02-06T15:00:00Z"), date("m2", "2027-02-06T15:00:00Z")];
    const day = [date("d1", "2027-02-06T15:00:00Z")];
    expect(sameTimePairs(mini, day, now)).toEqual([["m1", "d1"]]);
  });
});
