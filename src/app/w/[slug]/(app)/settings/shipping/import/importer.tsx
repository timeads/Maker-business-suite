"use client";

import { useRef, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { CardSubheading } from "@/components/ui/card";
import { FormMessage } from "@/components/ui/form-message";
import { Label } from "@/components/ui/input";
import { MAX_SHIPPING_IMPORT_BYTES } from "@/lib/shipping/import/history";
import { SHIPPING_IMPORT_TITLES, plural, shippingCountLines } from "@/lib/shipping/import/words";
import { lookAtShippingImport, runShippingImport, type ShippingImportState } from "./actions";

/**
 * Pick a file, look at what it would do, then bring it in. Which kind of file
 * it is (Redo's export or the earlier app's labels) is read from its
 * headings. The file is read here in the browser and sent as text with each
 * step; it isn't kept anywhere.
 */
export function ShippingImporter({ slug }: { slug: string }) {
  const [file, setFile] = useState<{ name: string; text: string } | null>(null);
  const [state, setState] = useState<ShippingImportState>({});
  const [key, setKey] = useState("");
  const [busy, start] = useTransition();
  const input = useRef<HTMLInputElement>(null);

  const reset = () => {
    setFile(null);
    setState({});
    if (input.current) input.current.value = "";
  };

  const choose = async (picked: File | undefined) => {
    setState({});
    setFile(null);
    if (!picked) return;
    if (picked.size > MAX_SHIPPING_IMPORT_BYTES) {
      setState({
        error: `That file is bigger than ${MAX_SHIPPING_IMPORT_BYTES / 1_000_000} MB. Split it into smaller files and bring them in one at a time.`,
      });
      return;
    }
    const text = await picked.text();
    setFile({ name: picked.name, text });
    // A fresh key for this look: pressing "Bring these in" twice sends the same one.
    setKey(crypto.randomUUID());
    start(async () => setState(await lookAtShippingImport(slug, picked.name, text)));
  };

  const look = state.look;
  const done = state.done;
  const worthIt = look ? look.counts.new + look.counts.changed > 0 : false;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="shipping-import-file">The file (CSV)</Label>
        <input
          ref={input}
          id="shipping-import-file"
          type="file"
          accept=".csv,text/csv,text/plain"
          disabled={busy}
          onChange={(event) => void choose(event.target.files?.[0])}
          className="border-input bg-card file:bg-secondary file:text-secondary-foreground h-9 w-full max-w-md rounded-md border text-sm file:mr-3 file:h-full file:border-0 file:px-3 file:text-sm"
        />
      </div>

      {busy && !done && (
        <p className="text-muted-foreground text-sm" role="status">
          {look ? "Bringing it in…" : "Reading the file…"}
        </p>
      )}
      <FormMessage>{state.error}</FormMessage>

      {done && (
        <FormMessage kind="success">
          {done.repeated
            ? `“${done.fileName}” was already brought in by your first press: `
            : `“${done.fileName}” is in: `}
          {shippingCountLines(done.format, done.counts, true).join("; ")}.
        </FormMessage>
      )}

      {look && !done && (
        <div className="border-border flex flex-col gap-3 rounded-lg border p-4">
          {state.moved && (
            <FormMessage>
              Your records changed since you looked, so nothing was brought in. Here is what the
              file would do now.
            </FormMessage>
          )}
          <p className="text-sm font-semibold">
            “{look.fileName}” is {SHIPPING_IMPORT_TITLES[look.format].toLowerCase()}:{" "}
            {plural(look.read, "row")} read
            {look.problemCount > 0 ? `, ${plural(look.problemCount, "row")} left out` : ""}.
          </p>
          <ul className="flex list-disc flex-col gap-1 pl-5 text-sm">
            {shippingCountLines(look.format, look.counts, false).map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
          {look.notes.map((note) => (
            <p key={note} className="text-muted-foreground font-read text-sm">
              {note}
            </p>
          ))}
          {look.problemCount > 0 && (
            <div className="flex flex-col gap-1.5">
              <CardSubheading>Left out, and why</CardSubheading>
              <ul className="bg-sunken max-h-64 overflow-y-auto rounded-md p-3 text-sm">
                {look.problems.map((problem, index) => (
                  <li key={index} className="py-0.5">
                    <span className="text-muted-foreground tabular-nums">Line {problem.line}:</span>{" "}
                    <span className="font-read">{problem.reason}</span>
                  </li>
                ))}
                {look.problemCount > look.problems.length && (
                  <li className="text-muted-foreground py-0.5">
                    …and {plural(look.problemCount - look.problems.length, "more row")}.
                  </li>
                )}
              </ul>
              <p className="text-muted-foreground text-meta">
                You can fix those rows and bring the file in again later: what&apos;s already in
                won&apos;t be added twice.
              </p>
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              disabled={busy || !file || !worthIt}
              onClick={() => {
                if (!file) return;
                start(async () =>
                  setState(await runShippingImport(slug, file.name, file.text, key, look.seen)),
                );
              }}
            >
              {busy ? "Bringing it in…" : "Bring these in"}
            </Button>
            <Button type="button" variant="ghost" disabled={busy} onClick={reset}>
              Choose another file
            </Button>
          </div>
        </div>
      )}
      {done && (
        <div>
          <Button type="button" variant="outline" onClick={reset}>
            Bring in another file
          </Button>
        </div>
      )}
    </div>
  );
}
