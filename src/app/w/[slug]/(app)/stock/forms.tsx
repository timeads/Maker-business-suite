"use client";

import { WEIGHT_UNITS, WEIGHT_UNIT_WORDS } from "@/lib/stock/po/minimums";
import { useActionState, useEffect, useRef, useState } from "react";
import { Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { FormMessage } from "@/components/ui/form-message";
import { Input, Label, Select } from "@/components/ui/input";
import { Table, TableScroll, Td, Th } from "@/components/ui/table";
import { SubmitButton } from "@/components/ui/submit-button";
import { SaveButton } from "@/components/ui/save-button";
import { joinEmails } from "@/lib/stock/suppliers/table";
import {
  archiveOrder,
  deleteDraftOrder,
  receiveDelivery,
  renameOrder,
  retryShopCount,
  saveItemCost,
  saveItemPlan,
  saveOrderMinimum,
  saveStockSettings,
  saveSupplierClosure,
  saveSupplier,
  setItemHidden,
  setItemReorder,
  setOrderStatus,
  startEmptyOrder,
  type StockState,
} from "./actions";

const textarea =
  "border-input bg-card placeholder:text-muted-foreground focus-visible:border-foreground focus-visible:ring-foreground/15 w-full rounded-sm border px-[11px] py-2 text-sm outline-none focus-visible:ring-2";

export function Result({ state }: { state: StockState }) {
  return (
    <>
      <FormMessage>{state.error}</FormMessage>
      <FormMessage kind="success">{state.message}</FormMessage>
    </>
  );
}

/**
 * A hidden key sent with the form, so pressing the button twice can't make two
 * orders: both presses carry the same key and the second finds the first's
 * work. A fresh key is made whenever `resetOn` changes (a different selection)
 * and after the form clears itself.
 */
export function RequestKey({ resetOn = "" }: { resetOn?: string }) {
  // Kept in state, not written into the input by hand: React sets a hidden
  // input's default value again on every render, which would wipe a key
  // written straight onto it (an empty key, and the send is refused).
  const [key, setKey] = useState("");
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const form = ref.current?.form;
    const again = () => window.setTimeout(() => setKey(crypto.randomUUID()), 0);
    const first = again();
    form?.addEventListener("reset", again);
    return () => {
      window.clearTimeout(first);
      form?.removeEventListener("reset", again);
    };
  }, [resetOn]);
  return <input ref={ref} type="hidden" name="request_key" value={key} readOnly />;
}

/** The button on a suggested order; it greys out while the order is being drafted. */
export function StartOrderButton() {
  return (
    <>
      <RequestKey />
      <SubmitButton variant="outline" size="sm" pendingText="Drafting…">
        Start this order
      </SubmitButton>
    </>
  );
}

/**
 * An item's two switches, as TuftStock has them. "Don't reorder" stops the
 * suggestions and keeps the item in the lists; "Hide" also puts it out of sight.
 */
export function ReorderSwitch({
  slug,
  itemId,
  hidden,
  paused,
}: {
  slug: string;
  itemId: string;
  hidden: boolean;
  paused: boolean;
}) {
  const [hideState, hideAction] = useActionState(
    setItemHidden.bind(null, slug, itemId, !hidden),
    {},
  );
  const [pauseState, pauseAction] = useActionState(
    setItemReorder.bind(null, slug, itemId, !paused),
    {},
  );
  return (
    <div className="flex flex-col gap-4">
      <form action={pauseAction} className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="font-read max-w-xl text-sm">
            {paused
              ? "You've said don't reorder this one. It stays in your lists with its count, but it's never suggested or put on an order."
              : "We plan for this item: it shows up in suggestions when it runs low. Switch that off for things you won't buy again but still want to see, like a line you're selling through."}
          </p>
          <SubmitButton variant="outline" pendingText="Saving…">
            {paused ? "Reorder this again" : "Don't reorder this"}
          </SubmitButton>
        </div>
        <Result state={pauseState} />
      </form>
      <form action={hideAction} className="border-border flex flex-col gap-3 border-t pt-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="font-read max-w-xl text-sm">
            {hidden
              ? "This one is hidden: out of sight under Everything → Hidden, and out of planning."
              : "Hide it to take it out of your lists altogether, for things that were never stock: gift cards, made-to-order pieces."}
          </p>
          <SubmitButton variant="outline" pendingText="Saving…">
            {hidden ? "Unhide this" : "Hide this"}
          </SubmitButton>
        </div>
        <Result state={hideState} />
      </form>
    </div>
  );
}

/** Adds a stretch when a supplier is shut. The form clears itself once it has saved. */
export function ClosureForm({ slug, supplierId }: { slug: string; supplierId: string }) {
  const [state, action] = useActionState(saveSupplierClosure.bind(null, slug, supplierId), {});
  const id = `closure-${supplierId}`;
  return (
    <form action={action} className="flex flex-col gap-2">
      <div className="flex flex-wrap items-end gap-2">
        <div className="flex min-w-40 flex-1 flex-col gap-1.5">
          <Label htmlFor={`${id}-name`}>They&apos;re shut for</Label>
          <Input
            id={`${id}-name`}
            name="name"
            maxLength={80}
            placeholder="Spring Festival"
            required
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-from`}>First day shut</Label>
          <Input id={`${id}-from`} name="starts_on" type="date" required />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-to`}>Last day shut</Label>
          <Input id={`${id}-to`} name="ends_on" type="date" required />
        </div>
        <SubmitButton variant="outline" pendingText="Saving…">
          Add closure
        </SubmitButton>
      </div>
      <Result state={state} />
    </form>
  );
}

export function PrintButton() {
  return (
    <Button variant="outline" size="sm" className="print:hidden" onClick={() => window.print()}>
      <Printer /> Print
    </Button>
  );
}

type Option = { id: string; name: string };

export type SupplierValues = {
  id: string;
  name: string;
  email: string | null;
  contact_name?: string | null;
  more_emails?: string[] | null;
  lead_time_days: number | null;
  coverage_days: number;
  moq: number;
  moq_applies_to: "order" | "sku";
  notes: string;
  archived: boolean;
};

const hint = "text-muted-foreground font-read text-xs";

/**
 * Adding a supplier, or changing one on its own page, in the table's words:
 * Name, Contact, Email, Lead time, MOQ, MOQ applies, Notes. A supplier that
 * already exists also gets "Each order covers" and the archive tick.
 */
export function SupplierForm({
  slug,
  supplier,
  usualLeadDays,
  onCancel,
}: {
  slug: string;
  supplier?: SupplierValues;
  /** The workspace's usual lead time, which an empty box follows. */
  usualLeadDays: number;
  /** Shown as "Not now" beside the button (the Add supplier dialog). */
  onCancel?: () => void;
}) {
  const [state, action] = useActionState(saveSupplier.bind(null, slug, supplier?.id ?? null), {});
  const id = supplier?.id ?? "new";
  return (
    <form action={action} className="flex flex-col gap-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-name`}>Name</Label>
          <Input
            id={`${id}-name`}
            name="name"
            maxLength={120}
            defaultValue={supplier?.name}
            placeholder="Hill Mill Yarns"
            autoComplete="off"
            required
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-contact`}>Contact</Label>
          <Input
            id={`${id}-contact`}
            name="contact_name"
            maxLength={120}
            defaultValue={supplier?.contact_name ?? ""}
            placeholder="Dana Reyes"
            autoComplete="off"
            aria-describedby={`${id}-contact-hint`}
          />
          <span id={`${id}-contact-hint`} className={hint}>
            The person you deal with there.
          </span>
        </div>
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`${id}-emails`}>Email</Label>
        <Input
          id={`${id}-emails`}
          name="emails"
          inputMode="email"
          maxLength={1300}
          defaultValue={joinEmails(supplier?.email ?? null, supplier?.more_emails ?? null)}
          placeholder="dana@hillmill.example"
          autoComplete="off"
          aria-describedby={`${id}-emails-hint`}
        />
        <span id={`${id}-emails-hint`} className={hint}>
          The supplier&apos;s email. Purchase orders are sent here. Add more than one with commas.
        </span>
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-lead`}>Lead time (days)</Label>
          <Input
            id={`${id}-lead`}
            name="lead"
            inputMode="numeric"
            maxLength={3}
            defaultValue={supplier ? (supplier.lead_time_days ?? "") : ""}
            placeholder={`${usualLeadDays} (your usual)`}
            aria-describedby={`${id}-lead-hint`}
          />
          <span id={`${id}-lead-hint`} className={hint}>
            From ordering to on the shelf; leave empty to use your usual {usualLeadDays} days.
          </span>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-moq`}>MOQ</Label>
          <Input
            id={`${id}-moq`}
            name="moq"
            inputMode="numeric"
            maxLength={7}
            defaultValue={supplier?.moq ?? 1}
            aria-describedby={`${id}-moq-hint`}
          />
          <span id={`${id}-moq-hint`} className={hint}>
            Smallest order.
          </span>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-applies`}>MOQ applies</Label>
          <Select
            id={`${id}-applies`}
            name="moq_applies_to"
            defaultValue={supplier?.moq_applies_to ?? "order"}
          >
            <option value="order">Per order</option>
            <option value="sku">Each SKU</option>
          </Select>
        </div>
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`${id}-notes`}>Notes</Label>
        <textarea
          id={`${id}-notes`}
          name="notes"
          rows={2}
          maxLength={2000}
          defaultValue={supplier?.notes}
          placeholder="Pays the freight on orders over 500."
          className={textarea}
        />
      </div>
      {supplier && (
        <>
          <div className="flex flex-col gap-1.5 sm:w-1/3">
            <Label htmlFor={`${id}-cover`}>Each order covers (days)</Label>
            <Input
              id={`${id}-cover`}
              name="cover"
              inputMode="numeric"
              maxLength={3}
              defaultValue={supplier.coverage_days}
              aria-describedby={`${id}-cover-hint`}
            />
            <span id={`${id}-cover-hint`} className={hint}>
              How many days of sales one order should last.
            </span>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="archived" defaultChecked={supplier.archived} />
            Archived: we don&apos;t order from them any more
          </label>
        </>
      )}
      <Result state={state} />
      <div className="flex flex-wrap gap-2">
        <SubmitButton
          variant={supplier ? "outline" : "dark"}
          pendingText="Saving…"
          className="sm:w-fit"
        >
          {supplier ? "Save" : "Add supplier"}
        </SubmitButton>
        {onCancel && (
          <Button type="button" variant="ghost" onClick={onCancel}>
            {state.message ? "Done" : "Not now"}
          </Button>
        )}
      </div>
    </form>
  );
}

export function ItemPlanForm({
  slug,
  itemId,
  suppliers,
  values,
  fallback,
}: {
  slug: string;
  itemId: string;
  suppliers: Option[];
  values: {
    supplier_id: string | null;
    lead_time_days: number | null;
    coverage_days: number | null;
    safety_stock: number;
    hidden: boolean;
    case_pack?: number | null;
    moq?: number | null;
    supplier_sku?: string | null;
  };
  /** What's used when the boxes are left empty. */
  fallback: { lead: number; cover: number; moq: number };
}) {
  const [state, action] = useActionState(saveItemPlan.bind(null, slug, itemId), {});
  return (
    <form action={action} className="flex flex-col gap-3">
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="plan-supplier">Supplier</Label>
          <Select id="plan-supplier" name="supplier" defaultValue={values.supplier_id ?? ""}>
            <option value="">No supplier</option>
            {suppliers.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </Select>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="plan-ssku">What the supplier calls it</Label>
          <Input
            id="plan-ssku"
            name="supplier_sku"
            maxLength={120}
            defaultValue={values.supplier_sku ?? ""}
            placeholder="Their code, if they have one"
          />
        </div>
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="plan-lead">Days to arrive</Label>
          <Input
            id="plan-lead"
            name="lead"
            type="number"
            min={0}
            max={365}
            defaultValue={values.lead_time_days ?? ""}
            placeholder={String(fallback.lead)}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="plan-cover">Each order covers (days)</Label>
          <Input
            id="plan-cover"
            name="cover"
            type="number"
            min={1}
            max={365}
            defaultValue={values.coverage_days ?? ""}
            placeholder={String(fallback.cover)}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="plan-safety">Always keep spare</Label>
          <Input
            id="plan-safety"
            name="safety"
            type="number"
            min={0}
            defaultValue={values.safety_stock}
          />
        </div>
      </div>
      <p className="text-muted-foreground text-xs">
        Leave the first two empty to use the supplier&apos;s own numbers.
      </p>
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="plan-case">How many in a case</Label>
          <Input
            id="plan-case"
            name="case_pack"
            type="number"
            min={1}
            max={100000}
            defaultValue={values.case_pack ?? ""}
            placeholder="Bought one at a time"
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="plan-moq">Smallest order of this item</Label>
          <Input
            id="plan-moq"
            name="moq"
            type="number"
            min={1}
            defaultValue={values.moq ?? ""}
            placeholder={fallback.moq > 1 ? String(fallback.moq) : "No minimum"}
          />
        </div>
      </div>
      <p className="text-muted-foreground text-xs">
        With a case size, we always suggest whole cases, rounded up. A smallest order here is used
        for this item instead of the supplier&apos;s.
      </p>
      {/* The "Don't reorder" switch has its own card; saving here keeps it as it is. */}
      {values.hidden && <input type="hidden" name="hidden" value="on" />}
      <Result state={state} />
      <SubmitButton variant="outline" pendingText="Saving…" className="sm:w-fit">
        Save
      </SubmitButton>
    </form>
  );
}

/** Your own cost for one item. Empty means "use the usual figure". */
export function ItemCostForm({
  slug,
  itemId,
  ownCost,
  usual,
}: {
  slug: string;
  itemId: string;
  /** "12.50", or null when no figure has been typed. */
  ownCost: string | null;
  /** What's used when the box is empty, as "12.50"; null when there's nothing. */
  usual: string | null;
}) {
  const [state, action] = useActionState(saveItemCost.bind(null, slug, itemId), {});
  return (
    <form action={action} className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end gap-2">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="own-cost">Your own cost for one</Label>
          <Input
            id="own-cost"
            name="own_cost"
            inputMode="decimal"
            maxLength={14}
            defaultValue={ownCost ?? ""}
            placeholder={usual ?? "Not set"}
            className="w-40"
          />
        </div>
        <SubmitButton variant="outline" pendingText="Saving…">
          Save
        </SubmitButton>
      </div>
      <p className="text-muted-foreground text-xs">
        Use this when you know better than the numbers do, say a new price your supplier has just
        quoted. Leave it empty to go back to the usual figure.
      </p>
      <Result state={state} />
    </form>
  );
}

export function NewOrderForm({ slug, suppliers }: { slug: string; suppliers: Option[] }) {
  const [state, action] = useActionState(startEmptyOrder.bind(null, slug), {});
  return (
    <form action={action} className="flex flex-wrap items-end gap-2">
      <RequestKey />
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="new-order-supplier">Start an empty order for</Label>
        <Select id="new-order-supplier" name="supplier" defaultValue="" className="w-56" required>
          <option value="" disabled>
            Pick a supplier…
          </option>
          {suppliers.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </Select>
      </div>
      <SubmitButton variant="outline" pendingText="Starting…">
        Start order
      </SubmitButton>
      <div className="basis-full">
        <FormMessage>{state.error}</FormMessage>
      </div>
    </form>
  );
}

export type OrderLine = {
  id: string;
  stock_item_id: string;
  name: string;
  sku: string | null;
  qty_ordered: number;
  qty_received: number;
  unit_cost: number;
  supplier_sku: string | null;
  note: string;
  /** Units to a case, when the item is bought by the case. */
  case_pack: number | null;
};

export function StatusButton({
  slug,
  orderId,
  to,
  label,
  pending,
  variant = "outline",
}: {
  slug: string;
  orderId: string;
  to: "ordered" | "closed" | "cancelled" | "draft";
  label: string;
  pending: string;
  variant?: "default" | "outline" | "ghost" | "danger";
}) {
  const [state, action] = useActionState(setOrderStatus.bind(null, slug, orderId, to), {});
  return (
    <form action={action} className="flex flex-col items-end gap-1 print:hidden">
      <SubmitButton variant={variant} size="sm" pendingText={pending}>
        {label}
      </SubmitButton>
      {state.error && <span className="text-brick max-w-56 text-right text-xs">{state.error}</span>}
    </form>
  );
}

/** The order's reference, changed in place. Tucked behind "Rename" so the page stays calm. */
export function RenameOrderForm({
  slug,
  orderId,
  reference,
}: {
  slug: string;
  orderId: string;
  reference: string;
}) {
  const [state, action] = useActionState(renameOrder.bind(null, slug, orderId), {});
  return (
    <details className="relative print:hidden">
      <summary className="border-input bg-card hover:bg-hover flex h-[30px] cursor-pointer list-none items-center rounded-sm border px-2.5 text-xs font-semibold [&::-webkit-details-marker]:hidden">
        Rename
      </summary>
      <form
        action={action}
        className="border-border bg-card absolute right-0 z-10 mt-1 flex w-72 flex-col gap-2 rounded-lg border p-3 shadow-[var(--tuft-shadow)]"
      >
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="order-reference">Call this order</Label>
          <Input
            id="order-reference"
            name="reference"
            key={reference}
            defaultValue={reference}
            minLength={3}
            maxLength={40}
            required
            className="font-mono text-sm"
          />
        </div>
        <p className="text-muted-foreground text-xs">
          It&apos;s what your supplier sees on the PDF and in the email. No two orders can share
          one.
        </p>
        <Result state={state} />
        <SubmitButton variant="outline" size="sm" pendingText="Saving…">
          Save the name
        </SubmitButton>
      </form>
    </details>
  );
}

/** "Put away" / "Bring back" for an order nothing is still expected on. */
export function ArchiveButton({
  slug,
  orderId,
  archived,
}: {
  slug: string;
  orderId: string;
  archived: boolean;
}) {
  const [state, action] = useActionState(archiveOrder.bind(null, slug, orderId, !archived), {});
  return (
    <form action={action} className="flex flex-col items-end gap-1 print:hidden">
      <SubmitButton variant="ghost" size="sm" pendingText="Saving…">
        {archived ? "Bring back from the archive" : "Put away (archive)"}
      </SubmitButton>
      {state.error && <span className="text-brick max-w-56 text-right text-xs">{state.error}</span>}
    </form>
  );
}

/** "Delete this draft", with an "are you sure?" since there is no undo. */
export function DeleteDraftButton({
  slug,
  orderId,
  reference,
}: {
  slug: string;
  orderId: string;
  /** Given on the Orders list: a small "Delete" on the draft's row, named in the question. */
  reference?: string;
}) {
  const [state, action] = useActionState(deleteDraftOrder.bind(null, slug, orderId), {});
  return (
    <form
      action={action}
      onSubmit={(event) => {
        const which = reference ? `draft ${reference}` : "this draft";
        if (!window.confirm(`Delete ${which} for good? This can't be undone.`)) {
          event.preventDefault();
        }
      }}
      className="flex flex-col items-end gap-1 print:hidden"
    >
      <SubmitButton
        variant={reference ? "ghost" : "danger"}
        size="sm"
        pendingText="Deleting…"
        aria-label={reference ? `Delete draft ${reference}` : undefined}
      >
        {reference ? "Delete" : "Delete this draft"}
      </SubmitButton>
      {state.error && <span className="text-brick max-w-56 text-right text-xs">{state.error}</span>}
    </form>
  );
}

/** Checking a delivery in: a box per line, filled in with what's still to come. */
export function ReceiveForm({
  slug,
  orderId,
  lines,
  pushOffered,
  pushDefault,
}: {
  slug: string;
  orderId: string;
  lines: OrderLine[];
  /** The shop will take additions to its count. */
  pushOffered: boolean;
  pushDefault: boolean;
}) {
  const [state, action] = useActionState(receiveDelivery.bind(null, slug, orderId), {});
  // What's typed in "Receive now", by line. Empty until a person types or
  // presses "Fully", so nothing is checked in by accident.
  const [now, setNow] = useState<Record<string, string>>({});
  const left = (line: OrderLine) => Math.max(0, line.qty_ordered - line.qty_received);
  const ordered = lines.reduce((sum, line) => sum + line.qty_ordered, 0);
  const here = lines.reduce((sum, line) => sum + Math.min(line.qty_received, line.qty_ordered), 0);
  const pct = ordered > 0 ? Math.round((here / ordered) * 100) : 0;
  const open = lines.filter((line) => left(line) > 0);
  // A check-in that went through clears the boxes for the next delivery.
  const received = lines.map((line) => `${line.id}:${line.qty_received}`).join(",");
  const [seen, setSeen] = useState(received);
  if (seen !== received) {
    setSeen(received);
    setNow({});
  }
  return (
    <form action={action} className="flex flex-col gap-3">
      {/* One key per delivery: a second press finds the first, and a new key
          is made once what's arrived has changed. */}
      <RequestKey resetOn={received} />
      <div className="flex flex-col gap-1.5">
        <span className="text-sm tabular-nums">
          {here} of {ordered} units here · {pct}%
        </span>
        <div
          className="bg-muted h-2 overflow-hidden rounded-full"
          role="progressbar"
          aria-label="Units here so far"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={pct}
        >
          <div className="bg-teal h-full rounded-full" style={{ width: `${pct}%` }} />
        </div>
      </div>
      <TableScroll>
        <Table>
          <thead>
            <tr>
              <Th>Item</Th>
              <Th numeric>Ordered</Th>
              <Th numeric>Received</Th>
              <Th>Receive now</Th>
            </tr>
          </thead>
          <tbody>
            {lines.map((line) => {
              const rest = left(line);
              return (
                <tr key={line.id}>
                  <Td>
                    <span className="font-read block">{line.name}</span>
                    {line.sku && (
                      <span className="text-muted-foreground block text-xs">{line.sku}</span>
                    )}
                  </Td>
                  <Td numeric>{line.qty_ordered}</Td>
                  <Td numeric>{line.qty_received}</Td>
                  <Td>
                    {rest > 0 ? (
                      <span className="flex items-center gap-2">
                        <Input
                          aria-label={`Receive now: ${line.name}`}
                          name={`got_${line.id}`}
                          type="number"
                          inputMode="numeric"
                          min={0}
                          value={now[line.id] ?? ""}
                          onChange={(event) =>
                            setNow((was) => ({ ...was, [line.id]: event.target.value }))
                          }
                          className="w-24"
                        />
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => setNow((was) => ({ ...was, [line.id]: String(rest) }))}
                        >
                          Fully
                        </Button>
                      </span>
                    ) : (
                      <span className="text-muted-foreground text-sm">All here</span>
                    )}
                  </Td>
                </tr>
              );
            })}
          </tbody>
        </Table>
      </TableScroll>
      {pushOffered && (
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="push" defaultChecked={pushDefault} />
          Add these to my shop&apos;s count as well
        </label>
      )}
      <Result state={state} />
      <div className="flex flex-wrap items-center gap-2">
        {/* The one filled button: checking stock in is what this page is for. */}
        <SubmitButton pendingText="Checking in…" className="sm:w-fit">
          Check these in
        </SubmitButton>
        {open.length > 0 && (
          <Button
            type="button"
            variant="outline"
            onClick={() =>
              setNow(Object.fromEntries(open.map((line) => [line.id, String(left(line))])))
            }
          >
            Fill all remaining
          </Button>
        )}
      </div>
      <p className="text-muted-foreground text-xs">
        Type how many came in this delivery, or press Fully for everything still owed. If it&apos;s
        only part of the order, the rest stays open.
      </p>
    </form>
  );
}

/** "Try the shop again" beside a delivery the shop turned down. */
export function RetryShopButton({ slug, receiptId }: { slug: string; receiptId: string }) {
  const [state, action] = useActionState(retryShopCount.bind(null, slug, receiptId), {});
  return (
    <form action={action} className="mt-1 flex flex-wrap items-center gap-2">
      <SubmitButton variant="outline" size="sm" pendingText="Asking…">
        Try the shop again
      </SubmitButton>
      <span className="text-xs" aria-live="polite">
        {state.error ? (
          <span className="text-brick">{state.error}</span>
        ) : (
          <span className="text-muted-foreground">
            {state.message ?? "It only adds these units, and only once."}
          </span>
        )}
      </span>
    </form>
  );
}

export function StockSettingsForm({
  slug,
  settings,
  canPush,
  booksConnected,
}: {
  slug: string;
  settings: {
    default_lead_time_days: number;
    default_coverage_days: number;
    review_buffer_days: number;
    seasonality: boolean;
    push_to_shop: boolean;
    skip_words: string[];
    skip_tags: string[];
    payments_from_books: boolean;
    cost_from: "deliveries" | "shop";
    po_columns: { sku: boolean; supplier_sku: boolean; moq: boolean; prices: boolean };
  };
  canPush: boolean;
  /** The workspace has its books connected, so payments can be read from them. */
  booksConnected: boolean;
}) {
  const [state, action] = useActionState(saveStockSettings.bind(null, slug), {});
  return (
    <form action={action} className="flex flex-col gap-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="set-lead">Days to arrive</Label>
          <Input
            id="set-lead"
            name="lead"
            type="number"
            min={0}
            max={365}
            defaultValue={settings.default_lead_time_days}
            required
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="set-cover">Each order covers (days)</Label>
          <Input
            id="set-cover"
            name="cover"
            type="number"
            min={1}
            max={365}
            defaultValue={settings.default_coverage_days}
            required
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="set-review">I place orders every (days)</Label>
          <Input
            id="set-review"
            name="review"
            type="number"
            min={0}
            max={60}
            defaultValue={settings.review_buffer_days}
            required
          />
        </div>
      </div>
      <p className="text-muted-foreground text-xs">
        The first two are used for anything whose supplier doesn&apos;t have its own. The third
        gives you that much warning before something needs ordering.
      </p>
      <label className="flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          name="seasonality"
          defaultChecked={settings.seasonality}
          className="mt-1"
        />
        <span>
          Plan ahead for busy seasons
          <span className="text-muted-foreground block text-xs">
            If the same months are busy year after year, order more ahead of them. Needs about a
            year of sales to show.
          </span>
        </span>
      </label>
      <label className="flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          name="push_to_shop"
          defaultChecked={settings.push_to_shop && canPush}
          disabled={!canPush}
          className="mt-1"
        />
        <span>
          Add deliveries to my shop&apos;s count when I check them in
          <span className="text-muted-foreground block text-xs">
            {canPush
              ? "It only ever adds what arrived. Nothing else in your shop is changed."
              : "Your shop hasn't given permission for this yet (more under “Your shop's permission” on this page). Until it does, update the count in your shop yourself."}
          </span>
        </span>
      </label>
      {booksConnected ? (
        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            name="payments_from_books"
            defaultChecked={settings.payments_from_books}
            className="mt-0.5"
          />
          <span>
            Read payments to my suppliers from QuickBooks
            <span className="text-muted-foreground block text-xs">
              A bill payment, check or card charge made out to a supplier of the same name is added
              to that supplier&apos;s account under Balances, a few times a day. Only for suppliers
              whose account you&apos;ve started, and never one you&apos;ve already typed in. Nothing
              is ever changed in your books.
            </span>
          </span>
        </label>
      ) : (
        // Not on offer here, but whatever was chosen is kept as it is.
        settings.payments_from_books && (
          <input type="hidden" name="payments_from_books" value="on" />
        )
      )}
      <fieldset className="flex flex-col gap-2 text-sm">
        <legend className="mb-1 font-semibold">Cost each comes from</legend>
        <label className="flex items-start gap-2">
          <input
            type="radio"
            name="cost_from"
            value="shop"
            defaultChecked={settings.cost_from === "shop"}
            className="mt-1"
          />
          <span>
            My shop&apos;s cost per item
            <span className="text-muted-foreground block text-xs">
              The “Cost per item” on each product in your shop, read with every sync. When an item
              has none there, the average of its deliveries is used.
            </span>
          </span>
        </label>
        <label className="flex items-start gap-2">
          <input
            type="radio"
            name="cost_from"
            value="deliveries"
            defaultChecked={settings.cost_from !== "shop"}
            className="mt-1"
          />
          <span>
            The average of what my deliveries cost
            <span className="text-muted-foreground block text-xs">
              Every delivery you&apos;ve checked in, old prices included, as TuftStock worked it
              out. Your shop&apos;s cost is used when nothing has arrived yet.
            </span>
          </span>
        </label>
        <p className="text-muted-foreground text-xs">
          A cost you type for an item yourself always comes first. New orders start from this
          figure; orders you&apos;ve already drafted keep their costs.
        </p>
      </fieldset>
      <fieldset className="flex flex-col gap-2 text-sm">
        <legend className="mb-1 font-semibold">What your order PDF shows</legend>
        <p className="text-muted-foreground text-xs">
          Item names and how many are always on it. This is the PDF you download and the one
          attached when you email an order.
        </p>
        <div className="flex flex-wrap gap-x-5 gap-y-2">
          {(
            [
              ["po_sku", "Your SKU", settings.po_columns.sku],
              ["po_supplier_sku", "Supplier's code", settings.po_columns.supplier_sku],
              ["po_moq", "Smallest order (MOQ)", settings.po_columns.moq],
              ["po_prices", "Prices and totals", settings.po_columns.prices],
            ] as const
          ).map(([name, label, on]) => (
            <label key={name} className="flex items-center gap-2">
              <input type="checkbox" name={name} defaultChecked={on} />
              {label}
            </label>
          ))}
        </div>
      </fieldset>
      <div className="flex flex-col gap-1.5 sm:max-w-md">
        <Label htmlFor="set-skip">Never reorder anything with these words in its name</Label>
        <textarea
          id="set-skip"
          name="skip_words"
          rows={3}
          defaultValue={settings.skip_words.join("\n")}
          placeholder={"gift card\nsample"}
          className={textarea}
        />
        <p className="text-muted-foreground text-xs">
          One per line. Matching items are left out of suggestions and orders, and listed under
          Everything → Hidden. Take a word off and they come straight back.
        </p>
      </div>
      <div className="flex flex-col gap-1.5 sm:max-w-md">
        <Label htmlFor="set-skip-tags">Never reorder anything with these tags in my shop</Label>
        <textarea
          id="set-skip-tags"
          name="skip_tags"
          rows={2}
          defaultValue={settings.skip_tags.join("\n")}
          placeholder={"made to order\ndiscontinued"}
          className={textarea}
        />
        <p className="text-muted-foreground text-xs">
          One per line, the whole tag as your shop has it (capitals don&apos;t matter). Tags are
          read with each sync, so a product you tag today is left out after the next one.
        </p>
      </div>
      <Result state={state} />
      <SaveButton pendingText="Saving…" className="sm:w-fit">
        Save settings
      </SaveButton>
    </form>
  );
}

/** Adds a minimum order by weight for one supplier. */
export function OrderMinimumForm({
  slug,
  supplierId,
  products,
}: {
  slug: string;
  supplierId: string;
  /** The supplier's products in the shop, by name. */
  products: string[];
}) {
  const [state, action] = useActionState(saveOrderMinimum.bind(null, slug, supplierId), {});
  const units = (name: string, start: string) => (
    <Select name={name} defaultValue={start} className="w-24">
      {WEIGHT_UNITS.map((unit) => (
        <option key={unit} value={unit}>
          {WEIGHT_UNIT_WORDS[unit]}
        </option>
      ))}
    </Select>
  );
  return (
    <form action={action} className="flex flex-col gap-3">
      <fieldset className="flex flex-col gap-1.5">
        <legend className="mb-1 text-sm font-semibold">Products that count toward it</legend>
        <div className="grid max-h-56 gap-1 overflow-y-auto sm:grid-cols-2">
          {products.map((product) => (
            <label key={product} className="flex items-start gap-2 text-sm">
              <input type="checkbox" name="product" value={product} className="mt-1" />
              {product}
            </label>
          ))}
        </div>
      </fieldset>
      <div className="flex flex-wrap items-end gap-3">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="min-each">One weighs</Label>
          <div className="flex gap-1.5">
            <Input
              id="min-each"
              name="unit_weight"
              inputMode="decimal"
              placeholder="1"
              className="w-24"
              required
            />
            {units("unit_weight_unit", "lb")}
          </div>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="min-total">Minimum per order</Label>
          <div className="flex gap-1.5">
            <Input
              id="min-total"
              name="minimum"
              inputMode="decimal"
              placeholder="200"
              className="w-24"
              required
            />
            {units("minimum_unit", "kg")}
          </div>
        </div>
        <div className="flex min-w-60 flex-1 flex-col gap-1.5">
          <Label htmlFor="min-short">Below it they… (optional)</Label>
          <Input
            id="min-short"
            name="short_words"
            maxLength={200}
            placeholder="charge a $30 processing fee"
          />
        </div>
      </div>
      <Result state={state} />
      <SubmitButton variant="outline" pendingText="Saving…" className="sm:w-fit">
        Add this minimum
      </SubmitButton>
    </form>
  );
}
