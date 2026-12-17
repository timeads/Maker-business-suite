import { describe, expect, it } from "vitest";
import {
  etaDate,
  findParcels,
  normalizeRef,
  ownText,
  planTracking,
  refMatches,
  type PoCandidate,
  type TrackingContext,
  type TrackingEmail,
} from "./tracking-email";
import { parseItems, scorePos, vocabulary, type PoLineLite } from "./tracking-items";

// A supplier's reply in the thread its order went out in, as Gmail returns it.
const ONE_PARCEL = `Hi Sam,

I hope you are doing well.

Polyester Yarn
#50 Blueberry 24 cones
#53 Clover 24 cones
#36 Cocoa Choco 24 cones

The total shipment includes 7 boxes，weight 100kgs.
You can track the shipment using the UPS tracking number: 1Z035B4X0334677818（ship by sea）
Tracking link: https://www.17track.net/en
Estimated arrival date: around Dec. 7.

Best regards.
Lee

From: Sam Maker
Date: 2026-11-04 20:15
Subject: Small yarn order
Hi team, please find a small order.`;

const TWO_PARCELS = `Hi Sam,

Wool yarn
CD-10 Ivory 40 cones
The total shipment includes 6 boxes，weight 120kgs.
You can track the shipment using the UPS tracking number: 1Z16F74D0301322292（ship by sea）
Estimated arrival date: around Nov. 12.

Frames 20 pcs
The total shipment includes 4 boxes，weight 80kgs.
You can track the shipment using the UPS tracking number: 1Z2K28F30308484838（ship by sea）
Estimated arrival date: around Nov. 16.

Best regards.`;

const SUPPLIER = "mill.example";
const email = (over: Partial<TrackingEmail>): TrackingEmail => ({
  messageId: "m1",
  threadId: "t1",
  sentAt: "2026-11-10T02:02:35Z",
  from: "Lee <lee@mill.example>",
  subject: "Re: Small yarn order",
  body: ONE_PARCEL,
  threadFiles: [
    { name: "XY-202611-D1BC76-poly.pdf", from: "Sam Maker <sam@studio.example>" },
    { name: "sea shipping.pdf", from: "Lee <lee@mill.example>" },
  ],
  ...over,
});

const line = (id: string, title: string, qtyOrdered = 24, qtyReceived = 0): PoLineLite => ({
  id,
  title,
  sku: null,
  supplierSku: null,
  qtyOrdered,
  qtyReceived,
});
const po = (
  reference: string,
  status = "ordered",
  lines: PoLineLite[] = [],
  id = reference,
): PoCandidate => ({ id, reference, status, lines });
const ctx = (pos: PoCandidate[], over: Partial<TrackingContext> = {}): TrackingContext => ({
  pos,
  supplierFrom: SUPPLIER,
  threadOrders: new Map(),
  existingOn: new Map(),
  handled: new Set(),
  ...over,
});

describe("reading a supplier's shipping email", () => {
  it("reads the UPS number, by sea, and the estimated arrival", () => {
    const [s, ...rest] = findParcels(email({}));
    expect(rest).toEqual([]);
    expect(s).toMatchObject({
      tracking: "1Z035B4X0334677818",
      carrier: "UPS",
      mode: "sea",
      eta: "2026-12-07",
      refsInBlock: [],
    });
    expect(s!.summary).toContain("#50 Blueberry 24 cones");
    expect(s!.items).toHaveLength(3);
  });

  it("never reads numbers from the quoted history", () => {
    const body = `Hi,\nNoted, will check.\n\nOn Mon, Nov 9, 2026 at 9:00 AM Sam <sam@studio.example> wrote:\n> lost: 1Z035B4X0338950381`;
    expect(findParcels(email({ body }))).toEqual([]);
    expect(ownText(ONE_PARCEL)).not.toContain("From: Sam Maker");
  });

  it("splits several parcels in one email, each with its own arrival", () => {
    const found = findParcels(email({ body: TWO_PARCELS, sentAt: "2026-10-19T03:00:00Z" }));
    expect(found.map((s) => [s.tracking, s.eta, s.mode])).toEqual([
      ["1Z16F74D0301322292", "2026-11-12", "sea"],
      ["1Z2K28F30308484838", "2026-11-16", "sea"],
    ]);
    expect(found[1]!.summary).toContain("Frames 20 pcs");
    expect(found[1]!.summary).not.toContain("Ivory");
  });

  it("reads FedEx and other carriers only when labeled as a tracking number", () => {
    const fedex = findParcels(
      email({
        body: "You can track the shipment using the FedEx tracking number: 874594992912（ship by sea）\nEstimated arrival date: around Aug. 20.",
        sentAt: "2026-07-21T02:00:00Z",
      }),
    );
    expect(fedex[0]).toMatchObject({
      tracking: "874594992912",
      carrier: "FedEx",
      eta: "2026-08-20",
    });
    const dhl = findParcels(email({ body: "parcel shipped by DHL, Tracking Number: 2205997743" }));
    expect(dhl[0]).toMatchObject({ tracking: "2205997743", carrier: "DHL" });
    const other = findParcels(
      email({ body: "parcel shipped by swiftx, Tracking Number: SWX234160000215089996" }),
    );
    expect(other[0]).toMatchObject({ carrier: "swiftx" });
    expect(
      findParcels(email({ body: "Noted.\nWill send you the tracking number next week." })),
    ).toEqual([]);
  });

  it("notices an order written inside a parcel's own block", () => {
    const body = `Fabric 3 rolls\nYou can track the shipment using the UPS tracking number: 1Z4X98060322582068\n\n6 pcs AK-V (PO XY-202607-835CB5)\nYou can track the shipment using the UPS tracking number: 1Z765YW90318583961`;
    const [first, second] = findParcels(email({ body }));
    expect(first!.refsInBlock).toEqual([]);
    expect(second!.refsInBlock).toEqual(["XY-202607-835CB5"]);
  });

  it("puts a January arrival announced in December in the next year", () => {
    expect(etaDate("Jan", "5", "2026-12-20T00:00:00Z")).toBe("2027-01-05");
    expect(etaDate("Sept", "19", "2026-08-24T00:00:00Z")).toBe("2026-09-19");
    expect(etaDate("Feb", "30", "2026-01-24T00:00:00Z")).toBeNull();
    expect(etaDate("Foo", "1", "2026-08-24T00:00:00Z")).toBeNull();
  });
});

describe("matching an order reference", () => {
  it("allows suffixes, copies and a mistyped date", () => {
    expect(refMatches("XY-202611-D1BC76-poly.pdf", "XY-202611-D1BC76")).toBe(true);
    expect(refMatches("XY-202610-CD254D.pdf", "XY-202610-CD254D-yarn")).toBe(true);
    expect(refMatches("XY-2026610-CD254D-yarn.pdf", "XY-202610-CD254D-yarn")).toBe(true);
    expect(refMatches("XY-202611-9E127C +black.pdf", "XY-202611-9E127C")).toBe(true);
    expect(refMatches("XY-202607-PRIMARY (1).pdf", "XY-202607-PRIMARY")).toBe(true);
    expect(refMatches("order_my_shop_XY-202607-835CB5.pdf", "XY-202607-835CB5")).toBe(true);
    expect(normalizeRef("XY - 202607-YARN.pdf")).toBe("XY-202607-YARN");
  });

  it("doesn't confuse different orders", () => {
    expect(refMatches("XY-202607-YARN.pdf", "XY-202607-YARN2")).toBe(false);
    expect(refMatches("XY-202611-D1BC76.pdf", "XY-202611-9E127C")).toBe(false);
    expect(refMatches("pdf.pdf", "XY-202611-D1BC76")).toBe(false);
  });
});

describe("the items in a parcel", () => {
  const lines = [
    line("l1", "Polyester Yarn — Blueberry #50"),
    line("l2", "Polyester Yarn — Clover #53"),
    line("l3", "Polyester Yarn — Cocoa Choco #36"),
    line("l4", "Polyester Yarn — Ivory #10"),
  ];

  it("counts a word on most lines as telling nothing", () => {
    const vocab = vocabulary(lines);
    expect(vocab.has("yarn")).toBe(false);
    expect(vocab.has("blueberry")).toBe(true);
  });

  it("matches items to lines by their own words", () => {
    const items = parseItems("Polyester Yarn\n#50 Blueberry 24 cones\n#53 Clover 24 cones");
    expect(
      scorePos(items, [
        { id: "a", lines },
        { id: "b", lines: [line("x", "Tufting frame")] },
      ]),
    ).toEqual([{ poId: "a", score: 2.5, matched: 2 }]);
  });
});

describe("planTracking", () => {
  const yarnLines = [
    line("l1", "Polyester Yarn — Blueberry #50"),
    line("l2", "Polyester Yarn — Clover #53"),
    line("l3", "Polyester Yarn — Cocoa Choco #36"),
  ];

  it("adds the parcel to the one open order attached in the thread, with what's in it", () => {
    const plan = planTracking(
      [email({})],
      ctx([po("XY-202611-D1BC76", "ordered", yarnLines), po("XY-202611-9E127C")]),
    );
    expect(plan.add).toEqual([
      expect.objectContaining({
        poId: "XY-202611-D1BC76",
        tracking: "1Z035B4X0334677818",
        matchedBy: "thread",
        key: "m1:1Z035B4X0334677818",
        eta: "2026-12-07",
        lines: [
          { lineId: "l1", quantity: 24 },
          { lineId: "l2", quantity: 24 },
          { lineId: "l3", quantity: 24 },
        ],
      }),
    ]);
    expect(plan.review).toEqual([]);
  });

  it("follows the thread our app emailed the order in", () => {
    const plan = planTracking(
      [email({ threadFiles: [] })],
      ctx([po("XY-202611-AAAAAA", "ordered", yarnLines, "p1"), po("XY-202611-BBBBBB")], {
        threadOrders: new Map([["t1", "p1"]]),
      }),
    );
    expect(plan.add[0]).toMatchObject({ poId: "p1", matchedBy: "thread" });
  });

  it("skips numbers already on an order, and ones handled before", () => {
    const pos = [po("XY-202611-D1BC76", "ordered", yarnLines)];
    const already = planTracking(
      [email({})],
      ctx(pos, { existingOn: new Map([["1Z035B4X0334677818", new Set(["XY-202611-D1BC76"])]]) }),
    );
    expect(already.skipped[0]!.reason).toMatch(/already/);
    const again = planTracking(
      [email({})],
      ctx(pos, { handled: new Set(["m1:1Z035B4X0334677818"]) }),
    );
    expect(again.add).toEqual([]);
    expect(again.skipped[0]!.reason).toMatch(/handled before/);
  });

  it("asks when one email covers two open orders, suggesting both", () => {
    const plan = planTracking(
      [
        email({
          body: TWO_PARCELS,
          threadFiles: [
            { name: "XY-202610-CD254D-yarn.pdf", from: "sam@studio.example" },
            { name: "XY-202610-710B29-edit.pdf", from: "sam@studio.example" },
          ],
        }),
      ],
      ctx([po("XY-202610-CD254D-yarn"), po("XY-202610-710B29", "partial")]),
    );
    expect(plan.add).toEqual([]);
    expect(plan.review).toHaveLength(2);
    expect(plan.review[0]!.suggestions.map((p) => p.reference)).toEqual([
      "XY-202610-CD254D-yarn",
      "XY-202610-710B29",
    ]);
    expect(plan.review[0]!.reason).toMatch(/2 open orders/);
  });

  it("an order named in the parcel's own block wins over the thread", () => {
    const body = `6 pcs AK-V (PO XY-202607-835CB5)\nYou can track the shipment using the UPS tracking number: 1Z765YW90318583961`;
    const plan = planTracking(
      [email({ body, threadFiles: [] })],
      ctx([po("XY-202607-835CB5", "partial")]),
    );
    expect(plan.add[0]).toMatchObject({ poReference: "XY-202607-835CB5", matchedBy: "block" });
  });

  it("asks about a thread with no order, and ignores the supplier's own files", () => {
    const plan = planTracking(
      [
        email({
          body: "parcel shipped by DHL, Tracking Number: 2205997743",
          threadFiles: [{ name: "XY-202611-D1BC76.pdf", from: "lee@mill.example" }],
        }),
      ],
      ctx([po("XY-202611-D1BC76")]),
    );
    expect(plan.add).toEqual([]);
    expect(plan.review[0]!.reason).toMatch(/no order is attached/);
  });

  it("asks rather than adding to a closed order", () => {
    const plan = planTracking([email({})], ctx([po("XY-202611-D1BC76", "closed")]));
    expect(plan.add).toEqual([]);
    expect(plan.review[0]!.reason).toMatch(/XY-202611-D1BC76\) is already closed/);
  });

  it("goes by the items when no order is named", () => {
    const plan = planTracking(
      [email({ threadFiles: [] })],
      ctx([
        po("XY-202611-AAAAAA", "ordered", yarnLines),
        po("XY-202611-BBBBBB", "ordered", [line("f", "Tufting frame 75cm")]),
      ]),
    );
    expect(plan.add[0]).toMatchObject({ poReference: "XY-202611-AAAAAA", matchedBy: "items" });
  });
});
