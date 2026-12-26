import { describe, expect, it } from "vitest";
import { listHref, pageRange, parseListQuery } from "./list-query";

describe("parseListQuery", () => {
  it("reads the search, filters and page", () => {
    expect(parseListQuery({ q: " Ann ", status: "bounced", tag: "Kids", page: "3" })).toEqual({
      q: "ann",
      status: "bounced",
      tag: "kids",
      page: 3,
    });
  });
  it("drops what it doesn't know", () => {
    expect(parseListQuery({ status: "deleted", page: "-2", q: "(),*" })).toEqual({
      q: null,
      status: null,
      tag: null,
      page: 1,
    });
    expect(parseListQuery({ page: "abc", status: ["pending", "x"] })).toMatchObject({
      page: 1,
      status: "pending",
    });
  });
});

describe("listHref", () => {
  const base = "/w/a/social/emails/list";
  const query = { q: "ann", status: "subscribed" as const, tag: null, page: 4 };
  it("starts a new filter on page 1", () => {
    expect(listHref(base, query, { tag: "kids" })).toBe(`${base}?q=ann&status=subscribed&tag=kids`);
  });
  it("keeps everything when only the page changes", () => {
    expect(listHref(base, query, { page: 5 })).toBe(`${base}?q=ann&status=subscribed&page=5`);
  });
  it("is the bare address with nothing set", () => {
    expect(listHref(base, { q: null, status: null, tag: null, page: 3 }, {})).toBe(base);
  });
});

describe("pageRange", () => {
  it("covers one page", () => {
    expect(pageRange(1)).toEqual([0, 49]);
    expect(pageRange(3, 10)).toEqual([20, 29]);
    expect(pageRange(0)).toEqual([0, 49]);
  });
});
