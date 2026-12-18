"use client";

import { useState, useTransition } from "react";
import { Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Label, Select, Textarea } from "@/components/ui/input";
import { BY_HAND_COUNTRIES as COUNTRIES, type ByHandForm } from "@/lib/shipping/by-hand";
import { createShipmentByHand } from "../by-hand-actions";

type Box = { id: string; name: string; length: string; width: string; height: string };

/**
 * A parcel that isn't for a shop order: where it goes, what's in it and,
 * if known, the box and weight. Saving opens its page, where the label is
 * priced and bought like any other.
 */
export function NewShipmentForm({
  slug,
  boxes,
  start,
  fromCalculator,
}: {
  slug: string;
  boxes: Box[];
  start: ByHandForm;
  /** Opened from a price in the rate calculator. */
  fromCalculator: boolean;
}) {
  const [form, setForm] = useState<ByHandForm>(start);
  const [error, setError] = useState<string | null>(null);
  const [saving, startSave] = useTransition();
  const [requestKey] = useState(() => crypto.randomUUID());
  const set = (next: Partial<ByHandForm>) => setForm((before) => ({ ...before, ...next }));
  const field = (
    name: keyof Pick<
      ByHandForm,
      | "recipient"
      | "company"
      | "address1"
      | "address2"
      | "city"
      | "region"
      | "postalCode"
      | "phone"
      | "email"
    >,
    label: string,
    extra: { required?: boolean; autoComplete?: string; className?: string } = {},
  ) => (
    <div className={`flex flex-col gap-1.5 ${extra.className ?? ""}`}>
      <Label htmlFor={`ship-${name}`}>
        {label}
        {!extra.required && <span className="text-muted-foreground font-normal"> (optional)</span>}
      </Label>
      <Input
        id={`ship-${name}`}
        required={extra.required}
        autoComplete={extra.autoComplete}
        value={form[name]}
        onChange={(event) => set({ [name]: event.target.value })}
      />
    </div>
  );
  const size = (name: "length" | "width" | "height", label: string) => (
    <Input
      type="number"
      min="1"
      step="0.5"
      inputMode="decimal"
      aria-label={label}
      placeholder={label}
      className="w-20"
      value={form[name]}
      onChange={(event) => set({ [name]: event.target.value, boxId: "" })}
    />
  );
  const chosenBox = boxes.find((box) => box.id === form.boxId);

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        setError(null);
        startSave(async () => {
          const result = await createShipmentByHand(slug, requestKey, form).catch((thrown) => {
            // A redirect is how a save ends; let it through.
            if (thrown && typeof thrown === "object" && "digest" in thrown) throw thrown;
            return { error: "We couldn't save that just now. Try again." };
          });
          if (result?.error) setError(result.error);
        });
      }}
    >
      {fromCalculator && (
        <p className="bg-note rounded-md px-3.5 py-2.5 text-sm">
          The box, weight{form.service ? `, ${form.service}` : ""} and ZIP are filled in from the
          rate calculator. Add the address and save; the label is priced again on the next page
          before you buy it, from your ship-from address.
        </p>
      )}

      <Card>
        <CardHeader>
          <CardTitle as="h3">Where it&apos;s going</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-3 sm:grid-cols-2">
          {field("recipient", "Name", { required: true, autoComplete: "off" })}
          {field("company", "Company")}
          {field("address1", "Street address", { required: true, className: "sm:col-span-2" })}
          {field("address2", "Apartment, suite, unit", { className: "sm:col-span-2" })}
          {field("city", "City", { required: true })}
          <div className="grid grid-cols-2 gap-3">
            {field("region", form.country === "US" ? "State" : "State or region", {
              required: form.country === "US",
            })}
            {field("postalCode", form.country === "US" ? "ZIP code" : "Postcode", {
              required: true,
            })}
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="ship-country">Country</Label>
            <Select
              id="ship-country"
              value={form.country}
              onChange={(event) => set({ country: event.target.value })}
            >
              {COUNTRIES.map(([code, name]) => (
                <option key={code} value={code}>
                  {name}
                </option>
              ))}
            </Select>
            {form.country !== "US" && (
              <p className="text-muted-foreground text-xs">
                A parcel going abroad needs a customs form. You&apos;ll fill it in on the next page,
                with what each item is worth, before getting rates.
              </p>
            )}
          </div>
          <div className="flex flex-col gap-1.5">
            {field("phone", "Phone")}
            <p className="text-muted-foreground text-xs">
              Some services, like Redo, won&apos;t make a label without one.
            </p>
          </div>
          {field("email", "Email")}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle as="h3">What&apos;s in it</CardTitle>
          <CardDescription>
            Shows on the packing slip. Leave it empty and it&apos;s just “Parcel”.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-2">
          {form.items.map((item, index) => (
            <div key={index} className="flex items-center gap-2">
              <Input
                aria-label={`Item ${index + 1}`}
                placeholder="e.g. Replacement tufting gun"
                className="flex-1"
                value={item.title}
                onChange={(event) =>
                  set({
                    items: form.items.map((each, n) =>
                      n === index ? { ...each, title: event.target.value } : each,
                    ),
                  })
                }
              />
              <Input
                type="number"
                min="1"
                step="1"
                aria-label={`How many of item ${index + 1}`}
                className="w-20"
                value={item.qty}
                onChange={(event) =>
                  set({
                    items: form.items.map((each, n) =>
                      n === index ? { ...each, qty: event.target.value } : each,
                    ),
                  })
                }
              />
              {form.items.length > 1 && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  aria-label={`Take out item ${index + 1}`}
                  onClick={() => set({ items: form.items.filter((_, n) => n !== index) })}
                >
                  <X className="size-4" />
                </Button>
              )}
            </div>
          ))}
          {form.items.length < 50 && (
            <div>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => set({ items: [...form.items, { title: "", qty: "1" }] })}
              >
                <Plus className="size-4" /> Add another item
              </Button>
            </div>
          )}
          <div className="mt-2 flex flex-col gap-1.5">
            <Label htmlFor="ship-note">
              Note for the team{" "}
              <span className="text-muted-foreground font-normal">(optional)</span>
            </Label>
            <Textarea
              id="ship-note"
              rows={2}
              placeholder="Why it's going out, who asked for it…"
              value={form.note}
              onChange={(event) => set({ note: event.target.value })}
            />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle as="h3">Box and weight</CardTitle>
          <CardDescription>
            Optional. Fill them in now to see prices straight away, or set them on the next page.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap items-end gap-3">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="ship-box">Box</Label>
            <Select
              id="ship-box"
              value={form.boxId}
              onChange={(event) => {
                const picked = boxes.find((box) => box.id === event.target.value);
                set(
                  picked ? { boxId: picked.id, length: "", width: "", height: "" } : { boxId: "" },
                );
              }}
            >
              <option value="">Custom size</option>
              {boxes.map((box) => (
                <option key={box.id} value={box.id}>
                  {box.name} · {box.length}×{box.width}×{box.height}
                </option>
              ))}
            </Select>
          </div>
          {!chosenBox && (
            <div className="flex flex-col gap-1.5">
              <Label>Size (in)</Label>
              <div className="flex gap-1.5">
                {size("length", "L")}
                {size("width", "W")}
                {size("height", "H")}
              </div>
            </div>
          )}
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="ship-lb">What&apos;s inside weighs</Label>
            <div className="flex gap-1.5">
              <Input
                id="ship-lb"
                type="number"
                min="0"
                step="1"
                inputMode="decimal"
                placeholder="lb"
                aria-label="Pounds"
                className="w-[90px]"
                value={form.weightLb}
                onChange={(event) => set({ weightLb: event.target.value })}
              />
              <Input
                type="number"
                min="0"
                max="15.9"
                step="0.1"
                inputMode="decimal"
                placeholder="oz"
                aria-label="Ounces"
                className="w-20"
                value={form.weightOz}
                onChange={(event) => set({ weightOz: event.target.value })}
              />
            </div>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="ship-signature">Signature</Label>
            <Select
              id="ship-signature"
              value={form.signature}
              onChange={(event) => set({ signature: event.target.value })}
            >
              <option value="none">No signature</option>
              <option value="signature">Signature required</option>
              <option value="adult">Adult signature</option>
            </Select>
          </div>
          {chosenBox && (
            <p className="text-muted-foreground w-full text-xs">
              The {chosenBox.name.toLowerCase()}&apos;s own weight is added for you.
            </p>
          )}
        </CardContent>
      </Card>

      {error && (
        <p
          role="alert"
          className="border-brick/25 bg-brick-soft text-brick rounded-lg border px-3 py-2 text-sm"
        >
          {error}
        </p>
      )}
      <div>
        <Button type="submit" disabled={saving}>
          {saving ? "Saving…" : "Save and get prices"}
        </Button>
      </div>
    </form>
  );
}
