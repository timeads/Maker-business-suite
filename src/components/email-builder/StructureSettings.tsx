"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowDown, ArrowUp, RotateCcw, Trash2 } from "lucide-react";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "./ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  FONTS,
  FONT_IDS,
  LAYOUT_NAMES,
  LAYOUT_SHARES,
  ROW_LAYOUTS,
  findRow,
  findSection,
  plainSectionStyles,
  type Align,
  type ColumnStyles,
  type FontId,
  type RowStyles,
  type SectionStyles,
  type VAlign,
} from "@/lib/design";
import { cn } from "@/lib/utils";
import { useBuilder } from "./context";
import { LayoutGlyph } from "./BlocksPanel";
import {
  BorderField,
  ColorField,
  Field,
  ImageField,
  NumberField,
  PaddingField,
  SelectField,
  ToggleField,
} from "./fields";
import { FOCUS_NAME } from "./shared";

/** The side panel for a selected row: how its columns are arranged, and moving or removing it. */
export function RowSettings({ id }: { id: string }) {
  const { doc, dispatch, select } = useBuilder();
  const found = findRow(doc, id);
  if (!found) return null;
  return (
    <div className="space-y-5 p-4">
      <div className="space-y-2">
        <span className="block text-xs font-medium">Columns</span>
        <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Columns">
          {ROW_LAYOUTS.map((layout) => (
            <button
              key={layout}
              type="button"
              role="radio"
              aria-checked={found.row.layout === layout}
              onClick={() => dispatch({ type: "setRowLayout", id, layout })}
              className={cn(
                "border-border flex h-9 items-center gap-2 rounded-md border px-2.5 text-xs",
                found.row.layout === layout
                  ? "border-ochre ring-ochre ring-1"
                  : "hover:border-foreground/50",
              )}
            >
              <LayoutGlyph layout={layout} />
              {LAYOUT_NAMES[layout]}
            </button>
          ))}
        </div>
        <p className="text-muted-foreground text-xs">
          With fewer columns, content from the ones removed moves into the last one kept.
        </p>
      </div>
      {found.row.columns.length > 1 && (
        <div className="space-y-1">
          <ToggleField
            label="Stack columns on mobile"
            checked={found.row.stackOnMobile}
            onChange={(stack) => dispatch({ type: "setRowStack", id, stack })}
          />
          <p className="text-muted-foreground text-xs">
            On: on a phone the columns go one under another. Off: they stay side by side, which
            suits small things like icons.
          </p>
        </div>
      )}
      <RowLook id={id} />
      <div className="flex gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="flex-1"
          onClick={() => dispatch({ type: "moveRow", id, by: -1 })}
        >
          <ArrowUp className="h-3.5 w-3.5" /> Move up
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="flex-1"
          onClick={() => dispatch({ type: "moveRow", id, by: 1 })}
        >
          <ArrowDown className="h-3.5 w-3.5" /> Move down
        </Button>
      </div>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="text-brick w-full"
        onClick={() => {
          dispatch({ type: "deleteRow", id });
          select(null);
        }}
      >
        <Trash2 className="h-3.5 w-3.5" /> Delete this row and what is in it
      </Button>
    </div>
  );
}

const ALIGN_CHOICES: { value: Align; label: string }[] = [
  { value: "left", label: "Left" },
  { value: "center", label: "Center" },
  { value: "right", label: "Right" },
];
const VALIGN_CHOICES: { value: VAlign; label: string }[] = [
  { value: "top", label: "Top" },
  { value: "middle", label: "Middle" },
  { value: "bottom", label: "Bottom" },
];

/** A row's own look: its columns' widths and lining up, and the row as a card. */
function RowLook({ id }: { id: string }) {
  const { doc, dispatch } = useBuilder();
  const found = findRow(doc, id);
  if (!found) return null;
  const { row } = found;
  const st = row.styles ?? {};
  const set = (patch: Partial<RowStyles>) => dispatch({ type: "setRowStyles", id, patch });
  const several = row.columns.length > 1;
  const shares = LAYOUT_SHARES[row.layout];
  const total = shares.reduce((a, b) => a + b, 0);
  const evenWidths = shares.map((x) => Math.round((x * 100) / total));
  const widths = st.widths ?? evenWidths;
  const used = widths.reduce((a, b) => a + b, 0);
  return (
    <Accordion
      type="single"
      collapsible
      defaultValue={st.widths ? "layout" : st.background ? "card" : undefined}
    >
      {several && (
        <AccordionItem value="layout">
          <AccordionTrigger className="py-3 text-sm">Column widths and lining up</AccordionTrigger>
          <AccordionContent className="space-y-4">
            <ToggleField
              label="Set the widths myself"
              checked={!!st.widths}
              onChange={(on) => set({ widths: on ? evenWidths : undefined, align: undefined })}
            />
            {st.widths && (
              <>
                <div className="grid grid-cols-3 gap-2">
                  {widths.map((w, i) => (
                    <NumberField
                      key={i}
                      label={`Column ${i + 1}`}
                      unit="%"
                      value={w}
                      min={5}
                      max={100}
                      onChange={(n) => {
                        const next = widths.map((x, j) => (j === i ? n : x));
                        const other = next.reduce((a, b) => a + b, 0) - n;
                        next[i] = Math.max(5, Math.min(n, 100 - other));
                        set({ widths: next });
                      }}
                    />
                  ))}
                </div>
                <p className="text-muted-foreground text-xs">
                  {used < 100
                    ? `The columns take ${used}% of the row. The rest stays empty.`
                    : "The columns fill the row."}
                </p>
                {used < 100 && (
                  <SelectField
                    label="Where the columns sit"
                    value={st.align ?? "left"}
                    options={ALIGN_CHOICES}
                    onChange={(align) => set({ align: align === "left" ? undefined : align })}
                  />
                )}
              </>
            )}
            <SelectField
              label="Line the columns up at the"
              value={st.valign ?? "top"}
              options={VALIGN_CHOICES}
              onChange={(valign) => set({ valign: valign === "top" ? undefined : valign })}
            />
            <NumberField
              label="Space between columns"
              value={st.gap ?? 0}
              min={0}
              max={60}
              onChange={(gap) => set({ gap: gap || undefined })}
            />
          </AccordionContent>
        </AccordionItem>
      )}
      <AccordionItem value="card">
        <AccordionTrigger className="py-3 text-sm">Make this row a card</AccordionTrigger>
        <AccordionContent className="space-y-4">
          <ColorField
            label="Card color"
            brand={doc.brand}
            value={st.background}
            onChange={(background) => set({ background })}
            onClear={() => set({ background: undefined })}
          />
          <BorderField
            value={st.border ?? { style: "none", color: "#d9d5d0", width: 1 }}
            brand={doc.brand}
            onChange={(border) => set({ border: border.style === "none" ? undefined : border })}
          />
          <NumberField
            label="Rounded corners"
            value={st.radius ?? 0}
            min={0}
            max={40}
            onChange={(radius) => set({ radius: radius || undefined })}
          />
          <PaddingField
            label="Space inside the card"
            value={st.padding ?? { top: 0, right: 0, bottom: 0, left: 0 }}
            onChange={(padding) =>
              set({
                padding:
                  padding.top || padding.right || padding.bottom || padding.left
                    ? padding
                    : undefined,
              })
            }
          />
          <PaddingField
            label="Space around the card"
            value={st.margin ?? { top: 0, right: 0, bottom: 0, left: 0 }}
            onChange={(margin) =>
              set({
                margin:
                  margin.top || margin.right || margin.bottom || margin.left ? margin : undefined,
              })
            }
          />
        </AccordionContent>
      </AccordionItem>
      <AccordionItem value="columns">
        <AccordionTrigger className="py-3 text-sm">
          {several ? "A color box for a column" : "A color box for the column"}
        </AccordionTrigger>
        <AccordionContent className="space-y-5">
          <p className="text-muted-foreground text-tiny">
            A box of color around what is in a column, as tall as what is in it. Good for a date
            tile or a badge beside words.
          </p>
          {row.columns.map((column, i) => {
            const c = column.styles ?? {};
            const setC = (patch: Partial<ColumnStyles>) =>
              dispatch({ type: "setColumnStyles", id: column.id, patch });
            return (
              <div key={column.id} className="space-y-2">
                <ColorField
                  label={several ? `Column ${i + 1}` : "Box color"}
                  brand={doc.brand}
                  value={c.background}
                  onChange={(background) => setC({ background })}
                  onClear={() =>
                    setC({ background: undefined, radius: undefined, padding: undefined })
                  }
                />
                {c.background && (
                  <div className="grid grid-cols-2 gap-2">
                    <NumberField
                      label="Corners"
                      value={c.radius ?? 0}
                      min={0}
                      max={40}
                      onChange={(radius) => setC({ radius })}
                    />
                    <NumberField
                      label="Space inside"
                      value={c.padding ?? 0}
                      min={0}
                      max={40}
                      onChange={(padding) => setC({ padding })}
                    />
                  </div>
                )}
              </div>
            );
          })}
        </AccordionContent>
      </AccordionItem>
    </Accordion>
  );
}

const FONT_CHOICES: { value: FontId | ""; label: string }[] = [
  { value: "", label: "Same as the email" },
  ...FONT_IDS.map((f) => ({ value: f as FontId, label: FONTS[f].label })),
];

/** The side panel for a selected section: its name, and how it looks where it differs from the rest of the email. */
export function SectionSettings({ id }: { id: string }) {
  const { doc, dispatch } = useBuilder();
  const section = findSection(doc, id);
  // The name box keeps what is typed, so it can be emptied on the way to a new name.
  const [name, setName] = useState(section?.name ?? "");
  const nameBox = useRef<HTMLInputElement>(null);
  useEffect(() => {
    // Rename in the section's menu asks for this box.
    const focus = () => nameBox.current?.select();
    window.addEventListener(FOCUS_NAME, focus);
    return () => window.removeEventListener(FOCUS_NAME, focus);
  }, []);
  if (!section) return null;
  const s = section.styles;
  const set = (patch: Partial<SectionStyles>) =>
    dispatch({ type: "updateSectionStyles", id, patch });
  const styled = JSON.stringify(s) !== JSON.stringify(plainSectionStyles());
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        <Field label="Section name" hint="Only you see this name. It is not in the email.">
          <Input
            ref={nameBox}
            className="h-9"
            value={name}
            maxLength={40}
            onChange={(e) => {
              setName(e.target.value);
              dispatch({ type: "renameSection", id, name: e.target.value });
            }}
          />
        </Field>
        <h3 className="mt-5 text-xs font-bold">Styles</h3>
        <Accordion type="single" collapsible defaultValue="content" className="mt-1">
          <AccordionItem value="content">
            <AccordionTrigger className="py-3 text-sm">Background color</AccordionTrigger>
            <AccordionContent className="space-y-4">
              <p className="text-muted-foreground text-[11px]">
                The color behind this section&apos;s headings, text and pictures.
              </p>
              <ColorField
                label="Content color"
                brand={doc.brand}
                value={s.contentBg}
                onChange={(contentBg) => set({ contentBg })}
                onClear={() => set({ contentBg: undefined })}
              />
            </AccordionContent>
          </AccordionItem>
          <AccordionItem value="band">
            <AccordionTrigger className="py-3 text-sm">Color outside the email</AccordionTrigger>
            <AccordionContent className="space-y-4">
              <p className="text-muted-foreground text-[11px]">
                The band across the whole width, beside the email, behind this section.
              </p>
              <ColorField
                label="Section color"
                brand={doc.brand}
                value={s.background}
                onChange={(background) => set({ background })}
                onClear={() => set({ background: undefined })}
              />
              <ImageField
                label="Section picture"
                value={s.image ?? ""}
                onChange={(image) => set({ image: image || undefined })}
                hint="Many email programs leave background pictures out, so choose a color as well."
              />
            </AccordionContent>
          </AccordionItem>
          <AccordionItem value="text">
            <AccordionTrigger className="py-3 text-sm">Text</AccordionTrigger>
            <AccordionContent className="space-y-4">
              <ColorField
                label="Text color"
                brand={doc.brand}
                value={s.textColor}
                onChange={(textColor) => set({ textColor })}
                onClear={() => set({ textColor: undefined })}
              />
              <SelectField
                label="Font"
                value={s.font ?? ""}
                options={FONT_CHOICES}
                onChange={(font) => set({ font: font || undefined })}
              />
            </AccordionContent>
          </AccordionItem>
          <AccordionItem value="link">
            <AccordionTrigger className="py-3 text-sm">Link</AccordionTrigger>
            <AccordionContent>
              <ColorField
                label="Link color"
                brand={doc.brand}
                value={s.linkColor}
                onChange={(linkColor) => set({ linkColor })}
                onClear={() => set({ linkColor: undefined })}
              />
            </AccordionContent>
          </AccordionItem>
          <AccordionItem value="padding">
            <AccordionTrigger className="py-3 text-sm">Padding</AccordionTrigger>
            <AccordionContent>
              <PaddingField
                label="Space inside the section"
                value={s.padding}
                onChange={(padding) => set({ padding })}
              />
            </AccordionContent>
          </AccordionItem>
          <AccordionItem value="border">
            <AccordionTrigger className="py-3 text-sm">Border</AccordionTrigger>
            <AccordionContent>
              <BorderField
                value={s.border}
                brand={doc.brand}
                onChange={(border) => set({ border })}
              />
            </AccordionContent>
          </AccordionItem>
        </Accordion>
      </div>
      <div className="border-border border-t p-3">
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="w-full"
          disabled={!styled}
          onClick={() => dispatch({ type: "clearSectionStyles", id })}
          title="Go back to the email's own styles for this section"
        >
          <RotateCcw className="h-3.5 w-3.5" /> Clear styles
        </Button>
      </div>
    </div>
  );
}
