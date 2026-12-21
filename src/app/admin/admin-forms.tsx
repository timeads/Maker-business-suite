"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { FormMessage } from "@/components/ui/form-message";
import { Input, Label, Select, Textarea } from "@/components/ui/input";
import { SubmitButton } from "@/components/ui/submit-button";
import {
  createCustomerInvite,
  endPlanGrant,
  endToolGrant,
  requeueSync,
  revokeCustomerInvite,
  setChosenModules,
  setPlanGrant,
  setToolGrant,
  setToolsOff,
  type AdminState,
} from "./actions";

function Outcome({ state }: { state: AdminState }) {
  return (
    <>
      <FormMessage>{state.error}</FormMessage>
      <FormMessage kind="success">{state.done}</FormMessage>
      {state.copy && (
        <Input
          readOnly
          value={state.copy}
          aria-label="Sign-up link to send"
          onFocus={(event) => event.currentTarget.select()}
        />
      )}
      {state.link && (
        <Link
          href={state.link.href}
          className="text-link w-fit text-sm underline underline-offset-2"
        >
          {state.link.label}
        </Link>
      )}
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

/**
 * Which tools a workspace sees: a tick per tool that can be switched off.
 * Unticked tools are off for everyone in it, whatever the plan says.
 */
export function ToolsOffForm({
  tenantId,
  tools,
}: {
  tenantId: string;
  tools: { key: string; name: string; off: boolean; onPlan: boolean }[];
}) {
  const [state, action] = useActionState<AdminState, FormData>(
    setToolsOff.bind(null, tenantId),
    {},
  );
  return (
    <form action={action} className="flex flex-col gap-3">
      <fieldset className="grid gap-2 sm:grid-cols-2">
        <legend className="text-label mb-1 font-medium">Show these tools</legend>
        {tools.map((tool) => (
          <label key={tool.key} className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="on" value={tool.key} defaultChecked={!tool.off} />
            <span>
              {tool.name}
              {!tool.onPlan && !tool.off && (
                <span className="text-muted-foreground"> (not on their plan yet)</span>
              )}
            </span>
          </label>
        ))}
      </fieldset>
      <div className="flex flex-col gap-1">
        <Label htmlFor="tools-off-note">Why (kept in the record below)</Label>
        <Input id="tools-off-note" name="note" required maxLength={500} />
      </div>
      <SubmitButton variant="outline" pendingText="Saving…" className="sm:w-fit">
        Save which tools they see
      </SubmitButton>
      <Outcome state={state} />
    </form>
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

/**
 * Invites a new customer by email with their plan decided up front. On plans
 * with a choice of tools (Starter), the pick can be set here too, or left for
 * them to make in Billing.
 */
export function CustomerInviteForm({
  plans,
}: {
  plans: {
    key: string;
    name: string;
    choices: number;
    options: { key: string; name: string }[];
  }[];
}) {
  const [state, action] = useActionState<AdminState, FormData>(createCustomerInvite, {});
  const [planKey, setPlanKey] = useState(plans[0]?.key ?? "");
  const plan = plans.find((p) => p.key === planKey);
  return (
    <form action={action} className="flex flex-col gap-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="flex flex-col gap-1">
          <Label htmlFor="invite-email">Their email</Label>
          <Input
            id="invite-email"
            name="email"
            type="email"
            required
            autoComplete="off"
            maxLength={254}
            placeholder="name@example.com"
          />
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor="invite-plan">Plan</Label>
          <Select
            id="invite-plan"
            name="plan"
            value={planKey}
            onChange={(event) => setPlanKey(event.target.value)}
            required
          >
            {plans.map((p) => (
              <option key={p.key} value={p.key}>
                {p.name}
              </option>
            ))}
          </Select>
        </div>
        {plan && plan.choices > 0 && (
          <div className="flex flex-col gap-1">
            {plan.choices === 1 ? (
              <>
                <Label htmlFor="invite-module">Their pick</Label>
                <Select id="invite-module" name="module" defaultValue="">
                  <option value="">Let them choose</option>
                  {plan.options.map((option) => (
                    <option key={option.key} value={option.key}>
                      {option.name}
                    </option>
                  ))}
                </Select>
              </>
            ) : (
              <fieldset className="flex flex-col gap-1">
                <legend className="text-label mb-1 font-medium">
                  Their pick (up to {plan.choices}, or none to let them choose)
                </legend>
                {plan.options.map((option) => (
                  <label key={option.key} className="flex items-center gap-2 text-sm">
                    <input type="checkbox" name="module" value={option.key} />
                    {option.name}
                  </label>
                ))}
              </fieldset>
            )}
          </div>
        )}
        <div className="flex flex-col gap-1">
          <Label htmlFor="invite-ends">Plan ends on (optional)</Label>
          <Input id="invite-ends" name="ends_on" type="date" />
        </div>
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor="invite-note">Why (kept in the record, not sent)</Label>
        <Input
          id="invite-note"
          name="note"
          required
          maxLength={500}
          placeholder="First test customer, a friend's studio…"
        />
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor="invite-message">A few words for the email (optional)</Label>
        <Textarea
          id="invite-message"
          name="message"
          rows={3}
          maxLength={1000}
          placeholder="Hi! Here's the booking app I mentioned…"
        />
      </div>
      <SubmitButton pendingText="Inviting…" className="sm:w-fit">
        Send invite
      </SubmitButton>
      <Outcome state={state} />
    </form>
  );
}

export function RevokeInviteButton({ inviteId, email }: { inviteId: string; email: string }) {
  const [state, action] = useActionState<AdminState, FormData>(
    revokeCustomerInvite.bind(null, inviteId),
    {},
  );
  return (
    <form
      action={action}
      onSubmit={(event) => {
        if (
          !window.confirm(
            `Withdraw the invite for ${email}? They can still sign up, without the plan.`,
          )
        ) {
          event.preventDefault();
        }
      }}
      className="flex flex-col gap-2"
    >
      <SubmitButton variant="outline" size="sm" pendingText="Withdrawing…" className="w-fit">
        Withdraw
      </SubmitButton>
      <Outcome state={state} />
    </form>
  );
}
