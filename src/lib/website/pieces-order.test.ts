import { describe, expect, it } from "vitest";
import { moveItem, setHero } from "./pieces-order";

describe("moveItem", () => {
  it("moves an item down and up", () => {
    expect(moveItem(["a", "b", "c", "d"], 0, 2)).toEqual(["b", "c", "a", "d"]);
    expect(moveItem(["a", "b", "c", "d"], 3, 1)).toEqual(["a", "d", "b", "c"]);
  });
  it("clamps past either end and leaves the list alone for a bad index", () => {
    expect(moveItem(["a", "b", "c"], 0, 9)).toEqual(["b", "c", "a"]);
    expect(moveItem(["a", "b", "c"], 2, -4)).toEqual(["c", "a", "b"]);
    expect(moveItem(["a", "b"], 5, 0)).toEqual(["a", "b"]);
  });
  it("never changes the list it was given", () => {
    const list = ["a", "b"];
    moveItem(list, 0, 1);
    expect(list).toEqual(["a", "b"]);
  });
});

describe("setHero", () => {
  const list = [
    { id: "1", hero: true },
    { id: "2", hero: false },
    { id: "3", hero: false },
  ];
  it("ticking one unticks the others", () => {
    expect(setHero(list, "3", true).map((p) => p.hero)).toEqual([false, false, true]);
  });
  it("unticking touches only that piece", () => {
    expect(setHero(list, "1", false).map((p) => p.hero)).toEqual([false, false, false]);
    expect(setHero(list, "2", false)).toEqual(list);
  });
});
