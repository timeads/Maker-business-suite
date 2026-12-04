import { describe, expect, it } from "vitest";
import { daySentence, joinWords, waitedFor } from "./today";

const none = {
  toAnswer: 0,
  toShip: 0,
  classesToday: 0,
  peopleToday: 0,
  unread: 0,
  postsFailed: 0,
};

describe("daySentence", () => {
  it("says a quiet day plainly", () => {
    expect(daySentence(none)).toBe("A quiet day. Nothing is waiting on you.");
  });

  it("puts the parts in order with an 'and'", () => {
    expect(daySentence({ ...none, toShip: 3, toAnswer: 1, classesToday: 2, peopleToday: 11 })).toBe(
      "You have 3 orders to pack, 1 person to answer and 11 people coming to 2 classes.",
    );
  });

  it("uses one where there is one", () => {
    expect(daySentence({ ...none, toShip: 1, unread: 1 })).toBe(
      "You have 1 order to pack and 1 new message.",
    );
  });

  it("names a class nobody is booked into yet without people", () => {
    expect(daySentence({ ...none, classesToday: 1 })).toBe("You have 1 class.");
  });

  it("names posts that didn't go out", () => {
    expect(daySentence({ ...none, postsFailed: 2 })).toBe("You have 2 posts that didn't go out.");
  });
});

describe("joinWords", () => {
  it("joins none, one, two and three", () => {
    expect(joinWords([])).toBe("");
    expect(joinWords(["a"])).toBe("a");
    expect(joinWords(["a", "b"])).toBe("a and b");
    expect(joinWords(["a", "b", "c"])).toBe("a, b and c");
  });
});

describe("waitedFor", () => {
  const now = new Date("2026-12-04T15:00:00Z");
  it("counts minutes, hours and days", () => {
    expect(waitedFor("2026-12-04T14:59:40Z", now)).toBe("just now");
    expect(waitedFor("2026-12-04T14:59:00Z", now)).toBe("1 minute");
    expect(waitedFor("2026-12-04T14:15:00Z", now)).toBe("45 minutes");
    expect(waitedFor("2026-12-04T12:00:00Z", now)).toBe("3 hours");
    expect(waitedFor("2026-12-02T14:00:00Z", now)).toBe("2 days");
  });
  it("never goes below nothing", () => {
    expect(waitedFor("2026-12-04T16:00:00Z", now)).toBe("just now");
  });
});
