import { describe, expect, it } from "vitest";
import { fromDraftRow, fromPublishedRow, notFound, toPhoto, toPublicContent } from "./content";

const url = (path: string) => `https://db.example/storage/v1/object/public/website/${path}`;
const photo = (name: string) => ({ path: `t1/${name}.jpg`, width: 2400, height: 3200 });

const snapshot = {
  site: {
    display_name: "Ada Weaves",
    tagline: "Rugs by hand",
    intro: "   ",
    bio: "First.\n\nSecond.",
    about_photo: photo("about"),
    instagram_url: "",
    contact_email: "ada@example.com",
    cancellation_policy: "",
    seo_title: "Ada",
    seo_description: "",
  },
  pieces: [
    {
      id: "p1",
      title: "Moss",
      photo: photo("moss"),
      alt: "",
      year: 2026,
      size: "14.5",
      size_label: "across",
      materials: "wool",
      hero: true,
    },
    {
      id: "p2",
      title: "Sea",
      photo: photo("sea"),
      alt: "A blue rug",
      year: null,
      size: null,
      size_label: "sideways",
      materials: null,
      hero: true,
    },
    { id: "p3", title: "", photo: photo("x"), hero: false },
    { id: "p4", title: "No photo", photo: null, hero: false },
  ],
  class_extras: [
    {
      service: "beginners",
      photo: null,
      summary: "Learn to tuft",
      whats_included: "",
      what_to_bring: "An apron",
    },
    { service: "", summary: "orphan" },
  ],
};

describe("toPublicContent", () => {
  it("turns the snapshot into the contract's shape", () => {
    const answer = toPublicContent(
      snapshot,
      { draft: false, version: 7, published_at: "2026-12-01T10:00:00Z" },
      url,
    );
    expect(answer).toEqual({
      found: true,
      version: 7,
      published_at: "2026-12-01T10:00:00Z",
      draft: false,
      site: {
        display_name: "Ada Weaves",
        tagline: "Rugs by hand",
        intro: null,
        bio: "First.\n\nSecond.",
        about_photo: { url: url("t1/about.jpg"), width: 2400, height: 3200 },
        instagram_url: null,
        contact_email: "ada@example.com",
        cancellation_policy: null,
        seo_title: "Ada",
        seo_description: null,
      },
      pieces: [
        {
          id: "p1",
          title: "Moss",
          photo: { url: url("t1/moss.jpg"), width: 2400, height: 3200 },
          alt: null,
          year: 2026,
          size: 14.5,
          size_label: "across",
          materials: "wool",
          hero: true,
        },
        {
          id: "p2",
          title: "Sea",
          photo: { url: url("t1/sea.jpg"), width: 2400, height: 3200 },
          alt: "A blue rug",
          year: null,
          size: null,
          size_label: "tall",
          materials: null,
          hero: false,
        },
      ],
      class_extras: [
        {
          service: "beginners",
          photo: null,
          summary: "Learn to tuft",
          whats_included: null,
          what_to_bring: "An apron",
        },
      ],
    });
  });

  it("keeps the name a string even when blank, and survives a broken snapshot", () => {
    const answer = toPublicContent(null, { draft: false, version: 1, published_at: "x" }, url);
    expect(answer.site.display_name).toBe("");
    expect(answer.site.tagline).toBeNull();
    expect(answer.pieces).toEqual([]);
    expect(answer.class_extras).toEqual([]);
  });

  it("marks a draft and carries its revision", () => {
    const answer = toPublicContent(
      { site: { display_name: "Ada" } },
      { draft: true, version: 0, draft_revision: 12 },
      url,
    );
    expect(answer).toMatchObject({
      found: true,
      draft: true,
      version: 0,
      draft_revision: 12,
      published_at: null,
    });
  });
});

describe("toPhoto", () => {
  it("needs a path and whole positive sizes", () => {
    expect(toPhoto({ path: "a.jpg", width: 0, height: 10 }, url)).toBeNull();
    expect(toPhoto({ path: "", width: 10, height: 10 }, url)).toBeNull();
    expect(toPhoto({ path: "a.jpg", width: 1.5, height: 10 }, url)).toBeNull();
    expect(toPhoto("a.jpg", url)).toBeNull();
    expect(toPhoto({ path: "a.jpg", width: 10, height: 20 }, url)).toEqual({
      url: url("a.jpg"),
      width: 10,
      height: 20,
    });
  });
});

describe("rows from the database", () => {
  it("reads the published row", () => {
    expect(
      fromPublishedRow(
        { version: 3, published_at: "2026-12-01T10:00:00Z", content: snapshot },
        url,
      ),
    ).toMatchObject({ found: true, version: 3, draft: false });
    expect(fromPublishedRow(null, url)).toBeNull();
    expect(fromPublishedRow({ version: 0, published_at: "x", content: {} }, url)).toBeNull();
  });

  it("reads the draft row, and nothing from a null one", () => {
    expect(fromDraftRow({ version: 2, draft_revision: 9, content: snapshot }, url)).toMatchObject({
      draft: true,
      version: 2,
      draft_revision: 9,
      published_at: null,
    });
    expect(
      fromDraftRow(
        { version: 2, draft_revision: 9, published_at: "2026-12-01T10:00:00Z", content: snapshot },
        url,
      ),
    ).toMatchObject({ draft: true, version: 2, published_at: "2026-12-01T10:00:00Z" });
    expect(
      fromDraftRow({ version: 0, draft_revision: 1, published_at: null, content: snapshot }, url),
    ).toMatchObject({ draft: true, version: 0, published_at: null });
    expect(fromDraftRow(null, url)).toBeNull();
    expect(fromDraftRow({ version: 2 }, url)).toBeNull();
  });

  it("says not found plainly", () => {
    expect(notFound).toEqual({ found: false });
  });
});
