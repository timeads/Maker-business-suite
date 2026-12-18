import { describe, expect, it } from "vitest";
import { fitWithin } from "./resize";

describe("fitWithin", () => {
  it("leaves a small photo as it is", () => {
    expect(fitWithin(1200, 800)).toEqual({ width: 1200, height: 800 });
    expect(fitWithin(2400, 2400)).toEqual({ width: 2400, height: 2400 });
  });

  it("brings the long edge down to 2400, keeping the shape", () => {
    expect(fitWithin(4032, 3024)).toEqual({ width: 2400, height: 1800 });
    expect(fitWithin(3024, 4032)).toEqual({ width: 1800, height: 2400 });
    expect(fitWithin(4800, 4800)).toEqual({ width: 2400, height: 2400 });
  });

  it("rounds to whole pixels and never goes below one", () => {
    expect(fitWithin(5000, 3333)).toEqual({ width: 2400, height: 1600 });
    expect(fitWithin(100000, 10)).toEqual({ width: 2400, height: 1 });
  });

  it("takes another limit", () => {
    expect(fitWithin(1000, 500, 100)).toEqual({ width: 100, height: 50 });
  });

  it("refuses sizes that make no sense", () => {
    expect(fitWithin(0, 100)).toBeNull();
    expect(fitWithin(100, -1)).toBeNull();
    expect(fitWithin(Number.NaN, 100)).toBeNull();
    expect(fitWithin(Number.POSITIVE_INFINITY, 100)).toBeNull();
  });
});
