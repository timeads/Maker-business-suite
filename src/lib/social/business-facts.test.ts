import { describe, expect, it } from "vitest";
import {
  EMPTY_FACTS,
  factsForPost,
  loadBusinessFacts,
  placesOf,
  topSellers,
  type BusinessFacts,
  type TenantSelect,
} from "./business-facts";
import { buildMonthPrompt } from "./month-writer";

const now = new Date("2027-01-05T15:00:00Z");
const TZ = "America/New_York";

const facts: BusinessFacts = {
  classes: [
    { name: "Intro to Tufting", startsAt: "2027-01-16T19:00:00Z", location: "", places: "few" },
    { name: "Intro to Tufting", startsAt: "2027-01-23T19:00:00Z", location: "", places: "open" },
    { name: "Rug Night", startsAt: "2027-01-12T23:00:00Z", location: "Studio", places: "full" },
    { name: "Wall Hangings", startsAt: "2027-03-20T15:00:00Z", location: "", places: "open" },
  ],
  sellers: ["Tufting gun", "Monk's cloth", "Acrylic yarn"],
  backInStock: ["Primary tufting cloth"],
};

describe("placesOf", () => {
  it("says full, a few or open, never a count", () => {
    expect(placesOf(8, 8, false)).toBe("full");
    expect(placesOf(9, 8, false)).toBe("full");
    expect(placesOf(5, 8, false)).toBe("few");
    expect(placesOf(2, 8, false)).toBe("open");
  });
  it("never claims a few left in a shared room", () => {
    expect(placesOf(7, 8, true)).toBe("open");
  });
});

describe("factsForPost", () => {
  it("lists coming classes, leaving full and far-off ones out, in the workspace's time", () => {
    const block = factsForPost(facts, "2027-01-08T15:00:00Z", now, 0, TZ);
    expect(block).toContain("<business_now>");
    expect(block).toContain("Intro to Tufting, Sat, Jan 16, 2:00 PM ET (a few places left)");
    expect(block).not.toContain("Rug Night");
    expect(block).not.toContain("Wall Hangings");
    expect(block).toContain("Primary tufting cloth");
    expect(block).toContain("Tufting gun");
  });

  it("suggests a different thing on each turn", () => {
    const a = factsForPost(facts, "2027-01-08T15:00:00Z", now, 0, TZ);
    const b = factsForPost(facts, "2027-01-08T15:00:00Z", now, 1, TZ);
    const pick = (s: string) => s.split("the one to mention is ")[1];
    expect(pick(a)).toContain("Intro to Tufting");
    expect(pick(b)).toContain("back in stock");
  });

  it("drops back in stock for a post weeks away, and a class starting the same day", () => {
    const block = factsForPost(facts, "2027-01-30T15:00:00Z", now, 0, TZ);
    expect(block).not.toContain("Primary tufting cloth");
    expect(block).not.toContain("Intro to Tufting");
  });

  it("is empty with nothing to say", () => {
    expect(factsForPost(EMPTY_FACTS, now, now, 0, TZ)).toBe("");
    expect(factsForPost(facts, "not a date", now, 0, TZ)).toBe("");
  });

  it("goes into the prompt as material", () => {
    const prompt = buildMonthPrompt({
      business: "Studio",
      brand: "",
      houseStyle: "",
      learned: "",
      lessons: [],
      recent: [],
      topic: null,
      project: null,
      photos: [],
      businessNow: factsForPost(facts, "2027-01-08T15:00:00Z", now, 0, TZ),
    });
    expect(prompt).toContain("<business_now>");
  });
});

describe("topSellers", () => {
  it("adds up units by name, leaves class tickets out", () => {
    expect(
      topSellers([
        { title: "Yarn", quantity: 2, session_ref: null },
        { title: "Gun", quantity: 1, session_ref: null },
        { title: "Yarn", quantity: 3, session_ref: null },
        { title: "Intro class", quantity: 9, session_ref: "abc" },
        { title: "", quantity: 4, session_ref: null },
      ]),
    ).toEqual(["Yarn", "Gun"]);
  });
});

describe("loadBusinessFacts", () => {
  it("reads nothing for a tool the workspace hasn't got, and survives a failed read", async () => {
    const asked: string[] = [];
    const failing = {
      then: (resolve: (v: { data: unknown; error: unknown }) => void) =>
        resolve({ data: null, error: { message: "no" } }),
    } as unknown as Record<string, unknown>;
    for (const m of ["eq", "is", "gte", "lt", "lte", "not", "in", "gt", "limit"]) {
      failing[m] = () => failing;
    }
    const select = ((table: string) => {
      asked.push(table);
      return failing;
    }) as unknown as TenantSelect;
    const got = await loadBusinessFacts(
      select,
      { bookings: true, stock: false, sales: false },
      now,
    );
    expect(got).toEqual(EMPTY_FACTS);
    expect(asked).toEqual(["sessions"]);
  });
});
