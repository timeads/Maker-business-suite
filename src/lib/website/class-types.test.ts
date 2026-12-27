import { describe, expect, it } from "vitest";
import {
  anchorFromHeading,
  chosenIds,
  chosenTypesNote,
  classTypeSlugMap,
  classTypesOut,
  shownNowhereNote,
  tidyChosen,
  typesShownNowhere,
  type ClassType,
} from "./class-types";

const TUFT = "c1a55000-0000-4000-8000-000000000001";
const PRINT = "c1a55000-0000-4000-8000-000000000002";
const WEAVE = "c1a55000-0000-4000-8000-000000000003";
const GONE = "c1a55000-0000-4000-8000-0000000000ff";

const type = (id: string, name: string, extra: Partial<ClassType> = {}): ClassType => ({
  id,
  name,
  slug: name.toLowerCase(),
  offered: true,
  hasComingDates: true,
  ...extra,
});
const TYPES = [type(TUFT, "Tufting"), type(PRINT, "Printmaking"), type(WEAVE, "Weaving")];

describe("the answer's class_types", () => {
  it("reads the row's id → slug map, leaving out anything else", () => {
    const map = classTypeSlugMap({ [TUFT.toUpperCase()]: "tufting", x: "y", [PRINT]: 3 });
    expect([...map]).toEqual([[TUFT, "tufting"]]);
    expect(classTypeSlugMap(null).size).toBe(0);
    expect(classTypeSlugMap(["a"]).size).toBe(0);
  });

  it("sends slugs now, once each, deleted ones left out; null for every class", () => {
    const slugs = new Map([
      [TUFT, "punch-needle"],
      [PRINT, "printmaking"],
    ]);
    expect(classTypesOut([PRINT, GONE, TUFT.toUpperCase(), PRINT, "x"], slugs)).toEqual([
      "printmaking",
      "punch-needle",
    ]);
    expect(classTypesOut([GONE], slugs)).toEqual([]);
    expect(classTypesOut([], slugs)).toEqual([]);
    expect(classTypesOut(null, slugs)).toBeNull();
    expect(classTypesOut(undefined, slugs)).toBeNull();
    expect(classTypesOut("tufting", slugs)).toBeNull();
  });

  it("never sends more than 20", () => {
    const ids = Array.from(
      { length: 25 },
      (_, i) => `c1a55000-0000-4000-8000-0000000001${String(i).padStart(2, "0")}`,
    );
    const slugs = new Map(ids.map((id, i) => [id, `t${i}`]));
    expect(classTypesOut(ids, slugs)).toHaveLength(20);
  });
});

describe("the editor's choice", () => {
  it("reads the chosen ids, and keeps only types still in Bookings", () => {
    expect(chosenIds({})).toBeNull();
    expect(chosenIds({ class_type_ids: null })).toBeNull();
    expect(chosenIds({ class_type_ids: [TUFT.toUpperCase(), "x"] })).toEqual([TUFT]);
    const putAway = [...TYPES, type(GONE, "Old", { offered: false })];
    expect(tidyChosen([TUFT, GONE, PRINT], TYPES)).toEqual([TUFT, PRINT]);
    // Put away (or sold through the shop) but still there: kept.
    expect(tidyChosen([TUFT, GONE], putAway)).toEqual([TUFT, GONE]);
  });

  it("warns when every chosen type was deleted, or none is ticked", () => {
    expect(chosenTypesNote({ class_type_ids: null }, TYPES)).toBeNull();
    expect(chosenTypesNote({ class_type_ids: [TUFT, GONE] }, TYPES)).toBeNull();
    expect(chosenTypesNote({ class_type_ids: [GONE] }, TYPES)).toMatch(
      /aren't in Bookings any more.*“When nothing is on”/,
    );
    expect(chosenTypesNote({ class_type_ids: [] }, TYPES)).toMatch(/No kinds of class are ticked/);
  });
});

describe("a kind of class shown nowhere", () => {
  const page = (...sections: { type: string; hidden?: boolean; ids?: unknown }[]) => ({
    sections: sections.map((s) => ({
      type: s.type,
      hidden: s.hidden,
      fields: s.ids === undefined ? {} : { class_type_ids: s.ids },
    })),
  });

  it("is nothing while a shown section shows every class, or there's no classes section", () => {
    expect(typesShownNowhere([page({ type: "classes" })], TYPES)).toEqual([]);
    expect(typesShownNowhere([page({ type: "text" })], TYPES)).toEqual([]);
    expect(
      typesShownNowhere([page({ type: "classes", ids: [TUFT] }), page({ type: "classes" })], TYPES),
    ).toEqual([]);
  });

  it("names the types with coming dates that no shown section on any page has", () => {
    const pages = [
      page({ type: "classes", ids: [TUFT] }),
      page(
        { type: "classes", ids: [PRINT], hidden: true },
        // A hidden section showing every class shows nothing.
        { type: "classes", hidden: true },
      ),
    ];
    expect(typesShownNowhere(pages, TYPES).map((t) => t.name)).toEqual(["Printmaking", "Weaving"]);
    const quiet = [
      type(TUFT, "Tufting"),
      type(PRINT, "Printmaking", { hasComingDates: false }),
      type(WEAVE, "Weaving", { offered: false }),
    ];
    expect(typesShownNowhere(pages, quiet)).toEqual([]);
    expect(
      typesShownNowhere([page({ type: "classes", ids: [] })], TYPES).map((t) => t.name),
    ).toEqual(["Tufting", "Printmaking", "Weaving"]);
  });

  it("says so in plain words", () => {
    expect(shownNowhereNote([])).toBeNull();
    expect(shownNowhereNote([TYPES[1]!])).toBe(
      "“Printmaking” has dates coming up but isn't shown in any classes section on your site. Tick it in a classes section, or set one to “All classes”.",
    );
    expect(shownNowhereNote(TYPES)).toMatch(
      /^“Tufting”, “Printmaking” and “Weaving” have dates coming up but aren't shown .* Tick them/,
    );
  });
});

describe("a new classes section's anchor", () => {
  it("comes from its heading, never one the page uses", () => {
    expect(anchorFromHeading("Printmaking", new Set(["classes"]))).toBe("printmaking");
    expect(anchorFromHeading("  Print & Press! ", new Set())).toBe("print-press");
    expect(anchorFromHeading("Printmaking", new Set(["printmaking"]))).toBe("printmaking-2");
    expect(anchorFromHeading("", new Set(["classes"]))).toBe("classes-2");
    expect(anchorFromHeading("2027 classes", new Set())).toBe("classes");
  });
});
