"use client";

import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Input, Label, Select, Textarea } from "@/components/ui/input";
import { BY_HAND_COUNTRIES, type AddressForm } from "@/lib/shipping/by-hand";
import { removeShipmentByHand, updateShipmentByHand } from "./by-hand-actions";

/**
 * On a shipment made by hand: what it is, and, while nothing has gone and no
 * label is being bought, a way to change where it's going or take it away.
 */
export function ByHandNote({
  slug,
  id,
  removable,
  address,
  note,
}: {
  slug: string;
  id: string;
  removable: boolean;
  address: AddressForm;
  note: string;
}) {
  const [editing, setEditing] = useState(false);
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [removing, startRemove] = useTransition();
  return (
    <div className="bg-note flex flex-wrap items-center gap-x-3 gap-y-2 rounded-md px-3.5 py-2.5 text-sm">
      <span className="min-w-0 flex-1">
        Made by hand, not a shop order. Nothing about it goes to your shop, and it doesn&apos;t
        count as a sale.
      </span>
      {removable && !asking && !editing && (
        <span className="flex items-center gap-2">
          <Button type="button" variant="outline" size="sm" onClick={() => setEditing(true)}>
            Change the address
          </Button>
          <Button type="button" variant="ghost" size="sm" onClick={() => setAsking(true)}>
            Remove this shipment
          </Button>
        </span>
      )}
      {removable && asking && (
        <span className="flex items-center gap-2">
          <Button
            type="button"
            variant="dark"
            size="sm"
            disabled={removing}
            onClick={() =>
              startRemove(async () => {
                const result = await removeShipmentByHand(slug, id).catch((thrown) => {
                  if (thrown && typeof thrown === "object" && "digest" in thrown) throw thrown;
                  return { error: "We couldn't remove that just now. Try again." };
                });
                if (result?.error) setError(result.error);
              })
            }
          >
            {removing ? "Removing…" : "Yes, remove it"}
          </Button>
          <Button type="button" variant="ghost" size="sm" onClick={() => setAsking(false)}>
            Keep it
          </Button>
        </span>
      )}
      {error && (
        <p role="alert" className="text-brick w-full">
          {error}
        </p>
      )}
      {removable && editing && (
        <AddressEditor
          slug={slug}
          id={id}
          start={address}
          startNote={note}
          onDone={() => setEditing(false)}
        />
      )}
    </div>
  );
}

function AddressEditor({
  slug,
  id,
  start,
  startNote,
  onDone,
}: {
  slug: string;
  id: string;
  start: AddressForm;
  startNote: string;
  onDone: () => void;
}) {
  const [form, setForm] = useState<AddressForm>(start);
  const [note, setNote] = useState(startNote);
  const [error, setError] = useState<string | null>(null);
  const [saving, startSave] = useTransition();
  const field = (
    name: Exclude<keyof AddressForm, "country">,
    label: string,
    extra: { required?: boolean; className?: string; hint?: string } = {},
  ) => (
    <div className={`flex flex-col gap-1.5 ${extra.className ?? ""}`}>
      <Label htmlFor={`edit-${name}`}>
        {label}
        {!extra.required && <span className="text-muted-foreground font-normal"> (optional)</span>}
      </Label>
      <Input
        id={`edit-${name}`}
        required={extra.required}
        value={form[name]}
        onChange={(event) => setForm((before) => ({ ...before, [name]: event.target.value }))}
      />
      {extra.hint && <p className="text-muted-foreground text-xs">{extra.hint}</p>}
    </div>
  );
  return (
    <form
      className="bg-card mt-1 grid w-full gap-3 rounded-md border p-3.5 sm:grid-cols-2"
      onSubmit={(event) => {
        event.preventDefault();
        setError(null);
        startSave(async () => {
          const result = await updateShipmentByHand(slug, id, form, note).catch(() => ({
            error: "We couldn't save that just now. Try again.",
            saved: false,
          }));
          if (result.error) setError(result.error);
          else onDone();
        });
      }}
    >
      {field("recipient", "Name", { required: true })}
      {field("company", "Company")}
      {field("address1", "Street address", { required: true, className: "sm:col-span-2" })}
      {field("address2", "Apartment, suite, unit", { className: "sm:col-span-2" })}
      {field("city", "City", { required: true })}
      <div className="grid grid-cols-2 gap-3">
        {field("region", form.country === "US" ? "State" : "State or region", {
          required: form.country === "US",
        })}
        {field("postalCode", form.country === "US" ? "ZIP code" : "Postcode", { required: true })}
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="edit-country">Country</Label>
        <Select
          id="edit-country"
          value={form.country}
          onChange={(event) => setForm((before) => ({ ...before, country: event.target.value }))}
        >
          {BY_HAND_COUNTRIES.some(([code]) => code === form.country) ? null : (
            <option value={form.country}>{form.country}</option>
          )}
          {BY_HAND_COUNTRIES.map(([code, name]) => (
            <option key={code} value={code}>
              {name}
            </option>
          ))}
        </Select>
      </div>
      {field("phone", "Phone", {
        hint: "Some services, like Redo, won't make a label without one.",
      })}
      {field("email", "Email")}
      <div className="flex flex-col gap-1.5 sm:col-span-2">
        <Label htmlFor="edit-note">
          Note <span className="text-muted-foreground font-normal">(optional)</span>
        </Label>
        <Textarea
          id="edit-note"
          rows={2}
          value={note}
          onChange={(event) => setNote(event.target.value)}
        />
      </div>
      <p className="text-muted-foreground text-xs sm:col-span-2">
        Prices are asked for again once it&apos;s saved.
      </p>
      {error && (
        <p role="alert" className="text-brick text-sm sm:col-span-2">
          {error}
        </p>
      )}
      <div className="flex gap-2 sm:col-span-2">
        <Button type="submit" variant="dark" size="sm" disabled={saving}>
          {saving ? "Saving…" : "Save the address"}
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={onDone} disabled={saving}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
