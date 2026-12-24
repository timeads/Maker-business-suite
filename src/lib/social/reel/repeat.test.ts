import { describe, expect, it } from "vitest";
import { likeness, repeatProblems, type CheckedPost } from "./repeat";

const now = new Date("2027-04-20T12:00:00Z");
const words = { now, day: (iso: string) => iso.slice(5, 10) };
const post = (more: Partial<CheckedPost> = {}): CheckedPost => ({
  id: "new",
  caption: "Loud lines drawn by a chaos equation.",
  captions: {},
  channels: ["tiktok"],
  brandId: "b1",
  when: null,
  source: "wave-machine",
  recipe: { preset: "night", scene: "drop" },
  ...more,
});
const earlier = (day: string, more: Partial<CheckedPost> = {}) =>
  post({
    id: day,
    when: `2027-${day}T12:00:00Z`,
    caption: "Something with other words entirely",
    recipe: { preset: "day", scene: "calm" },
    ...more,
  });
const check = (mine: Partial<CheckedPost>, others: CheckedPost[] = [], madeForBrand = "b1") =>
  repeatProblems(
    { ...post(mine), madeForBrand, startingCaption: "Wave machine: Night" },
    others,
    words,
  );

describe("repeats", () => {
  it("has nothing against a fresh one", () => {
    expect(check({}, [earlier("04-15")])).toEqual([]);
  });

  it("names a recent post with the same sound and scene, either side of its day", () => {
    const same = { recipe: { preset: "night", scene: "drop" } };
    expect(check({}, [earlier("04-15", same)])).toEqual([
      "It has the same sound and scene as your post on 04-15.",
    ]);
    expect(check({ when: "2027-05-10T12:00:00Z" }, [earlier("05-12", same)])).toHaveLength(1);
    expect(check({}, [earlier("04-01", same)])).toEqual([]);
    expect(check({}, [earlier("04-15", { ...same, brandId: "b2" })])).toEqual([]);
    expect(check({}, [earlier("04-15", { ...same, id: "new" })])).toEqual([]);
  });

  it("names a recent post with nearly the same words, or the same opening line", () => {
    const alike = earlier("04-02", { caption: "LOUD lines, drawn by a chaos equation!" });
    expect(check({}, [alike])[0]).toContain("nearly the same as your post on 04-02");
    const opens = earlier("04-02", { caption: "Watch this.\nA whole other thing follows here" });
    expect(check({ caption: "watch this\nLoud lines from chaos" }, [opens])[0]).toContain(
      "opens with the same line",
    );
    expect(likeness("", "")).toBe(0);
  });
});

describe("the rules", () => {
  it("wants a caption of its own, a place and the right brand", () => {
    expect(check({ caption: " " })).toEqual(["It has no caption yet."]);
    expect(check({ caption: "Wave machine: night" })[0]).toContain("still only");
    expect(check({ channels: [] })).toEqual(["No place to post it is picked yet."]);
    expect(check({}, [], "b9")[0]).toContain("another brand");
  });

  it("holds each place to its own length, using that place's own words", () => {
    const long = "a ".repeat(2000);
    expect(check({ caption: long, channels: ["instagram"] })).not.toEqual([]);
    expect(
      check({ caption: long, captions: { instagram: "Short" }, channels: ["instagram"] }),
    ).toEqual([]);
  });
});
