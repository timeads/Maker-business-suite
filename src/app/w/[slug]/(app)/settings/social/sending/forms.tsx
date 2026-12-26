"use client";

import { useActionState, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { FormMessage } from "@/components/ui/form-message";
import { Input, Label, Textarea } from "@/components/ui/input";
import { SaveButton } from "@/components/ui/save-button";
import { SubmitButton } from "@/components/ui/submit-button";
import { checkDomain, saveSending, setAutoAdd, setUpDomain, type SendingState } from "./actions";

export type SendingSettings = {
  sender_name: string;
  sender_email: string;
  reply_to: string;
  mailing_address: string;
  track_opens: boolean;
  track_clicks: boolean;
};

/** Who emails come from, where replies go, the postal address, and tracking. */
export function SendingForm({ slug, settings }: { slug: string; settings: SendingSettings }) {
  const [state, action] = useActionState(saveSending.bind(null, slug), {} as SendingState);
  const [sender, setSender] = useState(settings.sender_email);
  return (
    <form action={action} className="flex flex-col gap-5">
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="sender-name">Sender name</Label>
          <Input
            id="sender-name"
            name="sender_name"
            maxLength={80}
            defaultValue={settings.sender_name}
            placeholder="Your business's name"
          />
          <p className="text-muted-foreground text-xs">What people see in their inbox.</p>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="sender-email">Sender address</Label>
          <Input
            id="sender-email"
            name="sender_email"
            type="email"
            maxLength={254}
            defaultValue={settings.sender_email}
            onChange={(event) => setSender(event.target.value.trim())}
            placeholder="me@yourbusiness.com"
            autoComplete="off"
          />
          <p className="text-muted-foreground text-xs">
            An address on your own domain, not a Gmail or Yahoo one. Your emails come from it.
          </p>
        </div>
      </div>
      <div className="flex flex-col gap-1.5 sm:max-w-md">
        <Label htmlFor="reply-to">
          Reply-to address <span className="text-muted-foreground font-normal">(optional)</span>
        </Label>
        <Input
          id="reply-to"
          name="reply_to"
          type="email"
          maxLength={254}
          defaultValue={settings.reply_to}
          placeholder={sender || "Same as the sender address"}
          autoComplete="off"
        />
        <p className="text-muted-foreground text-xs">
          When someone presses Reply, their answer goes here. Leave it empty to get replies at your
          sender address, or use another, like your help desk&apos;s address.
        </p>
      </div>
      <div className="flex flex-col gap-1.5 sm:max-w-md">
        <Label htmlFor="mailing-address">Postal mailing address</Label>
        <Textarea
          id="mailing-address"
          name="mailing_address"
          rows={3}
          maxLength={400}
          defaultValue={settings.mailing_address}
          placeholder={"Your business\n123 Main St\nPhiladelphia, PA 19123"}
        />
        <p className="text-muted-foreground text-xs">
          The law (CAN-SPAM) asks for a real postal address at the bottom of every marketing email.
          A PO box is fine. You need one before your first send.
        </p>
      </div>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-sm font-semibold">Tracking</legend>
        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            name="track_opens"
            defaultChecked={settings.track_opens}
            className="mt-1"
          />
          <span>Count who opens my emails</span>
        </label>
        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            name="track_clicks"
            defaultChecked={settings.track_clicks}
            className="mt-1"
          />
          <span>Count who clicks the links</span>
        </label>
        <p className="text-muted-foreground text-xs">
          Both are off unless you turn them on. Opens are a rough guide: many email apps hide them.
          Counting clicks sends links through a tracking address first.
        </p>
      </fieldset>
      <FormMessage>{state.error}</FormMessage>
      <FormMessage kind="success">{state.message}</FormMessage>
      <SaveButton pendingText="Saving…" className="sm:w-fit">
        Save
      </SaveButton>
    </form>
  );
}

/** "Set up my domain" or "Check again": one outlined button and what it answered. */
export function DomainButton({ slug, kind }: { slug: string; kind: "set-up" | "check" }) {
  const run = kind === "set-up" ? setUpDomain : checkDomain;
  const [state, action] = useActionState(run.bind(null, slug), {} as SendingState);
  return (
    <form action={action} className="flex flex-col gap-3">
      <SubmitButton
        variant="outline"
        className="sm:w-fit"
        pendingText={kind === "set-up" ? "Setting up…" : "Checking…"}
      >
        {kind === "set-up" ? "Set up my domain" : "Check again"}
      </SubmitButton>
      <FormMessage>{state.error}</FormMessage>
      <FormMessage kind="success">{state.message}</FormMessage>
    </form>
  );
}

/** Copies one DNS value, and says so. */
export function CopyButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      aria-label={`Copy ${label}`}
      onClick={() => {
        void navigator.clipboard?.writeText(value).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 2000);
        });
      }}
    >
      {copied ? "Copied" : "Copy"}
    </Button>
  );
}

/**
 * "Add people who book to my list". Turning it on first asks about the
 * people who booked before, with how many there are: add them too, or only
 * from now on.
 */
export function AutoAddSwitch({
  slug,
  on,
  earlier,
}: {
  slug: string;
  on: boolean;
  /** People from earlier bookings who aren't on the list yet. */
  earlier: number;
}) {
  const [asking, setAsking] = useState(false);
  const [state, setState] = useState<SendingState>({});
  const [busy, start] = useTransition();
  const go = (next: boolean, backfill: boolean) =>
    start(async () => {
      const answer = await setAutoAdd(slug, next, backfill);
      setState(answer);
      if (!answer.error) setAsking(false);
    });
  const people = `${earlier.toLocaleString("en-US")} ${earlier === 1 ? "person" : "people"}`;

  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm">
        {on
          ? "On. People who book a class online or through Eventbrite join your list."
          : "Off. People who book aren't added to your list."}
      </p>
      {on ? (
        <Button
          type="button"
          variant="outline"
          className="sm:w-fit"
          disabled={busy}
          onClick={() => go(false, false)}
        >
          {busy ? "Turning off…" : "Turn off"}
        </Button>
      ) : asking ? (
        <div className="border-border bg-sunken flex flex-col gap-3 rounded-lg border p-4">
          {earlier > 0 ? (
            <p className="text-sm">
              <strong>{people}</strong> booked before and {earlier === 1 ? "isn't" : "aren't"} on
              your list yet. Add {earlier === 1 ? "them" : "them all"} now too? People who
              unsubscribed, bounced or marked you as spam are never added back.
            </p>
          ) : (
            <p className="text-sm">
              Nobody from earlier bookings is waiting to be added, so this starts with the next
              booking.
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            {earlier > 0 && (
              <Button type="button" variant="dark" disabled={busy} onClick={() => go(true, true)}>
                {busy ? "Adding…" : `Turn on and add ${people}`}
              </Button>
            )}
            <Button type="button" variant="outline" disabled={busy} onClick={() => go(true, false)}>
              {earlier > 0 ? "Only from now on" : "Turn on"}
            </Button>
            <Button type="button" variant="ghost" disabled={busy} onClick={() => setAsking(false)}>
              Cancel
            </Button>
          </div>
        </div>
      ) : (
        <Button
          type="button"
          variant="outline"
          className="sm:w-fit"
          onClick={() => {
            setState({});
            setAsking(true);
          }}
        >
          Turn on
        </Button>
      )}
      <FormMessage>{state.error}</FormMessage>
      <FormMessage kind="success">{state.message}</FormMessage>
    </div>
  );
}
