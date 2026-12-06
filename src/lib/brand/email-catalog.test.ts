import { describe, expect, it } from "vitest";
import {
  CATALOG_MAX_PICKS,
  catalogWords,
  priceWords,
  shortlistCatalog,
  tidyPicks,
  variantUrl,
  type CatalogRow,
} from "./email-catalog";

const row = (over: Partial<CatalogRow>): CatalogRow => ({
  external_id: "1001",
  title: "Wool yarn",
  variant_title: "Moss",
  price: "14.00",
  image_url: "https://cdn.shopify.com/s/files/wool.jpg",
  variant_image_url: null,
  product_url: "https://wildthread.com/products/wool-yarn",
  product_status: "active",
  hidden: false,
  tags: [],
  ...over,
});

describe("the shop's products for an email", () => {
  it("folds plurals and drops filler words", () => {
    expect(catalogWords("Write an email about our yarns sale this weekend")).toEqual(["yarn"]);
  });

  it("shows only items the ask is about, each with its own photo and page", () => {
    const rows = [
      row({
        external_id: "1",
        variant_title: "Moss",
        variant_image_url: "https://cdn.shopify.com/moss.jpg",
      }),
      row({ external_id: "2", variant_title: "Dusty Rose" }),
      row({ external_id: "3", title: "Tufting gun", variant_title: "Default Title" }),
    ];
    const items = shortlistCatalog(rows, "Yarn sale", "USD");
    expect(items.map((i) => i.title)).toEqual(["Wool yarn – Moss", "Wool yarn – Dusty Rose"]);
    expect(items[0]).toMatchObject({
      ref: "P1",
      price: "$14.00",
      image: "https://cdn.shopify.com/moss.jpg?width=600",
      url: "https://wildthread.com/products/wool-yarn?variant=1",
    });
    expect(shortlistCatalog(rows, "tufting gun", "USD")[0].title).toBe("Tufting gun");
  });

  it("matches on the shop's tags too", () => {
    const items = shortlistCatalog(
      [row({ title: "Merino", variant_title: "Ochre", tags: ["Yarn"] })],
      "yarn",
      "USD",
    );
    expect(items).toHaveLength(1);
  });

  it("leaves out what a shopper can't see or we can't show safely", () => {
    const rows = [
      row({ hidden: true }),
      row({ product_status: "draft" }),
      row({ image_url: "https://evil.example/a.jpg" }),
      row({ product_url: "javascript:alert(1)" }),
      row({ product_url: null }),
    ];
    expect(shortlistCatalog(rows, "yarn", "USD")).toEqual([]);
  });

  it("only picks the variant itself when the shop's id is a plain number", () => {
    expect(variantUrl("https://shop.com/products/a", "gid://shopify/ProductVariant/1")).toBe(
      "https://shop.com/products/a",
    );
  });

  it("writes prices in the workspace's currency", () => {
    expect(priceWords("8.5", "USD")).toBe("$8.50");
    expect(priceWords(null, "USD")).toBe("");
    expect(priceWords(-1, "USD")).toBe("");
  });

  it("keeps only our own references, once each, an even number, at most eight", () => {
    const items = shortlistCatalog(
      Array.from({ length: 12 }, (_, i) =>
        row({ external_id: String(i), variant_title: `Colour ${i}` }),
      ),
      "yarn",
      "USD",
    );
    expect(
      tidyPicks(["P1", "p1", "P2", "P99", "Wool yarn", "P3"], items).map((p) => p.title),
    ).toEqual(["Wool yarn – Colour 0", "Wool yarn – Colour 1"]);
    expect(tidyPicks(["P4"], items)).toHaveLength(1);
    expect(
      tidyPicks(
        items.map((i) => i.ref),
        items,
      ),
    ).toHaveLength(CATALOG_MAX_PICKS);
    expect(tidyPicks("P1", items)).toEqual([]);
  });
});
