"use client";

import { useActionState, useState } from "react";
import { FormMessage } from "@/components/ui/form-message";
import { Label, Select } from "@/components/ui/input";
import { SaveButton } from "@/components/ui/save-button";
import type { SharedBy } from "@/lib/dashboard/balance";
import { saveBalanceSettings, type MoneySettingsState } from "../money-settings-actions";

/**
 * How spending read from the books is shared out on "Time and money against
 * revenue": which line's costs come from the Bookings budget, and for each
 * shared account whether it follows the hours or the floor space. Saves only
 * these two settings; the hours and floor space stay as they are.
 */
export function SpendingForm({
  slug,
  lines,
  bookingsLine,
  hasBookings,
  accounts,
  money,
}: {
  slug: string;
  lines: { id: string; name: string }[];
  bookingsLine: string | null;
  hasBookings: boolean;
  /** Shared accounts of the month, largest first, with what they hold. */
  accounts: { key: string; name: string; cents: number; by: SharedBy }[];
  money: Record<string, string>;
}) {
  const [state, action] = useActionState<MoneySettingsState, FormData>(
    saveBalanceSettings.bind(null, slug),
    {},
  );
  const [line, setLine] = useState(bookingsLine ?? "");
  const [by, setBy] = useState<Record<string, SharedBy>>(() =>
    Object.fromEntries(accounts.map((a) => [a.key, a.by])),
  );
  const body = {
    bookings_line: line || null,
    // Only the space ones need keeping: time is what an account follows by itself.
    shared_by: Object.fromEntries(Object.entries(by).filter(([, v]) => v === "space")),
  };

  return (
    <form action={action} className="flex flex-col gap-4">
      <input type="hidden" name="body" value={JSON.stringify(body)} />
      {hasBookings && (
        <div className="flex flex-col gap-1.5 sm:max-w-sm">
          <Label htmlFor="spend-bookings-line">Which line is your classes?</Label>
          <Select id="spend-bookings-line" value={line} onChange={(e) => setLine(e.target.value)}>
            <option value="">None: read every line from the books</option>
            {lines.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </Select>
          <p className="text-meta text-muted-foreground">
            That line&rsquo;s spending comes from your Bookings budget (teaching, materials and
            fixed costs), and anything in the books sorted to it is left out so nothing counts
            twice.
          </p>
        </div>
      )}
      {accounts.length > 0 && (
        <div className="flex flex-col gap-2">
          <p className="text-label font-semibold">How each shared account is shared out</p>
          <p className="text-meta text-muted-foreground">
            Pick floor space for costs of the place itself (rent, power, heat, equipment for the
            space). Everything else follows your hours. No percentages to guess.
          </p>
          <ul className="flex flex-col gap-2">
            {accounts.map((a) => (
              <li
                key={a.key}
                className="grid items-center gap-2 sm:grid-cols-[minmax(10rem,2fr)_7rem_minmax(10rem,1fr)]"
              >
                <Label htmlFor={`spend-${a.key}`} className="font-normal">
                  {a.name}
                </Label>
                <span className="text-meta text-muted-foreground tabular-nums sm:text-right">
                  {money[a.key]}
                </span>
                <Select
                  id={`spend-${a.key}`}
                  value={by[a.key] ?? "time"}
                  onChange={(e) => setBy((v) => ({ ...v, [a.key]: e.target.value as SharedBy }))}
                >
                  <option value="time">By your hours</option>
                  <option value="space">By floor space</option>
                </Select>
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <SaveButton pendingText="Saving…">Save how costs are shared</SaveButton>
        {state.error && <FormMessage>{state.error}</FormMessage>}
        {state.message && <FormMessage kind="success">{state.message}</FormMessage>}
      </div>
    </form>
  );
}
