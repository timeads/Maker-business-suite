import { describe, expect, it } from "vitest";
import { videoBrand, videoBrands } from "./sources";

const brand = (n: number, more = {}) => ({
  id: `0000000${n}-0000-4000-8000-000000000000`,
  is_default: n === 1,
  archived_at: null as string | null,
  ...more,
});
const brands = [brand(1), brand(2), brand(3, { archived_at: "2026-01-01" })];
const only = (...n: number[]) => ({
  version: 1,
  sources: [],
  brands: n.map((i) => brand(i).id),
});

describe("the brands the apps are for", () => {
  it("is every live brand while none is named, the main one first", () => {
    for (const body of [undefined, { version: 1, sources: [] }, only()]) {
      expect(videoBrands(body, brands)).toEqual(brands.slice(0, 2));
      expect(videoBrand(body, brands)?.id).toBe(brands[0].id);
    }
  });

  it("is only those named, never one put away", () => {
    expect(videoBrands(only(2, 3), brands)).toEqual([brands[1]]);
    expect(videoBrand(only(2), brands)?.id).toBe(brands[1].id);
    expect(videoBrand(only(3), brands)).toBeNull();
  });
});
