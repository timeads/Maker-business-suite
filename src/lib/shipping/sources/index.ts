import type { Fetch } from "../../connections/types";
import {
  MAX_BOXES,
  buyLabel as buyEasyPostLabel,
  buyOrder as buyEasyPostOrder,
  getPurchase as getEasyPostPurchase,
  getRates as getEasyPostRates,
  refundLabels as refundEasyPostLabels,
  type BoughtLabel,
} from "../easypost";
import { downloadEasyPostLabel, labelKind } from "./files";
import {
  buyRedo,
  downloadRedoLabel,
  getRedoRates,
  readSigOption,
  redoSignatureOption,
  voidRedo,
  type RedoAccess,
} from "./redo";
import {
  CannotLookUpError,
  SOURCE_NAMES,
  SourceError,
  shortHash,
  type LabelFile,
  type LabelSource,
  type LabelSourceKey,
  type SourceLabel,
  type SourceRate,
} from "./types";
import { createUpsShipment, getUpsRates, voidUpsShipment, type UpsAccess } from "./ups";

/** What each source needs to sign in. Read from Vault by the caller, never kept here. */
export type SourceAccess = {
  easypost: { key: string };
  ups: UpsAccess;
  redo: RedoAccess;
};

/** A rate id of our own, for sources that have none: it belongs to one quote and one service. */
const rateId = (source: LabelSourceKey, quoteRef: string, ...parts: string[]) =>
  `${source}rate_${shortHash([quoteRef, ...parts].join("\n"))}`;

const fromEasyPost = (label: BoughtLabel): SourceLabel => ({
  ...label,
  source: "easypost",
  files: [],
});

/**
 * EasyPost, exactly as before: it keeps what was quoted on its own side, so
 * buying names its ids and a purchase we never heard back about can be
 * looked up.
 */
export function easypostSource(fetchImpl: Fetch = fetch): LabelSource<SourceAccess["easypost"]> {
  return {
    key: "easypost",
    name: SOURCE_NAMES.easypost,
    canLookUp: true,
    maxBoxes: MAX_BOXES,
    async quote(access, request) {
      const quote = await getEasyPostRates(access.key, request, fetchImpl);
      return {
        shipmentId: quote.shipmentId,
        mode: quote.mode,
        rates: quote.rates.map((rate) => ({
          ...rate,
          source: "easypost" as const,
          ref: {
            shipment_id: quote.shipmentId,
            kind: quote.kind,
            // EasyPost was asked for a Zebra's format when it made this shipment; remembered
            // here, on the quote the server keeps, so buying knows to fetch the ZPL.
            ...(request.labelFormat === "zpl" ? { label_format: "zpl" } : {}),
          },
        })),
      };
    },
    async buy(access, purchase) {
      return fromEasyPost(
        purchase.kind === "order"
          ? await buyEasyPostOrder(
              access.key,
              purchase.shipmentId,
              {
                // EasyPost's own codes, from the quote the server kept.
                carrierCode: String(purchase.rate.carrierCode ?? ""),
                service: String(purchase.rate.service ?? ""),
              },
              fetchImpl,
            )
          : await buyEasyPostLabel(access.key, purchase.shipmentId, purchase.rate.id, fetchImpl),
      );
    },
    async lookUp(access, what) {
      const { label } = await getEasyPostPurchase(
        access.key,
        what.kind,
        what.shipmentId,
        fetchImpl,
      );
      return { label: label ? fromEasyPost(label) : null };
    },
    refund: (access, shipmentIds) => refundEasyPostLabels(access.key, shipmentIds, fetchImpl),
  };
}

/** A rate the server stored for a computer that prints to a Zebra. */
export const boughtForZebra = (rate: { ref?: Record<string, string> } | null | undefined) =>
  rate?.ref?.label_format === "zpl";

/**
 * The ZPL of an EasyPost label that was bought for a Zebra, a file per box.
 * Called only after the label itself is written down, so a slow or missing
 * file can never cost a paid label: whatever won't come is left out, and is
 * still at EasyPost behind the link the label keeps.
 */
export async function easyPostZplFiles(
  label: Pick<BoughtLabel, "boxes">,
  fetchImpl: Fetch = fetch,
): Promise<LabelFile[]> {
  const files = await Promise.all(
    label.boxes.map(async (box, index): Promise<LabelFile | null> => {
      const link = box.zplUrl ?? box.labelUrl;
      const file = link ? await downloadEasyPostLabel(link, fetchImpl, 10_000) : null;
      return file ? { box: index + 1, ...file } : null;
    }),
  );
  return files.filter((file): file is LabelFile => file !== null);
}

const NEEDS_REQUEST = "Those rates have run out. Press Get rates again, then choose one.";

/**
 * The business's own UPS account. Several boxes go as one shipment with a
 * label each. UPS keeps nothing between the quote and the purchase, so the
 * server rebuilds the request; and it has no way (here) to be asked what
 * became of a purchase.
 */
export function upsSource(fetchImpl: Fetch = fetch): LabelSource<UpsAccess> {
  return {
    key: "ups",
    name: SOURCE_NAMES.ups,
    canLookUp: false,
    maxBoxes: MAX_BOXES,
    async quote(access, request, quoteRef) {
      const rates = await getUpsRates(access, request, fetchImpl);
      return {
        shipmentId: null,
        mode: access.test ? "test" : null,
        rates: rates.map((rate): SourceRate => ({
          id: rateId("ups", quoteRef, rate.serviceCode),
          carrier: "UPS",
          carrierCode: "UPS",
          service: rate.serviceCode,
          name: rate.name,
          price: rate.price,
          currency: rate.currency,
          days: rate.days,
          source: "ups",
          ref: { service_code: rate.serviceCode },
        })),
      };
    },
    async buy(access, purchase) {
      const code = String(purchase.rate.ref?.service_code ?? "");
      if (!purchase.request || !code) throw new SourceError(NEEDS_REQUEST, null, false);
      const made = await createUpsShipment(access, purchase.request, code, fetchImpl);
      const boxes = made.boxes.map((box) => ({
        // One shipment covers every box: voiding it voids them all.
        shipmentId: made.shipmentId,
        trackingCode: box.trackingNumber,
        labelUrl: null,
      }));
      return {
        source: "ups",
        shipmentId: made.shipmentId,
        kind: purchase.kind,
        trackingCode: boxes[0]?.trackingCode ?? "",
        labelUrl: null,
        boxes,
        carrier: "UPS",
        service: code,
        name: String(purchase.rate.name ?? "UPS"),
        price: made.price,
        currency: made.currency,
        mode: access.test ? "test" : "live",
        files: made.boxes.flatMap((box, index): LabelFile[] => {
          if (!box.label) {
            console.warn("ups sent no label file for box", index + 1);
            return [];
          }
          // UPS sends a picture, or ZPL when that was asked for: kept as what it really is.
          const sniffed = labelKind(box.label);
          const asked = purchase.request?.labelFormat === "zpl" ? "text/plain" : "image/gif";
          const contentType = sniffed === "text/plain" || sniffed === "image/gif" ? sniffed : asked;
          return [{ box: index + 1, contentType, data: box.label }];
        }),
        // Box 0: the commercial invoice for a parcel going abroad, kept beside the labels.
        ...(made.form && labelKind(made.form) === "application/pdf"
          ? { customsForm: { contentType: "application/pdf" as const, data: made.form } }
          : {}),
      };
    },
    async lookUp() {
      throw new CannotLookUpError("ups");
    },
    async refund(access, shipmentIds) {
      let asked = 0;
      let failed = 0;
      let error: unknown = null;
      for (const id of [...new Set(shipmentIds)]) {
        try {
          await voidUpsShipment(access, id, fetchImpl);
          asked += 1;
        } catch (err) {
          failed += 1;
          error ??= err;
        }
      }
      return { asked, failed, error };
    },
  };
}

/**
 * Redo. Up to five boxes can go in one carrier shipment where the carrier
 * allows; otherwise each box is its own shipment, bought one after another.
 * Like UPS, Redo can't be asked what became of a purchase, but each purchase
 * carries a key of ours so the same one is never made twice.
 */
export function redoSource(fetchImpl: Fetch = fetch): LabelSource<RedoAccess> {
  return {
    key: "redo",
    name: SOURCE_NAMES.redo,
    canLookUp: false,
    maxBoxes: MAX_BOXES,
    async quote(access, request, quoteRef) {
      // Redo's labels from here go within the country, with no customs form.
      if (request.customs || request.to.country !== request.from.country) {
        return {
          shipmentId: null,
          mode: null,
          rates: [],
          note: "Redo labels here only go within the country, so its prices are left out for parcels going abroad.",
        };
      }
      // A price without the signature that was asked for would be the wrong price.
      if (request.signature !== "none" && !(await redoSignatureOption(access, fetchImpl))) {
        return {
          shipmentId: null,
          mode: null,
          rates: [],
          note: "Redo can't add a signature to a label from here, so its prices are left out when one is needed.",
        };
      }
      const rates = await getRedoRates(access, request, fetchImpl);
      return {
        shipmentId: null,
        mode: null,
        rates: rates.map((rate): SourceRate => ({
          id: rateId(
            "redo",
            quoteRef,
            rate.mode,
            rate.carrierAccountId,
            rate.carrierCode,
            rate.service,
          ),
          carrier: rate.carrier,
          carrierCode: rate.carrierCode,
          service: rate.service,
          name: rate.name,
          price: rate.price,
          currency: rate.currency,
          days: rate.days,
          source: "redo",
          ref: {
            mode: rate.mode,
            account: rate.carrierAccountId,
            ...(rate.signature ? { signature: JSON.stringify(rate.signature) } : {}),
          },
          ...(rate.note ? { note: rate.note } : {}),
        })),
      };
    },
    async buy(access, purchase) {
      const ref = purchase.rate.ref ?? {};
      if (!purchase.request) throw new SourceError(NEEDS_REQUEST, null, false);
      let signature = null;
      if (ref.signature) {
        try {
          signature = readSigOption(JSON.parse(ref.signature));
        } catch {
          signature = null;
        }
      }
      const made = await buyRedo(
        access,
        purchase.request,
        {
          mode: ref.mode === "n" ? "n" : "1",
          carrierAccountId: String(ref.account ?? ""),
          carrierCode: String(purchase.rate.carrierCode ?? ""),
          service: String(purchase.rate.service ?? ""),
        },
        // Ours, and the same for every try at this quote.
        purchase.quoteId,
        signature,
        fetchImpl,
      );
      // The money is spent. A label file we can't fetch is still at Redo, and its link is kept.
      const files: LabelFile[] = [];
      for (const [index, box] of made.boxes.entries()) {
        if (!box.labelUrl) continue;
        const file = await downloadRedoLabel(access, box.labelUrl, fetchImpl);
        if (file) files.push({ box: index + 1, ...file });
      }
      const boxes = made.boxes.map((box) => ({
        shipmentId: box.shipmentId,
        trackingCode: box.trackingNumber,
        labelUrl: box.labelUrl,
      }));
      return {
        source: "redo",
        shipmentId: boxes[0]?.shipmentId ?? "",
        kind: purchase.kind,
        trackingCode: boxes[0]?.trackingCode ?? "",
        labelUrl: boxes[0]?.labelUrl ?? null,
        boxes,
        carrier: String(purchase.rate.carrier ?? "Carrier"),
        service: made.service,
        name: String(purchase.rate.name ?? made.service),
        price: made.price,
        currency: made.currency,
        mode: "live",
        files,
      };
    },
    async lookUp() {
      throw new CannotLookUpError("redo");
    },
    refund: (access, shipmentIds) => voidRedo(access, shipmentIds, fetchImpl),
  };
}

export { LABEL_SOURCES } from "./types";

type Sources = { [K in LabelSourceKey]: LabelSource<SourceAccess[K]> };

/** Every place postage can be bought, by key. */
export function labelSources(fetchImpl: Fetch = fetch): Sources {
  return {
    easypost: easypostSource(fetchImpl),
    ups: upsSource(fetchImpl),
    redo: redoSource(fetchImpl),
  };
}

export const labelSource = <K extends LabelSourceKey>(key: K, fetchImpl: Fetch = fetch) =>
  labelSources(fetchImpl)[key];
