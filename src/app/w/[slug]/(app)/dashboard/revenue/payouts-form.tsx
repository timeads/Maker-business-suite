"use client";

import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { FormMessage } from "@/components/ui/form-message";
import { Input, Label, Select } from "@/components/ui/input";
import { formatMoney } from "@/lib/dashboard/format";
import { payoutRevenueCents, readPayoutsFile, type PayoutRow } from "@/lib/dashboard/payouts";
import { addPayouts, removePayouts, type PayoutActionState } from "./actions";

/**
 * "Add payouts from another shop": the payouts export of a shop that isn't
 * connected, read here in the browser (only its rows are sent, the file is
 * never kept), named and put on one line. The same file again adds nothing.
 */
export function PayoutsForm({
  slug,
  lines,
  currency,
  sources,
  defaultLine,
}: {
  slug: string;
  lines: { id: string; name: string }[];
  currency: string;
  sources: string[];
  defaultLine: string;
}) {
  const [source, setSource] = useState(sources[0] ?? "");
  const [line, setLine] = useState(defaultLine);
  const [rows, setRows] = useState<PayoutRow[] | null>(null);
  const [notes, setNotes] = useState<string[]>([]);
  const [state, setState] = useState<PayoutActionState>({});
  const [pending, start] = useTransition();

  async function choose(file: File | undefined) {
    setState({});
    setRows(null);
    setNotes([]);
    if (!file) return;
    if (file.size > 2_000_000) {
      setState({ error: "That file is bigger than a payouts export should be." });
      return;
    }
    const read = readPayoutsFile(await file.text());
    if (!read.ok) {
      setState({ error: read.error });
      return;
    }
    setRows(read.rows);
    setNotes([
      ...(read.skipped > 0
        ? [
            `${read.skipped} payout${read.skipped === 1 ? " isn't" : "s aren't"} paid yet, so left out.`,
          ]
        : []),
      ...read.problems,
    ]);
  }

  const total = (rows ?? []).reduce((sum, r) => sum + payoutRevenueCents(r), 0);
  const money = (cents: number) => formatMoney(cents / 100, currency);

  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="payout-source">The other shop&apos;s name</Label>
          <Input
            id="payout-source"
            value={source}
            maxLength={60}
            list="payout-sources"
            onChange={(e) => setSource(e.target.value)}
          />
          <datalist id="payout-sources">
            {sources.map((s) => (
              <option key={s} value={s} />
            ))}
          </datalist>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="payout-line">Counts as</Label>
          <Select id="payout-line" value={line} onChange={(e) => setLine(e.target.value)}>
            {lines.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </Select>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="payout-file">Payouts export (CSV)</Label>
          <input
            id="payout-file"
            type="file"
            accept=".csv,text/csv,text/plain"
            disabled={pending}
            onChange={(event) => void choose(event.target.files?.[0])}
            className="border-input bg-card file:bg-secondary file:text-secondary-foreground h-9 rounded-full border text-sm file:mr-3 file:h-full file:border-0 file:px-3 file:text-sm"
          />
        </div>
      </div>
      {rows && (
        <p className="text-body">
          {rows.length} paid payout{rows.length === 1 ? "" : "s"}
          {rows.length > 0 ? `, ${rows[0].day} to ${rows.at(-1)?.day}` : ""}: {money(total)} in
          sales less refunds, before fees.
        </p>
      )}
      {notes.map((n) => (
        <p key={n} className="text-meta text-muted-foreground">
          {n}
        </p>
      ))}
      <FormMessage>{state.error}</FormMessage>
      <FormMessage kind="success">{state.message}</FormMessage>
      <div>
        <Button
          variant="outline"
          disabled={pending || !rows || rows.length === 0 || source.trim() === ""}
          onClick={() =>
            start(async () => {
              const result = await addPayouts(slug, { source, line, rows });
              setState(result);
              if (!result.error) setRows(null);
            })
          }
        >
          {pending ? "Adding…" : "Add these payouts"}
        </Button>
      </div>
    </div>
  );
}

/** Takes one payout, or all of one shop's, away. */
export function RemovePayouts({
  slug,
  ids,
  label,
}: {
  slug: string;
  ids: string[];
  label: string;
}) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | undefined>();
  return (
    <span className="inline-flex items-center gap-2">
      <Button
        variant="ghost"
        size="sm"
        disabled={pending}
        onClick={() => {
          if (!window.confirm(`${label}?`)) return;
          start(async () => setError((await removePayouts(slug, ids)).error));
        }}
      >
        {pending ? "Taking away…" : label}
      </Button>
      {error && <span className="text-meta text-brick">{error}</span>}
    </span>
  );
}
