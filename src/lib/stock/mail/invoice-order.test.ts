import { describe, expect, it } from "vitest";
import { tidyExtraction, tidyItems, tidyTracking, type ReadDocument } from "./extract";
import { orderForInvoice, type OrderWithLines } from "./invoice-order";
import { planDocuments } from "./plan";
import type { PoLineLite } from "./tracking-items";

const line = (id: string, title: string, qtyOrdered: number, qtyReceived = 0): PoLineLite => ({
  id,
  title,
  sku: null,
  supplierSku: null,
  qtyOrdered,
  qtyReceived,
});
const order = (
  id: string,
  lines: PoLineLite[],
  over: Partial<OrderWithLines> = {},
): OrderWithLines => ({
  id,
  reference: `KA-${id}`,
  status: "ordered",
  threads: [],
  lines,
  tracking: [],
  ...over,
});

// Two orders placed the same day with one supplier, as in the case that led here.
const cloth = order(
  "cloth",
  [
    line("c1", "Primary Tufting Cloth--White 2 yards", 40),
    line("c2", "Primary Tufting Cloth--White 5 yards", 36),
    line("c3", "Final Backing Cloth 2 yards", 28),
    line("c4", "PolyTuft Polyester Yarn Taro", 48),
    line("c5", "PolyTuft Polyester Yarn Licorice", 72),
  ],
  { tracking: ["1Z2K28F30326336697"] },
);
const wool = order(
  "wool",
  ["Camo", "Crimson", "Ecru", "Fern", "Grey", "Grotto Blue", "Marigold", "Mint", "Royal"].map(
    (c, i) => line(`w${i}`, `Reflect Wool Yarn ${c}`, c === "Ecru" || c === "Royal" ? 72 : 36),
  ),
  { tracking: ["1Z2K28F30308844305"] },
);
const otherWool = order(
  "other-wool",
  ["Burgundy", "Canary", "Denim", "Fuchsia"].map((c, i) =>
    line(`o${i}`, `Reflect Wool Yarn ${c}`, 36),
  ),
);
const machines = order("machines", [
  line("m1", "AK5 - Cut & Loop Tufting Machine Orange - Branded", 30),
  line("m2", "Instant Tufting Frame", 16),
]);
const orders = [cloth, wool, otherWool, machines];

describe("reading an invoice's items and tracking", () => {
  it("keeps items as one plain line each, with a whole count or none", () => {
    expect(
      tidyItems([
        { name: "  Primary Tufting Cloth--White\n— 2 yards ", quantity: "40" },
        { name: "Grotto <b>Blue</b>", quantity: "36 cones" },
        { name: "   ", quantity: "3" },
        { name: "Frame", quantity: "1,200" },
      ]),
    ).toEqual([
      { text: "Primary Tufting Cloth--White — 2 yards", qty: 40 },
      { text: "Grotto b Blue /b", qty: null },
      { text: "Frame", qty: 1200 },
    ]);
  });

  it("joins a tracking number a PDF broke across lines, and drops what isn't one", () => {
    expect(
      tidyTracking(["1Z2K28F303263 36697", "1z2k28f303263-36697", "call us", "ABCDEFGHIJ"]),
    ).toEqual(["1Z2K28F30326336697"]);
  });

  it("only keeps items and tracking on invoices", () => {
    const raw = (kind: string) => ({
      original_sender: "",
      documents: [
        {
          kind,
          reference: "PI1",
          date: "2026-12-14",
          amount: "10.00",
          currency: "",
          line_items_total: "",
          stated_balance: "",
          balance_date: "",
          shipping: "",
          items: [{ name: "Wool", quantity: "3" }],
          tracking: ["1Z2K28F30308844305"],
          source_file: "",
          confidence: { reference: "high", date: "high", amount: "high" },
        },
      ],
    });
    expect(tidyExtraction(raw("invoice"))!.documents[0]).toMatchObject({
      items: [{ text: "Wool", qty: 3 }],
      tracking: ["1Z2K28F30308844305"],
    });
    expect(tidyExtraction(raw("statement"))!.documents[0]).toMatchObject({
      items: [],
      tracking: [],
    });
  });
});

describe("which order an invoice bills", () => {
  const clothInvoice = {
    items: [
      { text: "Primary Tufting Cloth--White — 2 yards", qty: 40 },
      { text: "Primary Tufting Cloth--White — 5 yards", qty: 36 },
      { text: "Final Backing Cloth — 2 yards", qty: 28 },
    ],
  };
  const woolInvoice = {
    items: ["Camo", "Crimson", "Ecru", "Fern/DT-3364", "Grey", "Grotto Blue", "Royal"].map((c) => ({
      text: `100 New Zealand wool yarn 3/37, 500g per cone, ${c}`,
      qty: c === "Ecru" || c === "Royal" ? 72 : 36,
    })),
  };

  it("is the one order a tracking number printed on it belongs to", () => {
    expect(orderForInvoice({ tracking: ["1Z2K28F30326336697"] }, orders, null, 2)).toEqual({
      id: "cloth",
      reference: "KA-cloth",
      by: "tracking",
    });
  });

  it("is the order its items clearly fit, when there's no tracking to go by", () => {
    expect(orderForInvoice(clothInvoice, orders, null, 2)).toMatchObject({
      id: "cloth",
      by: "items",
    });
    expect(orderForInvoice(woolInvoice, orders, null, 2)).toMatchObject({
      id: "wool",
      by: "items",
    });
  });

  it("goes by the invoice before the email, so two invoices in one email can bill two orders", () => {
    const fromEmail = { id: "cloth", reference: "KA-cloth" };
    expect(orderForInvoice(woolInvoice, orders, fromEmail, 2)?.id).toBe("wool");
    // With nothing on the invoice itself, the email's order only for a lone invoice.
    expect(orderForInvoice({}, orders, fromEmail, 2)).toBeNull();
    expect(orderForInvoice({}, orders, fromEmail, 1)).toEqual({ ...fromEmail, by: "email" });
  });

  it("never guesses between two, and never picks a draft or cancelled order", () => {
    const twin = order("twin", cloth.lines, { tracking: ["1Z2K28F30326336697"] });
    // Tracking on two orders, and items that fit both just as well: no answer.
    expect(
      orderForInvoice({ tracking: ["1Z2K28F30326336697"] }, [cloth, twin], null, 1),
    ).toBeNull();
    expect(orderForInvoice(clothInvoice, [cloth, twin], null, 1)).toBeNull();
    expect(
      orderForInvoice(clothInvoice, [{ ...cloth, status: "draft" }, machines], null, 1),
    ).toBeNull();
    expect(
      orderForInvoice(clothInvoice, [{ ...cloth, status: "cancelled" }, machines], null, 1),
    ).toBeNull();
  });
});

describe("one email, two invoices under one number", () => {
  const doc = (amountCents: number, over: Partial<ReadDocument> = {}): ReadDocument => ({
    kind: "invoice",
    reference: "PI261214-8",
    date: "2026-12-14",
    amountCents,
    currency: "USD",
    linesCents: null,
    balanceCents: null,
    balanceDate: null,
    sure: { reference: true, date: true, amount: true },
    ...over,
  });
  const ctx = {
    supplierId: "s1",
    kind: "mixed" as const,
    alwaysCheck: false,
    currency: "USD",
    messageId: "aaaabbbbccccdddd",
    day: "2026-12-28",
  };

  it("keeps both, each under its own key, both to check, each on its own order", () => {
    const { entries } = planDocuments(
      [doc(269390, { items: [{ text: "cloth", qty: 1 }] }), doc(410442)],
      {
        ...ctx,
        orderOf: (d) =>
          d.items?.length
            ? { id: "cloth", reference: "KA-cloth" }
            : { id: "wool", reference: "KA-wool" },
      },
    );
    expect(
      entries.map((e) => [e.external_key, e.amount, e.needs_review, e.purchase_order_id]),
    ).toEqual([
      ["mail:aaaabbbbccccdddd:inv:PI261214-8:269390", "2693.90", true, "cloth"],
      ["mail:aaaabbbbccccdddd:inv:PI261214-8:410442", "4104.42", true, "wool"],
    ]);
    expect(entries[0]!.review_note).toMatch(
      /This email has 2 invoices numbered PI261214-8 \(2693.90 USD, 4104.42 USD\)/,
    );
  });

  it("keeps the usual key and no note when a number comes once, or twice on one total", () => {
    const { entries } = planDocuments([doc(269390), doc(269390)], ctx);
    expect(entries.map((e) => [e.external_key, e.needs_review])).toEqual([
      ["mail:aaaabbbbccccdddd:inv:PI261214-8", false],
    ]);
  });
});
