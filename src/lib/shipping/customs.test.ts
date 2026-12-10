import { describe, expect, it } from "vitest";
import {
  DEFAULT_CUSTOMS,
  buildDeclaration,
  cleanHsCode,
  customsSettingsSchema,
  declaredCents,
  exportLine,
  goingItems,
  parseDollars,
  shareWeight,
  startingRows,
  type CustomsItem,
} from "./customs";

const settings = { ...DEFAULT_CUSTOMS, signer: "Sam Maker" };
const yarn: CustomsItem = {
  line_id: "l1",
  title: "Wool yarn",
  variant: "Red",
  sku: "YRN-RED",
  price: 12.5,
  grams: 100,
  hs_code: "5109.10",
  origin: "gb",
  qty: 2,
};
const cloth: CustomsItem = {
  line_id: "l2",
  title: "Tufting cloth",
  variant: "Default Title",
  sku: null,
  price: 30,
  grams: null,
  qty: 1,
};

describe("customs settings", () => {
  it("starts empty and tidies a tariff code", () => {
    expect(DEFAULT_CUSTOMS).toEqual({
      signer: "",
      contents: "merchandise",
      description: "",
      hs_code: "",
      origin: "",
      non_delivery: "return",
    });
    expect(customsSettingsSchema.parse({ hs_code: "5703.30 00" }).hs_code).toBe("57033000");
    expect(customsSettingsSchema.safeParse({ hs_code: "57" }).success).toBe(false);
    expect(customsSettingsSchema.safeParse({ origin: "usa" }).success).toBe(false);
  });

  it("reads money as typed", () => {
    expect(parseDollars("24")).toBe(2400);
    expect(parseDollars("$1,024.5")).toBe(102450);
    expect(parseDollars("12.345")).toBeNull();
    expect(parseDollars("")).toBeNull();
    expect(cleanHsCode("5703.30-00")).toBe("57033000");
  });
});

describe("startingRows", () => {
  it("fills each item from the shop, then the settings, then home", () => {
    const rows = startingRows([yarn, cloth], { ...settings, hs_code: "570330" }, "US");
    expect(rows).toEqual([
      {
        line_id: "l1",
        title: "Wool yarn (Red)",
        quantity: 2,
        description: "Wool yarn (Red)",
        value: "25.00",
        hs_code: "510910",
        origin: "GB",
      },
      {
        line_id: "l2",
        title: "Tufting cloth",
        quantity: 1,
        description: "Tufting cloth",
        value: "30.00",
        hs_code: "570330",
        origin: "US",
      },
    ]);
  });

  it("uses the workspace's words for every item when it has some", () => {
    const rows = startingRows([cloth], { ...settings, description: "Craft supplies" }, "US");
    expect(rows[0].description).toBe("Craft supplies");
  });

  it("leaves the value empty when the item has no price", () => {
    expect(startingRows([{ ...cloth, price: null }], settings, "US")[0].value).toBe("");
  });
});

describe("shareWeight", () => {
  it("uses each item's own weight when every item has one and they fit", () => {
    // 100 g is 35.3 oz tenths; two of them.
    expect(shareWeight([yarn], 200)).toEqual([71]);
  });

  it("shares the parcel by how many there are when a weight is missing", () => {
    expect(shareWeight([yarn, cloth], 30)).toEqual([20, 10]);
  });

  it("never weighs more than the parcel", () => {
    const shares = shareWeight([yarn], 40);
    expect(shares[0]).toBeLessThanOrEqual(40);
  });
});

describe("buildDeclaration", () => {
  const build = (over: Partial<Parameters<typeof buildDeclaration>[0]> = {}) =>
    buildDeclaration({
      items: [yarn, cloth],
      settings,
      home: "US",
      to: "GB",
      parcelTenthOz: 400,
      ...over,
    });

  it("makes the form from the order", () => {
    const made = build();
    expect("declaration" in made && made.declaration).toEqual({
      contents: "merchandise",
      signer: "Sam Maker",
      non_delivery: "return",
      currency: "USD",
      eel_pfc: "NOEEI 30.37(a)",
      lines: [
        {
          line_id: "l1",
          description: "Wool yarn (Red)",
          quantity: 2,
          value_cents: 2500,
          weight_tenth_oz: 266,
          hs_code: "510910",
          origin: "GB",
          sku: "YRN-RED",
        },
        {
          line_id: "l2",
          description: "Tufting cloth",
          quantity: 1,
          value_cents: 3000,
          weight_tenth_oz: 133,
          hs_code: "",
          origin: "US",
          sku: null,
        },
      ],
    });
    expect("declaration" in made && declaredCents(made.declaration)).toBe(5500);
  });

  it("takes a person's changes, but never their quantities", () => {
    const made = build({
      edit: {
        contents: "gift",
        lines: [
          {
            line_id: "l2",
            description: "Cotton cloth",
            value: "18",
            hs_code: "5208.11",
            origin: "in",
          },
          // Not on the order: ignored.
          { line_id: "nope", value: "1" },
        ],
      },
    });
    if (!("declaration" in made)) throw new Error(made.error);
    expect(made.declaration.contents).toBe("gift");
    expect(made.declaration.lines[1]).toMatchObject({
      description: "Cotton cloth",
      quantity: 1,
      value_cents: 1800,
      hs_code: "520811",
      origin: "IN",
    });
    expect(made.declaration.lines).toHaveLength(2);
  });

  it("says what's missing", () => {
    expect(build({ settings: DEFAULT_CUSTOMS })).toEqual({
      error: expect.stringContaining("need a name to sign"),
    });
    expect(build({ items: [{ ...cloth, price: null }] })).toEqual({
      error: "Say what “Tufting cloth” is worth, for the customs form.",
    });
    expect(build({ edit: { lines: [{ line_id: "l2", value: "abc" }] } })).toEqual({
      error: "The value of “Tufting cloth” should be dollars and cents, like 24.00.",
    });
    expect(build({ edit: { lines: [{ line_id: "l2", hs_code: "57" }] } })).toEqual({
      error: expect.stringContaining("6 to 10 digits"),
    });
    expect(build({ edit: { lines: [{ line_id: "l2", origin: "" }] } })).toEqual({
      error: expect.stringContaining("two-letter country code"),
    });
    expect(build({ edit: { contents: "other" } })).toEqual({
      error: "Say what's in the parcel, since it's “Something else”.",
    });
    expect(build({ items: [] })).toEqual({ error: "There's nothing in this parcel to declare." });
  });

  it("keeps the explanation only for something else", () => {
    const made = build({ edit: { contents: "other", explanation: "  Rug samples " } });
    expect("declaration" in made && made.declaration.explanation).toBe("Rug samples");
  });
});

describe("exportLine", () => {
  it("files nothing under $2,500 a kind, and uses Canada's own exemption", () => {
    const line = { hs_code: "570330", value_cents: 100_000, description: "Rug" };
    expect(exportLine([line], "US", "GB")).toEqual({ eel_pfc: "NOEEI 30.37(a)" });
    expect(exportLine([line, line, line], "US", "GB")).toEqual({
      error: expect.stringContaining("export filing"),
    });
    expect(exportLine([line, line, line], "US", "CA")).toEqual({ eel_pfc: "NOEEI 30.36" });
    expect(exportLine([line], "GB", "FR")).toEqual({ eel_pfc: null });
  });
});

describe("goingItems", () => {
  const stored = [
    { ...yarn, left: 2 },
    { ...cloth, left: 0 },
  ];
  it("is what's left, or the part asked for", () => {
    expect(goingItems(stored, null).map((item) => [item.line_id, item.qty])).toEqual([["l1", 2]]);
    expect(goingItems(stored, [{ line_id: "l1", qty: 5 }])[0].qty).toBe(2);
    expect(goingItems(stored, [{ line_id: "l2", qty: 1 }])).toEqual([]);
  });
});

describe("tariff codes from the shop", () => {
  it("keeps a product's code and country only when they look like one", async () => {
    const { customsCodes } = await import("../connections/providers/shopify-sync");
    expect(customsCodes({ harmonizedSystemCode: "5703.30", countryCodeOfOrigin: "gb" })).toEqual({
      hs_code: "570330",
      origin: "GB",
    });
    expect(customsCodes({ harmonizedSystemCode: "57", countryCodeOfOrigin: "Britain" })).toEqual(
      {},
    );
    expect(customsCodes(null)).toEqual({});
  });
});
