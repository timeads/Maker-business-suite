import { describe, expect, it } from "vitest";
import { findsFor, parcelNote } from "./tracking-run";
import type { TrackingPlan } from "./tracking-email";

const parcel = {
  key: "m1:1Z035B4X0334677818",
  messageId: "m1",
  threadId: "t1",
  sentAt: "2026-11-10T02:02:35Z",
  subject: "Re: Small yarn order",
  tracking: "1Z035B4X0334677818",
  carrier: "UPS",
  mode: "sea" as const,
  eta: "2026-12-07",
  refsInBlock: [],
  summary: "Polyester Yarn · #50 Blueberry 24 cones",
  items: [],
};

describe("parcelNote", () => {
  it("says whose email, when, the arrival day and how it travels", () => {
    expect(parcelNote("Mill", parcel)).toBe(
      "From Mill's email of Nov 10, arriving around Dec 7 (by sea). Polyester Yarn · #50 Blueberry 24 cones",
    );
  });
  it("leaves out what the email didn't say, and stays under 300 characters", () => {
    expect(parcelNote("Mill", { ...parcel, eta: null, mode: null, summary: "" })).toBe(
      "From Mill's email of Nov 10.",
    );
    expect(parcelNote("Mill", { ...parcel, summary: "x".repeat(500) }).length).toBe(300);
  });
});

describe("findsFor", () => {
  it("files one find per parcel: added with its orders, else waiting with suggestions", () => {
    const plan: TrackingPlan = {
      add: [
        {
          ...parcel,
          poId: "po1",
          poReference: "XY-1",
          matchedBy: "thread",
          lines: [{ lineId: "l1", quantity: 24 }],
        },
        { ...parcel, poId: "po2", poReference: "XY-2", matchedBy: "block", lines: [] },
      ],
      review: [
        {
          ...parcel,
          key: "m2:1ZB",
          messageId: "m2",
          tracking: "1ZB",
          suggestions: [{ id: "po3", reference: "XY-3", status: "ordered", lines: [] }],
          reason: "none of its items are on an open order",
        },
      ],
      skipped: [{ key: "m3:1ZC", tracking: "1ZC", reason: "handled before" }],
    };
    const finds = findsFor(plan, "Mill");
    expect(finds).toHaveLength(2);
    expect(finds[0]).toMatchObject({
      message_id: "m1",
      state: "added",
      adds: [
        { po_id: "po1", lines: [{ line_id: "l1", quantity: 24 }] },
        { po_id: "po2", lines: [] },
      ],
    });
    expect(finds[1]).toMatchObject({ message_id: "m2", state: "waiting", suggestions: ["po3"] });
  });
});
