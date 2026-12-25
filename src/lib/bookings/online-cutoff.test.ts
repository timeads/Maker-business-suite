import { describe, expect, it } from "vitest";
import { NOTICES } from "@/app/book/shell";
import {
  DEFAULT_ONLINE_CUTOFF,
  ONLINE_CLOSED_WORDS,
  cutoffBoxes,
  cutoffFromBoxes,
  cutoffWords,
  onlineCutoffSchema,
  parseOnlineCutoff,
} from "./online-cutoff";

describe("the online cut-off setting", () => {
  it("defaults to no cut-off, as before", () => {
    expect(DEFAULT_ONLINE_CUTOFF).toEqual({ version: 1, minutes: 0 });
    expect(parseOnlineCutoff(undefined)).toEqual(DEFAULT_ONLINE_CUTOFF);
    expect(parseOnlineCutoff({ version: 1 })).toEqual(DEFAULT_ONLINE_CUTOFF);
  });

  it("takes whole minutes from 0 to a week", () => {
    expect(onlineCutoffSchema.safeParse({ version: 1, minutes: 0 }).success).toBe(true);
    expect(onlineCutoffSchema.safeParse({ version: 1, minutes: 10080 }).success).toBe(true);
    expect(onlineCutoffSchema.safeParse({ version: 1, minutes: 10081 }).success).toBe(false);
    expect(onlineCutoffSchema.safeParse({ version: 1, minutes: -1 }).success).toBe(false);
    expect(onlineCutoffSchema.safeParse({ version: 1, minutes: 1.5 }).success).toBe(false);
    expect(onlineCutoffSchema.safeParse({ version: 2, minutes: 60 }).success).toBe(false);
    // Something unreadable falls back to no cut-off rather than failing the page.
    expect(parseOnlineCutoff({ version: 1, minutes: "lots" })).toEqual(DEFAULT_ONLINE_CUTOFF);
  });

  it("reads the hours and minutes boxes", () => {
    expect(cutoffFromBoxes("2", "30")).toBe(150);
    expect(cutoffFromBoxes("", "")).toBe(0);
    expect(cutoffFromBoxes(" 1 ", "")).toBe(60);
    expect(cutoffFromBoxes("168", "0")).toBe(10080);
    expect(cutoffFromBoxes("168", "1")).toBeNull();
    expect(cutoffFromBoxes("-1", "0")).toBeNull();
    expect(cutoffFromBoxes("1.5", "0")).toBeNull();
    expect(cutoffFromBoxes("two", "0")).toBeNull();
    expect(cutoffBoxes(150)).toEqual({ hours: 2, minutes: 30 });
  });

  it("says the time in plain words", () => {
    expect(cutoffWords(60)).toBe("1 hour");
    expect(cutoffWords(150)).toBe("2 hours 30 minutes");
    expect(cutoffWords(45)).toBe("45 minutes");
    expect(cutoffWords(61)).toBe("1 hour 1 minute");
  });

  it("gives the booking pages the plain message for a closed class", () => {
    expect(NOTICES.closed).toBe(ONLINE_CLOSED_WORDS);
    expect(ONLINE_CLOSED_WORDS).toMatch(/^Online booking for this class has closed\./);
  });
});
