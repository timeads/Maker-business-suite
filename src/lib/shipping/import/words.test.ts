import { describe, expect, it } from "vitest";
import { shippingCountLines } from "./words";

describe("what an import comes to, in words", () => {
  it("says what a look would do and what was done", () => {
    const counts = { new: 3, changed: 1, same: 0, matched: 2, voided: 1 };
    expect(shippingCountLines("redo", counts, false)).toEqual([
      "3 orders to bring in",
      "1 order already here to update",
      "2 orders matched to an order from your shop",
      "1 voided label, kept as undone",
    ]);
    expect(shippingCountLines("helpdesk", { ...counts, matched: 4 }, true)).toEqual([
      "3 labels brought in",
      "1 label already here updated",
      "every one matched to an order from your shop",
      "1 voided label, kept as undone",
    ]);
  });

  it("says nothing about matching when nothing was read", () => {
    expect(
      shippingCountLines("redo", { new: 0, changed: 0, same: 0, matched: 0, voided: 0 }, false),
    ).toEqual([]);
  });
});
