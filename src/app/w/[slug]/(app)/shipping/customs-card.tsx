"use client";

import Link from "next/link";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Label, Select } from "@/components/ui/input";
import {
  CONTENTS,
  CONTENTS_NAMES,
  parseDollars,
  type Contents,
  type CustomsEdit,
  type CustomsRow,
} from "@/lib/shipping/customs";

/** The customs form as it stands on the screen. */
export type CustomsForm = { contents: Contents; explanation: string; rows: CustomsRow[] };

/** What the screen sends with a rate request. The server checks every field against the order. */
export const customsEdit = (form: CustomsForm): CustomsEdit => ({
  contents: form.contents,
  ...(form.contents === "other" ? { explanation: form.explanation } : {}),
  lines: form.rows.map((row) => ({
    line_id: row.line_id,
    description: row.description,
    value: row.value,
    hs_code: row.hs_code,
    origin: row.origin,
  })),
});

/**
 * The customs form for a parcel going abroad, on the order's label screen.
 * Filled in from the shop's prices, each product's tariff code and country
 * of origin, and the workspace's customs settings; anything here can be
 * changed before rates are asked for. Quantities are the order's own.
 */
export function CustomsCard({
  form,
  onChange,
  signer,
  nonDelivery,
  country,
  settingsHref,
  locked,
}: {
  form: CustomsForm;
  onChange: (next: CustomsForm) => void;
  signer: string;
  nonDelivery: "return" | "abandon";
  /** Where it's going, as a name. */
  country: string;
  /** Settings → Shipping → Customs forms, for people who can change them. */
  settingsHref: string | null;
  locked: boolean;
}) {
  const row = (lineId: string, edit: Partial<CustomsRow>) =>
    onChange({
      ...form,
      rows: form.rows.map((each) => (each.line_id === lineId ? { ...each, ...edit } : each)),
    });
  const total = form.rows.reduce((sum, each) => sum + (parseDollars(each.value) ?? 0), 0);
  const settingsLink = settingsHref ? (
    <Link href={settingsHref} className="text-link font-medium hover:underline">
      Customs settings
    </Link>
  ) : null;
  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <CardTitle>Customs form</CardTitle>
          <span className="text-muted-foreground text-xs tabular-nums">
            Going to {country} · declared ${(total / 100).toFixed(2)} USD
          </span>
        </div>
        <CardDescription>
          The carrier sends this with the parcel. It starts from your shop&apos;s prices and each
          product&apos;s tariff code. Check it, then get rates.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="customs-contents-now">What&apos;s in the parcel</Label>
            <Select
              id="customs-contents-now"
              value={form.contents}
              disabled={locked}
              onChange={(event) => onChange({ ...form, contents: event.target.value as Contents })}
            >
              {CONTENTS.map((kind) => (
                <option key={kind} value={kind}>
                  {CONTENTS_NAMES[kind]}
                </option>
              ))}
            </Select>
          </div>
          {form.contents === "other" && (
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="customs-explanation">Say what it is</Label>
              <Input
                id="customs-explanation"
                maxLength={100}
                value={form.explanation}
                disabled={locked}
                onChange={(event) => onChange({ ...form, explanation: event.target.value })}
              />
            </div>
          )}
        </div>

        <ul className="flex flex-col">
          {form.rows.map((each) => (
            <li
              key={each.line_id}
              className="border-border grid gap-2 border-t py-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)_5rem]"
            >
              <p className="text-sm font-semibold sm:col-span-4">
                {each.title} <span className="text-ochre-text tabular-nums">× {each.quantity}</span>
              </p>
              <div className="flex flex-col gap-1">
                <Label htmlFor={`customs-words-${each.line_id}`} className="text-xs">
                  Described as
                </Label>
                <Input
                  id={`customs-words-${each.line_id}`}
                  maxLength={45}
                  value={each.description}
                  disabled={locked}
                  onChange={(event) => row(each.line_id, { description: event.target.value })}
                />
              </div>
              <div className="flex flex-col gap-1">
                <Label htmlFor={`customs-value-${each.line_id}`} className="text-xs">
                  Value of all {each.quantity} (USD)
                </Label>
                <Input
                  id={`customs-value-${each.line_id}`}
                  inputMode="decimal"
                  placeholder="0.00"
                  value={each.value}
                  disabled={locked}
                  onChange={(event) => row(each.line_id, { value: event.target.value })}
                />
              </div>
              <div className="flex flex-col gap-1">
                <Label htmlFor={`customs-hs-${each.line_id}`} className="text-xs">
                  Tariff code
                </Label>
                <Input
                  id={`customs-hs-${each.line_id}`}
                  inputMode="numeric"
                  maxLength={14}
                  placeholder="Optional"
                  value={each.hs_code}
                  disabled={locked}
                  onChange={(event) => row(each.line_id, { hs_code: event.target.value })}
                />
              </div>
              <div className="flex flex-col gap-1">
                <Label htmlFor={`customs-origin-${each.line_id}`} className="text-xs">
                  Made in
                </Label>
                <Input
                  id={`customs-origin-${each.line_id}`}
                  maxLength={2}
                  value={each.origin}
                  disabled={locked}
                  className="uppercase"
                  onChange={(event) =>
                    row(each.line_id, { origin: event.target.value.toUpperCase() })
                  }
                />
              </div>
            </li>
          ))}
        </ul>

        {signer ? (
          <p className="text-muted-foreground text-xs">
            Signed by {signer}. If it can&apos;t be delivered it is{" "}
            {nonDelivery === "abandon" ? "left, not sent back" : "sent back to you"}. Duties and
            taxes are paid by whoever receives it.{settingsLink && <> {settingsLink}.</>}
          </p>
        ) : (
          <p className="text-ochre-text text-sm font-semibold">
            Customs forms need a name to sign them.{" "}
            {settingsLink ? (
              <>Add it in {settingsLink}, then come back.</>
            ) : (
              "Ask an owner or admin to add one under Settings → Shipping."
            )}
          </p>
        )}
      </CardContent>
    </Card>
  );
}
