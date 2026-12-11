"use client";

import { useActionState, useState } from "react";
import { FormMessage } from "@/components/ui/form-message";
import { Label } from "@/components/ui/input";
import { SubmitButton } from "@/components/ui/submit-button";
import { SaveButton } from "@/components/ui/save-button";
import {
  runMonthNow,
  saveStyleNotes,
  suggestNotesFromEdits,
  type MonthState,
} from "./month-actions";

const textarea =
  "border-input bg-card placeholder:text-muted-foreground focus-visible:border-foreground focus-visible:ring-foreground/15 font-read w-full rounded-sm border px-[11px] py-2 text-sm outline-none focus-visible:ring-2";

function Result({ state }: { state: MonthState }) {
  return (
    <>
      <FormMessage>{state.error}</FormMessage>
      <FormMessage kind="success">{state.message}</FormMessage>
    </>
  );
}

/** "Run it now" for one brand's coming month. */
export function RunNowForm({
  slug,
  brands,
  label = "Run it now",
  filled = false,
}: {
  slug: string;
  brands: { id: string; name: string }[];
  label?: string;
  /** The screen's one filled button. */
  filled?: boolean;
}) {
  const [state, action] = useActionState(runMonthNow.bind(null, slug), {});
  return (
    <form action={action} className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        {brands.length > 1 && (
          <select
            name="brand_id"
            aria-label="Brand"
            className="border-input bg-card h-8 rounded-sm border px-2 text-sm"
          >
            {brands.map((brand) => (
              <option key={brand.id} value={brand.id}>
                {brand.name}
              </option>
            ))}
          </select>
        )}
        {brands.length === 1 && <input type="hidden" name="brand_id" value={brands[0].id} />}
        <SubmitButton variant={filled ? "default" : "outline"} pendingText="Starting…">
          {label}
        </SubmitButton>
      </div>
      <Result state={state} />
    </form>
  );
}

/**
 * A brand's style notes. "Suggest notes from my edits" only fills the box;
 * the notes are kept when a person presses Save.
 */
export function StyleNotesForm({
  slug,
  brandId,
  notes,
  canSuggest,
}: {
  slug: string;
  brandId: string;
  notes: string;
  canSuggest: boolean;
}) {
  const [text, setText] = useState(notes);
  const [saved, save] = useActionState(saveStyleNotes.bind(null, slug), {});
  const [suggested, suggest] = useActionState(suggestNotesFromEdits.bind(null, slug), {});
  // A new suggestion fills the box (adjusting state while rendering, as React suggests).
  const [seen, setSeen] = useState(suggested);
  if (suggested !== seen) {
    setSeen(suggested);
    if (suggested.notes !== undefined) setText(suggested.notes);
  }
  return (
    <div className="flex flex-col gap-3">
      <form id="style-notes" action={save} className="flex flex-col gap-3">
        <input type="hidden" name="brand_id" value={brandId} />
        <Label htmlFor="style-notes-text">Style notes</Label>
        <textarea
          id="style-notes-text"
          name="notes"
          rows={10}
          maxLength={4000}
          value={text}
          onChange={(event) => setText(event.target.value)}
          placeholder={
            "- Open with the piece itself, not a greeting\n- Say the size of a rug when we know it\n- Three hashtags at most, at the end"
          }
          className={textarea}
        />
        <p className="text-muted-foreground text-xs">
          One note per line. Claude reads these before every draft for this brand.
        </p>
        <Result state={saved} />
      </form>
      <Result state={suggested} />
      <div className="flex flex-wrap gap-2">
        <SaveButton form="style-notes" pendingText="Saving…">
          Save notes
        </SaveButton>
        {canSuggest && (
          <form action={suggest}>
            <input type="hidden" name="brand_id" value={brandId} />
            <input type="hidden" name="notes" value={text} />
            <SubmitButton variant="outline" pendingText="Reading your edits…">
              Suggest notes from my edits
            </SubmitButton>
          </form>
        )}
      </div>
    </div>
  );
}
