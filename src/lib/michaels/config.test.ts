import { describe, expect, it } from "vitest";
import {
  DEFAULT_MICHAELS_SETTINGS,
  michaelsSettingsSchema,
  parseMichaelsSettings,
  michaelsSendingChanged,
  ordersLiveNow,
  sendsNow,
} from "./config";

describe("Michaels settings", () => {
  it("starts switched off, watching only, holding one unit back", () => {
    expect(DEFAULT_MICHAELS_SETTINGS).toEqual({
      version: 1,
      enabled: false,
      mode: "watch",
      live_from: null,
      orders_from: null,
      units_held_back: 1,
      jobs: {
        stock: true,
        prices: true,
        orders: true,
        bring_in: false,
        confirm: true,
        tracking: false,
      },
    });
  });

  it("offers watching or live, nothing else", () => {
    for (const mode of ["send", "shadow", "", null, true]) {
      expect(michaelsSettingsSchema.safeParse({ version: 1, enabled: true, mode }).success).toBe(
        false,
      );
    }
    expect(parseMichaelsSettings({ version: 1, enabled: true, mode: "send" })).toEqual(
      DEFAULT_MICHAELS_SETTINGS,
    );
    expect(parseMichaelsSettings({ version: 1, enabled: true, mode: "live" }).mode).toBe("live");
  });

  it("sends only when live, switched on and past the cut-over time", () => {
    const now = new Date("2027-03-01T15:00:00Z");
    const at = (over: object) => sendsNow(parseMichaelsSettings({ version: 1, ...over }), now);
    const live = { enabled: true, mode: "live" };
    expect(at({ ...live, live_from: "2027-03-01T14:59:00Z" })).toBe(true);
    expect(at({ ...live, live_from: "2027-03-01T10:00:00-05:00" })).toBe(true);
    expect(at({ ...live, live_from: "2027-03-01T15:01:00Z" })).toBe(false);
    expect(at({ ...live, live_from: null })).toBe(false);
    expect(at({ ...live, enabled: false, live_from: "2027-01-01T00:00:00Z" })).toBe(false);
    expect(at({ enabled: true, mode: "watch", live_from: "2027-01-01T00:00:00Z" })).toBe(false);
  });

  it("ignores switches it doesn't know", () => {
    const parsed = parseMichaelsSettings({
      version: 1,
      enabled: true,
      go_live: true,
      jobs: { stock: false, send_stock: true },
    });
    expect(parsed).toEqual({
      version: 1,
      enabled: true,
      mode: "watch",
      live_from: null,
      orders_from: null,
      units_held_back: 1,
      jobs: {
        stock: false,
        prices: true,
        orders: true,
        bring_in: false,
        confirm: true,
        tracking: false,
      },
    });
  });

  it("keeps the units held back within reason", () => {
    const held = (n: unknown) =>
      michaelsSettingsSchema.safeParse({ version: 1, units_held_back: n }).success;
    expect(held(0)).toBe(true);
    expect(held(1000)).toBe(true);
    expect(held(-1)).toBe(false);
    expect(held(1.5)).toBe(false);
    expect(held(1001)).toBe(false);
  });

  it("counts a change to what is sent as a person's alone", () => {
    const watch = parseMichaelsSettings({ version: 1, enabled: true });
    const live = { ...watch, mode: "live" as const, live_from: "2027-03-01T15:00:00Z" };
    expect(michaelsSendingChanged(live, watch)).toBe(true);
    expect(michaelsSendingChanged(watch, live)).toBe(true);
    expect(michaelsSendingChanged({ ...live, live_from: "2027-03-02T15:00:00Z" }, live)).toBe(true);
    expect(michaelsSendingChanged({ ...live, units_held_back: 2 }, live)).toBe(true);
    expect(michaelsSendingChanged({ ...watch, units_held_back: 2 }, watch)).toBe(false);
    expect(michaelsSendingChanged({ ...live, jobs: { ...live.jobs, orders: false } }, live)).toBe(
      false,
    );
  });

  it("counts any change to order work as a person's alone, watching or live", () => {
    const watch = parseMichaelsSettings({ version: 1, enabled: true });
    const from = { ...watch, orders_from: "2027-03-01T15:00:00Z" };
    expect(michaelsSendingChanged(from, watch)).toBe(true);
    for (const job of ["bring_in", "confirm", "tracking"] as const) {
      expect(
        michaelsSendingChanged(
          { ...watch, jobs: { ...watch.jobs, [job]: !watch.jobs[job] } },
          watch,
        ),
      ).toBe(true);
    }
  });

  it("does order work only once switched on and past the orders start time", () => {
    const now = new Date("2027-03-01T15:00:00Z");
    const on = {
      ...parseMichaelsSettings({ version: 1, enabled: true }),
      orders_from: "2027-03-01T14:00:00Z",
      jobs: { ...DEFAULT_MICHAELS_SETTINGS.jobs, bring_in: true },
    };
    expect(ordersLiveNow(on, now)).toBe(true);
    expect(ordersLiveNow({ ...on, orders_from: "2027-03-01T15:01:00Z" }, now)).toBe(false);
    expect(ordersLiveNow({ ...on, orders_from: null }, now)).toBe(false);
    expect(ordersLiveNow({ ...on, enabled: false }, now)).toBe(false);
    expect(ordersLiveNow({ ...on, jobs: { ...on.jobs, orders: false } }, now)).toBe(false);
    expect(
      ordersLiveNow(
        { ...on, jobs: { ...on.jobs, bring_in: false, confirm: false, tracking: false } },
        now,
      ),
    ).toBe(false);
  });
});
