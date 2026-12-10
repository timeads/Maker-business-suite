import { describe, expect, it } from "vitest";
import {
  defaultDoc,
  newBlock,
  newRow,
  newSection,
  rowLayout,
  type ButtonBlock,
  type EmailDoc,
  type Row,
} from "./email-doc";
import { renderDocHtml } from "./email-doc-html";
import { normalizeDoc } from "./email-doc-read";
import { reduceDoc } from "./email-doc-reduce";

const para = (html: string) => {
  const b = newBlock("paragraph", "ttw");
  return b.type === "paragraph" ? { ...b, html } : b;
};

function withRow(row: Row): EmailDoc {
  const doc = defaultDoc("ttw");
  return { ...doc, sections: [newSection("Cards", [row])] };
}

function card(): Row {
  const row = newRow("3", []);
  row.columns[0].blocks = [para("DEC")];
  row.columns[1].blocks = [para("Intro to tufting")];
  row.columns[2].blocks = [para("Reserve")];
  row.columns[0].styles = { background: "#1f2a44", radius: 10, padding: 8 };
  row.stackOnMobile = false;
  row.styles = {
    widths: [12, 60, 18],
    valign: "middle",
    gap: 16,
    background: "#f2eeeb",
    border: { style: "solid", width: 1, color: "#e3dbd2" },
    radius: 16,
    padding: { top: 16, right: 16, bottom: 16, left: 16 },
    margin: { top: 12, right: 0, bottom: 0, left: 0 },
  };
  return row;
}

describe("rows with a look of their own", () => {
  it("keep their widths, lining up and card look through tidying", () => {
    const doc = normalizeDoc(withRow(card()));
    const row = doc.sections[0].rows[0];
    expect(row.styles).toEqual(card().styles);
    expect(row.columns[0].styles).toEqual({ background: "#1f2a44", radius: 10, padding: 8 });
    expect(row.columns[1].styles).toBeUndefined();
  });

  it("drop widths that don't fit the columns or add up past the row", () => {
    const bad = card();
    bad.styles = { ...bad.styles, widths: [50, 50, 50], align: "right" };
    const row = normalizeDoc(withRow(bad)).sections[0].rows[0];
    expect(row.styles?.widths).toBeUndefined();
    // Where the columns sit only means something with widths of their own.
    expect(row.styles?.align).toBeUndefined();
    const short = card();
    short.styles = { widths: [40, 40] };
    expect(normalizeDoc(withRow(short)).sections[0].rows[0].styles).toBeUndefined();
  });

  it("keep only safe colors and bounded sizes", () => {
    const odd = card();
    odd.styles = {
      background: "red; background:url(x)",
      radius: 999,
      gap: 500,
      padding: { top: 500, right: -4, bottom: 0, left: 0 },
    } as never;
    odd.columns[0].styles = { background: "javascript:1", radius: 9 } as never;
    const row = normalizeDoc(withRow(odd)).sections[0].rows[0];
    expect(row.styles).toEqual({
      gap: 60,
      radius: 40,
      padding: { top: 80, right: 0, bottom: 0, left: 0 },
    });
    expect(row.columns[0].styles).toBeUndefined();
  });

  it("leave a plain row with no look at all", () => {
    const doc = normalizeDoc(withRow(newRow("2", [para("Hello")])));
    expect("styles" in doc.sections[0].rows[0]).toBe(false);
  });

  it("share the width as set, with the room left over where the row says", () => {
    const row = newRow("2", []);
    row.styles = { widths: [30, 30], gap: 20, align: "right" };
    const look = rowLayout(row, 600);
    expect(look.widths).toEqual([174, 174]);
    expect(look.before + look.after).toBe(600 - 20 - 348);
    expect(look.after).toBe(0);
  });

  it("are written out as a card of tables, lined up, with the tile's own box", () => {
    const html = renderDocHtml(withRow(card()));
    expect(html).toContain('valign="middle"');
    expect(html).toContain(
      "border:1px solid #e3dbd2;border-radius:16px;padding:16px 16px 16px 16px;",
    );
    expect(html).toContain("background:#1f2a44;border-radius:10px;padding:8px;");
    expect(html).toContain('style="padding:12px 0px 0px 0px;"');
    // Kept side by side on a phone: no stacking class on its columns.
    expect(html).not.toMatch(/class="eb-col[^"]*" width="\d+" valign="middle"/);
  });

  it("stack on a phone with the gap kept between, when told to", () => {
    const row = card();
    row.stackOnMobile = true;
    const html = renderDocHtml(withRow(row));
    expect(html).toMatch(/class="[^"]*eb-col/);
    expect(html).toContain("padding-top:16px!important;");
  });

  it("are changed through the reducer, a look cleared when emptied", () => {
    let doc = withRow(newRow("2", [para("A")]));
    const id = doc.sections[0].rows[0].id;
    doc = reduceDoc(doc, {
      type: "setRowStyles",
      id,
      patch: { widths: [30, 40], valign: "middle" },
    });
    expect(doc.sections[0].rows[0].styles).toEqual({ widths: [30, 40], valign: "middle" });
    // A new layout starts from its own shares.
    doc = reduceDoc(doc, { type: "setRowLayout", id, layout: "3" });
    expect(doc.sections[0].rows[0].styles).toEqual({ valign: "middle" });
    doc = reduceDoc(doc, { type: "setRowStyles", id, patch: { valign: undefined } });
    expect("styles" in doc.sections[0].rows[0]).toBe(false);
    const colId = doc.sections[0].rows[0].columns[0].id;
    doc = reduceDoc(doc, { type: "setColumnStyles", id: colId, patch: { background: "#123456" } });
    expect(doc.sections[0].rows[0].columns[0].styles).toEqual({ background: "#123456" });
  });
});

describe("a button's own outline", () => {
  it("is kept when sensible and drawn around the button", () => {
    const b = newBlock("button", "ttw") as ButtonBlock;
    const button: ButtonBlock = {
      ...b,
      label: "Open studio hours",
      url: "https://studio.example/open",
      outline: { width: 2, color: "#1c1c1c" },
    };
    const doc = normalizeDoc(withRow(newRow("1", [button])));
    const kept = doc.sections[0].rows[0].columns[0].blocks[0] as ButtonBlock;
    expect(kept.outline).toEqual({ width: 2, color: "#1c1c1c" });
    expect(renderDocHtml(doc)).toContain("border:2px solid #1c1c1c;");
    const odd = normalizeDoc(
      withRow(newRow("1", [{ ...button, outline: { width: 3, color: "nope" } }])),
    ).sections[0].rows[0].columns[0].blocks[0] as ButtonBlock;
    expect(odd.outline).toBeUndefined();
  });
});
