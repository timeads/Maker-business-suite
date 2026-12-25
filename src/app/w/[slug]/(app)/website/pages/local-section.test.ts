import { describe, expect, it } from "vitest";
import { collectPictures, storedFields, toLocal } from "./local-section";

const P = "11111111-1111-4111-8111-111111111111";
const Q = "22222222-2222-4222-8222-222222222222";

describe("toLocal", () => {
  it("keeps stored ids and learns the pictures", () => {
    const pictures = new Map<string, string>();
    const local = toLocal(
      {
        id: "s1",
        type: "text_photo",
        theme: "bone",
        anchor: "",
        hidden: false,
        fields: { body: "Hi", photo: { id: P, url: "https://x/p.jpg", width: 1, height: 1 } },
      },
      pictures,
    );
    expect(local?.fields.photo_id).toBe(P);
    expect(local?.fields).not.toHaveProperty("photo");
    expect(local?.anchor).toBeNull();
    expect(pictures.get(P)).toBe("https://x/p.jpg");
  });

  it("reads gallery photos either way", () => {
    expect(
      storedFields({ photos: [{ photo: { id: Q, url: "u" }, alt: "", caption: "" }] }),
    ).toEqual({ photos: [{ photo_id: Q, alt: "", caption: "" }] });
    const pictures = new Map<string, string>();
    collectPictures({ photos: { [Q]: { id: Q, url: "v" } } }, pictures);
    expect(pictures.get(Q)).toBe("v");
  });

  it("drops a kind it doesn't know and an unknown theme", () => {
    expect(toLocal({ id: "x", type: "carousel" }, new Map())).toBeNull();
    expect(toLocal({ id: "x", type: "quote", theme: "pink" }, new Map())?.theme).toBeNull();
  });
});
