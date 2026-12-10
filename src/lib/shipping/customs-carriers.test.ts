import { describe, expect, it } from "vitest";
import type { Fetch } from "../connections/types";
import type { CustomsDeclaration } from "./customs";
import { buyLabel, customsInfo, getRates } from "./easypost";
import { redoSource } from "./sources";
import type { LabelRequest } from "./sources/types";
import {
  buildRateRequest,
  buildShipRequest,
  internationalForms,
  parseShipResponse,
} from "./sources/ups";

/**
 * Parcels going abroad: each carrier is handed the same customs form, in its
 * own words. Nothing here talks to a real carrier.
 */

const KEY = "test-key-not-real";

const customs: CustomsDeclaration = {
  contents: "merchandise",
  signer: "Sam Maker",
  non_delivery: "return",
  currency: "USD",
  eel_pfc: "NOEEI 30.37(a)",
  lines: [
    {
      line_id: "l1",
      description: "Wool yarn",
      quantity: 3,
      value_cents: 3000,
      weight_tenth_oz: 96,
      hs_code: "510910",
      origin: "GB",
      sku: "YRN-RED",
    },
    {
      line_id: "l2",
      description: "Tufting cloth",
      quantity: 1,
      value_cents: 1999,
      weight_tenth_oz: 40,
      hs_code: "",
      origin: "US",
      sku: null,
    },
  ],
};

const request: LabelRequest = {
  from: {
    name: "Wild Thread",
    street1: "1 Mill Lane",
    city: "Hudson",
    state: "NY",
    zip: "12534",
    country: "US",
    phone: "5185550100",
  },
  to: {
    name: "Alex Buyer",
    street1: "10 High Street",
    city: "London",
    zip: "SW1A 1AA",
    country: "GB",
    phone: "+44 20 7946 0000",
  },
  parcels: [{ length: 12, width: 9, height: 4, weightTenthOz: 160 }],
  reference: "#1042",
  signature: "none",
  customs,
};

function fakeFetch(routes: [method: string, ending: string, status: number, body: unknown][]) {
  const calls: { url: string; method: string; body: string }[] = [];
  const impl = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(input);
    const method = init.method ?? "GET";
    calls.push({ url, method, body: typeof init.body === "string" ? init.body : "" });
    const route = routes.find(([m, ending]) => m === method && url.endsWith(ending));
    if (!route) return new Response("no route", { status: 599 });
    return new Response(JSON.stringify(route[3]), { status: route[2] });
  }) as Fetch;
  return { impl, calls };
}

describe("EasyPost", () => {
  it("puts the customs form on the shipment, values and weights for all of each item", async () => {
    const { impl, calls } = fakeFetch([["POST", "/v2/shipments", 201, { id: "shp_1", rates: [] }]]);
    await getRates(KEY, request, impl);
    const sent = JSON.parse(calls[0].body).shipment;
    expect(sent.customs_info).toEqual({
      contents_type: "merchandise",
      customs_certify: true,
      customs_signer: "Sam Maker",
      non_delivery_option: "return",
      restriction_type: "none",
      eel_pfc: "NOEEI 30.37(a)",
      customs_items: [
        {
          description: "Wool yarn",
          quantity: 3,
          value: "30.00",
          currency: "USD",
          weight: 9.6,
          origin_country: "GB",
          hs_tariff_number: "510910",
          code: "YRN-RED",
        },
        {
          description: "Tufting cloth",
          quantity: 1,
          value: "19.99",
          currency: "USD",
          weight: 4,
          origin_country: "US",
        },
      ],
    });
  });

  it("says what something else is, and leaves the export line out when there is none", () => {
    const info = customsInfo({ ...customs, contents: "other", explanation: "Rug", eel_pfc: null });
    expect(info.contents_explanation).toBe("Rug");
    expect("eel_pfc" in info).toBe(false);
  });

  it("leaves customs out of a parcel within the country", async () => {
    const { impl, calls } = fakeFetch([["POST", "/v2/shipments", 201, { id: "shp_1", rates: [] }]]);
    await getRates(
      KEY,
      { ...request, to: { ...request.to, country: "US" }, customs: undefined },
      impl,
    );
    expect("customs_info" in JSON.parse(calls[0].body).shipment).toBe(false);
  });

  it("won't put a customs form on several boxes", async () => {
    const { impl, calls } = fakeFetch([]);
    await expect(
      getRates(KEY, { ...request, parcels: [request.parcels[0], request.parcels[0]] }, impl),
    ).rejects.toThrow(/one box at a time/);
    expect(calls).toHaveLength(0);
  });

  it("reads back the customs paperwork with the label, https only", async () => {
    const { impl } = fakeFetch([
      [
        "POST",
        "/shipments/shp_1/buy",
        200,
        {
          id: "shp_1",
          tracking_code: "LX123",
          postage_label: { label_url: "https://easypost-files.example/label.png" },
          selected_rate: {
            carrier: "USPS",
            service: "FirstClassPackageInternationalService",
            rate: "15",
          },
          forms: [
            { form_type: "commercial_invoice", form_url: "https://easypost-files.example/ci.pdf" },
            { form_type: "cn22", form_url: "http://not-safe.example/cn22.pdf" },
          ],
        },
      ],
    ]);
    const label = await buyLabel(KEY, "shp_1", "rate_1", impl);
    expect(label.forms).toEqual([
      { kind: "commercial_invoice", url: "https://easypost-files.example/ci.pdf" },
    ]);
  });
});

describe("UPS", () => {
  it("prices with what the parcel is worth", () => {
    const shipment = buildRateRequest("A1B2C3", request).RateRequest.Shipment as Record<
      string,
      unknown
    >;
    expect(shipment.InvoiceLineTotal).toEqual({ CurrencyCode: "USD", MonetaryValue: "50" });
  });

  it("sends a commercial invoice with each item's own value", () => {
    const body = buildShipRequest("A1B2C3", request, "07", new Date("2026-12-10T15:00:00Z"));
    const shipment = body.ShipmentRequest.Shipment as Record<string, unknown>;
    expect(shipment.Description).toBe("Wool yarn");
    const forms = (
      shipment.ShipmentServiceOptions as { InternationalForms: Record<string, unknown> }
    ).InternationalForms;
    expect(forms).toMatchObject({
      FormType: "01",
      InvoiceNumber: "#1042",
      InvoiceDate: "20261210",
      ReasonForExport: "SALE",
      CurrencyCode: "USD",
    });
    expect(
      (forms.Contacts as { SoldTo: { Address: { CountryCode: string } } }).SoldTo.Address
        .CountryCode,
    ).toBe("GB");
    expect(forms.Product).toEqual([
      {
        Description: ["Wool yarn"],
        Unit: { Number: "3", Value: "10", UnitOfMeasurement: { Code: "PCS" } },
        CommodityCode: "510910",
        OriginCountryCode: "GB",
        PartNumber: "YRN-RED",
        ProductWeight: { UnitOfMeasurement: { Code: "LBS" }, Weight: "0.6" },
      },
      {
        Description: ["Tufting cloth"],
        Unit: { Number: "1", Value: "19.99", UnitOfMeasurement: { Code: "PCS" } },
        OriginCountryCode: "US",
        ProductWeight: { UnitOfMeasurement: { Code: "LBS" }, Weight: "0.3" },
      },
    ]);
  });

  it("leaves the invoice out within the country", () => {
    const body = buildShipRequest("A1B2C3", { ...request, customs: undefined }, "03");
    const shipment = body.ShipmentRequest.Shipment as Record<string, unknown>;
    expect(shipment.Description).toBe("Merchandise");
    expect("ShipmentServiceOptions" in shipment).toBe(false);
  });

  it("splits long words over UPS's lines and says what something else is", () => {
    const forms = internationalForms(
      {
        ...customs,
        contents: "other",
        explanation: "Craft samples",
        lines: [{ ...customs.lines[0], description: "Hand dyed merino wool yarn, worsted weight" }],
      },
      request.to,
      undefined,
      new Date("2026-12-10T00:00:00Z"),
    );
    expect(forms.ReasonForExport).toBe("CRAFT SAMPLES");
    expect(forms.Product[0].Description).toEqual(["Hand dyed merino wool yarn, worsted", "weight"]);
  });

  it("keeps the invoice UPS hands back", () => {
    const shipment = parseShipResponse({
      ShipmentResponse: {
        ShipmentResults: {
          ShipmentIdentificationNumber: "1ZSHIP",
          PackageResults: { TrackingNumber: "1Z1", ShippingLabel: { GraphicImage: "R0lGODlh" } },
          Form: { Image: { GraphicImage: "JVBERi0x\nLjQ=" } },
        },
      },
    });
    expect(shipment?.form).toBe("JVBERi0xLjQ=");
  });
});

describe("Redo", () => {
  it("leaves its prices out for a parcel going abroad without asking", async () => {
    const { impl, calls } = fakeFetch([]);
    const quote = await redoSource(impl).quote(
      { token: "fake", storeId: "store" } as never,
      request,
      "quote_1",
    );
    expect(quote.rates).toEqual([]);
    expect(quote.note).toMatch(/only go within the country/);
    expect(calls).toHaveLength(0);
  });
});
