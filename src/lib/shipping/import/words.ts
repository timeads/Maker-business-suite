import type { ShippingImportFormat } from "./history";

/** What `import_shipping_history` hands back. */
export type ShippingImportCounts = {
  new: number;
  changed: number;
  same: number;
  /** Rows that found their order in the shop's records. */
  matched: number;
  /** Rows that were voided labels. */
  voided: number;
};

export const plural = (n: number, one: string, many = `${one}s`) =>
  `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

/** What a look (or a finished import) came to, in the words on the page. */
export function shippingCountLines(
  format: ShippingImportFormat,
  counts: ShippingImportCounts,
  done: boolean,
): string[] {
  const thing = format === "redo" ? "order" : "label";
  const lines: string[] = [];
  if (counts.new > 0) {
    lines.push(`${plural(counts.new, thing)} ${done ? "brought in" : "to bring in"}`);
  }
  if (counts.changed > 0) {
    lines.push(`${plural(counts.changed, thing)} already here ${done ? "updated" : "to update"}`);
  }
  if (counts.same > 0) {
    lines.push(`${plural(counts.same, thing)} already here as the file says`);
  }
  const total = counts.new + counts.changed + counts.same;
  if (total > 0) {
    lines.push(
      counts.matched === total
        ? "every one matched to an order from your shop"
        : `${plural(counts.matched, thing)} matched to an order from your shop`,
    );
  }
  if (counts.voided > 0) {
    lines.push(`${plural(counts.voided, "voided label")}, kept as undone`);
  }
  return lines;
}

export const SHIPPING_IMPORT_TITLES: Record<ShippingImportFormat, string> = {
  redo: "Redo's shipping export",
  helpdesk: "Labels from your earlier app",
};
