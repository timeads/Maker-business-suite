import { afterEach, describe, expect, it, vi } from "vitest";
import { createPreviewBus, previewBus } from "./preview-bus";

describe("preview bus", () => {
  afterEach(() => vi.restoreAllMocks());

  it("delivers each event to its own listeners with its payload", () => {
    const bus = createPreviewBus();
    const saved = vi.fn();
    const show = vi.fn();
    const select = vi.fn();
    bus.on("saved", saved);
    bus.on("show", show);
    bus.on("select", select);

    bus.emit("saved");
    bus.emit("show", "section-1");
    bus.emit("select", { section: "s", page: "about" });

    expect(saved).toHaveBeenCalledTimes(1);
    expect(show).toHaveBeenCalledWith("section-1");
    expect(select).toHaveBeenCalledWith({ section: "s", page: "about" });
    expect(saved).toHaveBeenCalledTimes(1);
    expect(show).toHaveBeenCalledTimes(1);
  });

  it("stops calling a listener once unsubscribed, and only that one", () => {
    const bus = createPreviewBus();
    const a = vi.fn();
    const b = vi.fn();
    const offA = bus.on("saved", a);
    bus.on("saved", b);
    offA();
    offA(); // twice is harmless
    bus.emit("saved");
    expect(a).not.toHaveBeenCalled();
    expect(b).toHaveBeenCalledTimes(1);
  });

  it("keeps calling the others when one listener throws", () => {
    const bus = createPreviewBus();
    vi.spyOn(console, "error").mockImplementation(() => {});
    const after = vi.fn();
    bus.on("show", () => {
      throw new Error("boom");
    });
    bus.on("show", after);
    expect(() => bus.emit("show", "x")).not.toThrow();
    expect(after).toHaveBeenCalledWith("x");
  });

  it("lets a listener unsubscribe while the event is being delivered", () => {
    const bus = createPreviewBus();
    const second = vi.fn();
    const off = bus.on("saved", () => off());
    bus.on("saved", second);
    bus.emit("saved");
    bus.emit("saved");
    expect(second).toHaveBeenCalledTimes(2);
  });

  it("is one shared bus for the app", () => {
    const heard = vi.fn();
    const off = previewBus.on("show", heard);
    previewBus.emit("show", "abc");
    off();
    previewBus.emit("show", "def");
    expect(heard).toHaveBeenCalledTimes(1);
    expect(heard).toHaveBeenCalledWith("abc");
  });
});
