"use client";

import { useActionState } from "react";
import { FormMessage } from "@/components/ui/form-message";
import { Input, Label, Select } from "@/components/ui/input";
import { SubmitButton } from "@/components/ui/submit-button";
import {
  endPlanGrant,
  endToolGrant,
  requeueSync,
  setChosenModules,
  setPlanGrant,
  setToolGrant,
  type AdminState,
} from "./actions";
import { applyDiscount, removeDiscount } from "./discount-actions";

function Outcome({ state }: { state: AdminState }) {
  return (
    <>
      <FormMessage>{state.error}</FormMessage>
      <FormMessage kind="success">{state.done}</FormMessage>
    </>
  );
}

export function PlanGrantForm({
  tenantId,
  plans,
  current,
}: {
  tenantId: string;
  plans: { key: string; name: string }[];
  current: { plan: string; endsOn: string } | null;
}) {
  const [state, action] = useActionState<AdminState, FormData>(
    setPlanGrant.bind(null, tenantId),
    {},
  );
  return (
    <form action={action} className="flex flex-col gap-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="flex flex-col gap-1">
          <Label htmlFor="grant-plan">Plan</Label>
          <Select id="grant-plan" name="plan" defaultValue={current?.plan ?? "growth"} required>
            {plans.map((plan) => (
              <option key={plan.key} value={plan.key}>
                {plan.name}
              </option>
            ))}
          </Select>
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor="grant-ends">Ends on (optional)</Label>
          <Input id="grant-ends" name="ends_on" type="date" defaultValue={current?.endsOn ?? ""} />
        </div>
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor="grant-note">Why (kept in the record below)</Label>
        <Input
          id="grant-note"
          name="note"
          required
          maxLength={500}
          placeholder="Our own shop, a thank-you month, a longer trial…"
        />
      </div>
      <SubmitButton pendingText="Saving…" className="sm:w-fit">
        {current ? "Change internal plan" : "Give internal plan"}
      </SubmitButton>
      <Outcome state={state} />
    </form>
  );
}

export function EndGrantForm({ tenantId, name }: { tenantId: string; name: string }) {
  const [state, action] = useActionState<AdminState, FormData>(
    endPlanGrant.bind(null, tenantId),
    {},
  );
  return (
    <form
      action={action}
      onSubmit={(event) => {
        if (
          !window.confirm(
            `End the internal plan for ${name} now? It goes back to whatever its Stripe subscription says.`,
          )
        ) {
          event.preventDefault();
        }
      }}
      className="border-border flex flex-col gap-3 border-t pt-4"
    >
      <div className="flex flex-col gap-1">
        <Label htmlFor="end-note">End it early: why?</Label>
        <Input id="end-note" name="note" required maxLength={500} />
      </div>
      <SubmitButton
        variant="danger"
        pendingText="Ending…"
        className="border-brick/30 border sm:w-fit"
      >
        End internal plan now
      </SubmitButton>
      <Outcome state={state} />
    </form>
  );
}

export function RequeueSyncButton({
  tenantId,
  connectionId,
  provider,
}: {
  tenantId: string;
  connectionId: string;
  provider: string;
}) {
  const [state, action] = useActionState<AdminState, FormData>(
    requeueSync.bind(null, tenantId, connectionId),
    {},
  );
  return (
    <form
      action={action}
      onSubmit={(event) => {
        if (!window.confirm(`Queue a fresh ${provider} sync for this workspace?`)) {
          event.preventDefault();
        }
      }}
      className="flex flex-col gap-2"
    >
      <SubmitButton variant="outline" size="sm" pendingText="Queuing…" className="w-fit">
        Sync again
      </SubmitButton>
      <Outcome state={state} />
    </form>
  );
}

/**
 * Turns one tool on as an extra, or changes the extra's end date. Folded
 * away under a small button on each row of "What they can use today".
 */
export function ToolGrantForm({
  tenantId,
  tool,
  name,
  current,
}: {
  tenantId: string;
  tool: string;
  name: string;
  current: { endsOn: string } | null;
}) {
  const [state, action] = useActionState<AdminState, FormData>(
    setToolGrant.bind(null, tenantId, tool),
    {},
  );
  const id = `extra-${tool}`;
  return (
    <details className="group">
      <summary className="text-link w-fit cursor-pointer text-xs underline underline-offset-2">
        {current ? "Change extra" : "Add as an extra"}
      </summary>
      <form action={action} className="mt-2 flex flex-col gap-2">
        <div className="grid gap-2 sm:grid-cols-2">
          <div className="flex flex-col gap-1">
            <Label htmlFor={`${id}-ends`}>Ends on (optional)</Label>
            <Input
              id={`${id}-ends`}
              name="ends_on"
              type="date"
              defaultValue={current?.endsOn ?? ""}
            />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor={`${id}-note`}>Why</Label>
            <Input
              id={`${id}-note`}
              name="note"
              required
              maxLength={500}
              placeholder="Trying Stock for a month…"
            />
          </div>
        </div>
        <SubmitButton variant="outline" size="sm" pendingText="Saving…" className="w-fit">
          {current ? `Save ${name} extra` : `Turn ${name} on`}
        </SubmitButton>
        <Outcome state={state} />
      </form>
    </details>
  );
}

export function EndToolGrantForm({
  tenantId,
  tool,
  name,
  workspace,
}: {
  tenantId: string;
  tool: string;
  name: string;
  workspace: string;
}) {
  const [state, action] = useActionState<AdminState, FormData>(
    endToolGrant.bind(null, tenantId, tool),
    {},
  );
  const id = `end-extra-${tool}`;
  return (
    <details className="group">
      <summary className="text-link w-fit cursor-pointer text-xs underline underline-offset-2">
        End extra
      </summary>
      <form
        action={action}
        onSubmit={(event) => {
          if (
            !window.confirm(
              `End the ${name} extra for ${workspace} now? ${name} then follows their plan alone.`,
            )
          ) {
            event.preventDefault();
          }
        }}
        className="mt-2 flex flex-col gap-2"
      >
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-note`}>Why</Label>
          <Input id={`${id}-note`} name="note" required maxLength={500} />
        </div>
        <SubmitButton
          variant="danger"
          size="sm"
          pendingText="Ending…"
          className="border-brick/30 w-fit border"
        >
          End {name} extra now
        </SubmitButton>
        <Outcome state={state} />
      </form>
    </details>
  );
}

/** The workspace's own pick of tools, on plans with a choice (Starter). */
export function ChosenModulesForm({
  tenantId,
  options,
  current,
  choices,
}: {
  tenantId: string;
  options: { key: string; name: string }[];
  current: string[];
  choices: number;
}) {
  const [state, action] = useActionState<AdminState, FormData>(
    setChosenModules.bind(null, tenantId),
    {},
  );
  return (
    <form action={action} className="border-border flex flex-col gap-3 border-t pt-4">
      {choices === 1 ? (
        <div className="flex flex-col gap-1">
          <Label htmlFor="chosen-module">Their pick</Label>
          <Select id="chosen-module" name="module" defaultValue={current[0] ?? ""}>
            <option value="">None yet</option>
            {options.map((option) => (
              <option key={option.key} value={option.key}>
                {option.name}
              </option>
            ))}
          </Select>
        </div>
      ) : (
        <fieldset className="flex flex-col gap-1">
          <legend className="text-label mb-1 font-medium">Their pick (up to {choices})</legend>
          {options.map((option) => (
            <label key={option.key} className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                name="module"
                value={option.key}
                defaultChecked={current.includes(option.key)}
              />
              {option.name}
            </label>
          ))}
        </fieldset>
      )}
      <div className="flex flex-col gap-1">
        <Label htmlFor="chosen-note">Why (kept in the record below)</Label>
        <Input id="chosen-note" name="note" required maxLength={500} />
      </div>
      <SubmitButton variant="outline" pendingText="Saving…" className="sm:w-fit">
        Set their pick
      </SubmitButton>
      <Outcome state={state} />
    </form>
  );
}

/** Puts one of the Stripe account's coupons on the workspace's subscription. */
export function ApplyDiscountForm({
  tenantId,
  coupons,
  replacing,
}: {
  tenantId: string;
  coupons: { id: string; label: string }[];
  replacing: boolean;
}) {
  const [state, action] = useActionState<AdminState, FormData>(
    applyDiscount.bind(null, tenantId),
    {},
  );
  if (coupons.length === 0) {
    return (
      <p className="text-muted-foreground text-sm">
        The Stripe account has no coupons that can still be used. Make one in Stripe first (see
        docs/admin.md), then reload this page.
      </p>
    );
  }
  return (
    <form action={action} className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <Label htmlFor="discount-coupon">Coupon</Label>
        <Select id="discount-coupon" name="coupon" required defaultValue="">
          <option value="" disabled>
            Pick a coupon
          </option>
          {coupons.map((coupon) => (
            <option key={coupon.id} value={coupon.id}>
              {coupon.label}
            </option>
          ))}
        </Select>
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor="discount-note">Why (kept in the record below)</Label>
        <Input
          id="discount-note"
          name="note"
          required
          maxLength={500}
          placeholder="Founding customer, a maker group's rate…"
        />
      </div>
      <SubmitButton variant="outline" pendingText="Applying…" className="sm:w-fit">
        {replacing ? "Replace the discount" : "Apply discount"}
      </SubmitButton>
      <Outcome state={state} />
    </form>
  );
}

/** Takes the discount off the workspace's subscription. */
export function RemoveDiscountForm({ tenantId, name }: { tenantId: string; name: string }) {
  const [state, action] = useActionState<AdminState, FormData>(
    removeDiscount.bind(null, tenantId),
    {},
  );
  return (
    <form
      action={action}
      onSubmit={(event) => {
        if (
          !window.confirm(
            `Take the discount off ${name}'s subscription? Their next invoice is at the full price.`,
          )
        ) {
          event.preventDefault();
        }
      }}
      className="border-border flex flex-col gap-3 border-t pt-4"
    >
      <div className="flex flex-col gap-1">
        <Label htmlFor="remove-discount-note">Remove it: why?</Label>
        <Input id="remove-discount-note" name="note" required maxLength={500} />
      </div>
      <SubmitButton
        variant="danger"
        pendingText="Removing…"
        className="border-brick/30 border sm:w-fit"
      >
        Remove discount
      </SubmitButton>
      <Outcome state={state} />
    </form>
  );
}
