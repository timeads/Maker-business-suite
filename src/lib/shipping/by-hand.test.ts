import { describe, expect, it } from "vitest";
import { EMPTY_FORM, calcHref, calcStart, readByHand, type ByHandForm } from "./by-hand";

const BOX = {
  id: "11111111-1111-4111-8111-111111111111",
  length_in: "12",
  width_in: "10",
  height_in: "8",
  empty_weight_oz: "6.5",
};
const form = (over: Partial<ByHandForm> = {}): ByHandForm => ({
  ...EMPTY_FORM,
  recipient: "Robin Weaver",
  address1: "12 Loom Street",
  city: "Philadelphia",
  region: "pa",
  postalCode: "19103",
  ...over,
});

describe("readByHand", () => {
  it("asks for what a label needs, one thing at a time", () => {
    expect(readByHand(form({ recipient: " " }), [])).toEqual({ error: "Add who it's going to." });
    expect(readByHand(form({ region: "" }), [])).toEqual({ error: "Add the state." });
    expect(readByHand(form({ postalCode: "1910" }), [])).toMatchObject({
      error: expect.stringMatching(/5 digits/),
    });
    // A state isn't needed outside the US.
    expect(readByHand(form({ country: "GB", region: "", postalCode: "N1 9GU" }), [])).toMatchObject(
      {
        shipTo: { country_code: "GB", postal_code: "N1 9GU" },
      },
    );
  });

  it("with no box, keeps no choice: the order page asks", () => {
    const plan = readByHand(
      form({
        items: [
          { title: "Gun", qty: "2" },
          { title: " ", qty: "" },
        ],
      }),
      [],
    );
    expect(plan).toMatchObject({
      shipTo: { region: "PA", country_code: "US" },
      items: [{ title: "Gun", qty: 2 }],
      choice: null,
    });
  });

  it("a saved box keeps its size and adds its own weight to what's inside", () => {
    const plan = readByHand(
      form({
        items: [
          { title: "Gun", qty: "2" },
          { title: "Yarn", qty: "3" },
        ],
        boxId: BOX.id,
        weightLb: "2",
        weightOz: "4",
        signature: "adult",
        service: "UPS Ground",
      }),
      [BOX],
    );
    expect(plan).toMatchObject({
      choice: {
        v: 1,
        boxes: [
          {
            box_id: BOX.id,
            length: 12,
            width: 10,
            height: 8,
            weight_tenth_oz: 360 + 65,
            items: { h1: 2, h2: 3 },
          },
        ],
        signature: "adult",
        service: "UPS Ground",
      },
    });
  });

  it("a size typed in, with no weight, follows the items; nothing said is one parcel", () => {
    const plan = readByHand(form({ length: "9", width: "6", height: "2" }), []);
    expect(plan).toMatchObject({
      items: [],
      choice: {
        boxes: [{ box_id: null, weight_tenth_oz: null, items: { h1: 1 } }],
        signature: null,
      },
    });
    expect(readByHand(form({ length: "9" }), [])).toMatchObject({ error: expect.any(String) });
    expect(
      readByHand(form({ boxId: "22222222-2222-4222-8222-222222222222" }), [BOX]),
    ).toMatchObject({
      error: expect.stringMatching(/isn't on your list/),
    });
  });
});

describe("from the rate calculator", () => {
  it("carries what was priced, and nothing odd comes back in", () => {
    const href = calcHref("/w/rugs/shipping", {
      toZip: "90210",
      boxId: BOX.id,
      length: "12",
      width: "10",
      height: "8",
      weightLb: "2",
      weightOz: "",
      signature: "none",
      residential: true,
      service: "USPS Priority",
    });
    expect(href).toBe(`/w/rugs/shipping/new?zip=90210&box=${BOX.id}&lb=2&service=USPS+Priority`);
    const query = Object.fromEntries(new URL(href, "https://x.test").searchParams);
    expect(calcStart(query, [BOX.id])).toMatchObject({
      postalCode: "90210",
      boxId: BOX.id,
      weightLb: "2",
      service: "USPS Priority",
      signature: "none",
    });
    expect(
      calcStart({ zip: "<b>", box: BOX.id, lb: "lots", sig: "nope", l: "9", service: "x<y" }, []),
    ).toMatchObject({
      postalCode: "",
      boxId: "",
      length: "9",
      weightLb: "",
      signature: "none",
      service: "",
    });
  });
});
