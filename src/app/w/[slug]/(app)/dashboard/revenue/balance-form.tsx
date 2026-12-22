"use client";

import { useActionState, useState } from "react";
import { FormMessage } from "@/components/ui/form-message";
import { Input, Label } from "@/components/ui/input";
import { SaveButton } from "@/components/ui/save-button";
import type { BalanceSettings } from "@/lib/dashboard/balance";
import { toCents } from "@/lib/dashboard/lines";
import { saveBalanceSettings, type MoneySettingsState } from "../money-settings-actions";

/**
 * The snapshot behind "Time and money against revenue": for one stretch the
 * person kept track of, the hours and money that went into each line. Typed
 * in once; owners and admins only.
 */
export function BalanceForm({
  slug,
  lines,
  saved,
}: {
  slug: string;
  lines: { id: string; name: string }[];
  saved: BalanceSettings;
}) {
  const [state, action] = useActionState<MoneySettingsState, FormData>(
    saveBalanceSettings.bind(null, slug),
    {},
  );
  const [tracked, setTracked] = useState(saved.tracked);
  const [days, setDays] = useState(String(saved.days));
  const [note, setNote] = useState(saved.note);
  const [hours, setHours] = useState<Record<string, string>>(() =>
    Object.fromEntries(lines.map((l) => [l.id, saved.hours[l.id]?.toString() ?? ""])),
  );
  const [spend, setSpend] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      lines.map((l) => [
        l.id,
        saved.spend_cents[l.id] !== undefined ? (saved.spend_cents[l.id] / 100).toFixed(2) : "",
      ]),
    ),
  );

  const number = (raw: string) => (raw.trim() === "" ? 0 : Number(raw.replace(/[,\s]/g, "")));
  const body = {
    tracked,
    days: days.trim() === "" ? 30 : Number(days),
    note,
    hours: Object.fromEntries(lines.map((l) => [l.id, number(hours[l.id] ?? "")])),
    spend_cents: Object.fromEntries(
      lines.map((l) => [l.id, toCents((spend[l.id] ?? "").replace(/[,$\s]/g, ""))]),
    ),
  };

  return (
    <form action={action} className="flex flex-col gap-4">
      <input type="hidden" name="body" value={JSON.stringify(body)} />
      <div className="grid gap-4 sm:grid-cols-[2fr_1fr]">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="balance-tracked">What stretch you kept track of</Label>
          <Input
            id="balance-tracked"
            value={tracked}
            maxLength={60}
            placeholder="May 2026"
            onChange={(e) => setTracked(e.target.value)}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="balance-days">How many days</Label>
          <Input
            id="balance-days"
            inputMode="numeric"
            value={days}
            onChange={(e) => setDays(e.target.value)}
          />
        </div>
      </div>
      <div className="grid gap-x-4 gap-y-3 sm:grid-cols-[minmax(8rem,1fr)_1fr_1fr]">
        <span className="text-label text-muted-foreground hidden sm:block">Line</span>
        <span className="text-label text-muted-foreground hidden sm:block">Hours worked</span>
        <span className="text-label text-muted-foreground hidden sm:block">Money spent</span>
        {lines.map((line) => (
          <div key={line.id} className="contents">
            <span className="self-center text-sm font-medium">{line.name}</span>
            <div className="flex flex-col gap-1">
              <Label htmlFor={`balance-hours-${line.id}`} className="sm:sr-only">
                {line.name}: hours worked
              </Label>
              <Input
                id={`balance-hours-${line.id}`}
                inputMode="decimal"
                value={hours[line.id] ?? ""}
                placeholder="0"
                onChange={(e) => setHours((h) => ({ ...h, [line.id]: e.target.value }))}
              />
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor={`balance-spend-${line.id}`} className="sm:sr-only">
                {line.name}: money spent
              </Label>
              <Input
                id={`balance-spend-${line.id}`}
                inputMode="decimal"
                value={spend[line.id] ?? ""}
                placeholder="0.00"
                onChange={(e) => setSpend((s) => ({ ...s, [line.id]: e.target.value }))}
              />
            </div>
          </div>
        ))}
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="balance-note">A note for later (optional)</Label>
        <Input
          id="balance-note"
          value={note}
          maxLength={500}
          placeholder="Rent for the warehouse counted mostly under custom work…"
          onChange={(e) => setNote(e.target.value)}
        />
      </div>
      <p className="text-meta text-muted-foreground">
        Rough figures are fine: put rent, help and supplies under the line they mostly go to. Leave
        a column empty to compare only the other one.
      </p>
      <SaveButton pendingText="Saving…" className="w-fit">
        Save these figures
      </SaveButton>
      {state.error && <FormMessage>{state.error}</FormMessage>}
      {state.message && <FormMessage kind="success">{state.message}</FormMessage>}
    </form>
  );
}
