"use client";

import { useActionState, useState } from "react";
import { FormMessage } from "@/components/ui/form-message";
import { Input, Label, Select } from "@/components/ui/input";
import { SubmitButton } from "@/components/ui/submit-button";
import { SaveButton } from "@/components/ui/save-button";
import { PAUSED_WORDS } from "@/lib/bookings/config";
import { cutoffBoxes } from "@/lib/bookings/online-cutoff";
import {
  addSession,
  cancelSession,
  saveAvailability,
  saveBookingForm,
  saveService,
  saveCustomerRefunds,
  saveOnlineCutoff,
  saveWebsite,
  type BookingsState,
} from "./actions";
import { saveBookingEmails } from "./roster-actions";

const textarea =
  "border-input bg-card placeholder:text-muted-foreground focus-visible:ring-ring w-full rounded-md border px-3 py-2 text-sm outline-none focus-visible:ring-2";

function Result({ state }: { state: BookingsState }) {
  return (
    <>
      <FormMessage>{state.error}</FormMessage>
      <FormMessage kind="success">{state.message}</FormMessage>
    </>
  );
}

export type ServiceValues = {
  id: string;
  kind: "workshop" | "appointment";
  name: string;
  description: string;
  duration_minutes: number;
  price_cents: number;
  capacity: number;
  active: boolean;
  /** Where a workshop happens, shown to customers. */
  location?: string;
};

export function ServiceForm({
  slug,
  service,
  currency,
}: {
  slug: string;
  service?: ServiceValues;
  currency: string;
}) {
  const [state, action] = useActionState(saveService.bind(null, slug, service?.id ?? null), {});
  const [kind, setKind] = useState(service?.kind ?? "workshop");
  return (
    <form action={action} className="flex flex-col gap-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-2">
          <Label htmlFor="service-name">Name</Label>
          <Input
            id="service-name"
            name="name"
            maxLength={80}
            defaultValue={service?.name}
            placeholder="Beginner tufting workshop"
            required
          />
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="service-kind">Kind</Label>
          {service ? (
            <>
              <input type="hidden" name="kind" value={service.kind} />
              <p className="flex h-10 items-center text-sm">
                {service.kind === "workshop" ? "Workshop" : "Appointment"}
              </p>
            </>
          ) : (
            <Select
              id="service-kind"
              name="kind"
              value={kind}
              onChange={(event) => setKind(event.target.value as typeof kind)}
            >
              <option value="workshop">Workshop: set dates, several places</option>
              <option value="appointment">Appointment: one person, from your open hours</option>
            </Select>
          )}
        </div>
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="service-description">Description</Label>
        <textarea
          id="service-description"
          name="description"
          rows={3}
          maxLength={2000}
          defaultValue={service?.description}
          placeholder="What people will make, what to bring, who it's for…"
          className={textarea}
        />
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        <div className="flex flex-col gap-2">
          <Label htmlFor="service-duration">Length (minutes)</Label>
          <Input
            id="service-duration"
            name="duration"
            type="number"
            min={5}
            max={1440}
            step={5}
            defaultValue={service?.duration_minutes ?? 120}
            required
          />
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="service-price">
            Price{kind === "workshop" ? " per place" : ""} ({currency})
          </Label>
          <Input
            id="service-price"
            name="price"
            type="number"
            min={0}
            step="0.01"
            defaultValue={service ? (service.price_cents / 100).toFixed(2) : "0.00"}
            required
          />
        </div>
        {kind === "workshop" && (
          <div className="flex flex-col gap-2">
            <Label htmlFor="service-capacity">Places per date</Label>
            <Input
              id="service-capacity"
              name="capacity"
              type="number"
              min={1}
              max={500}
              defaultValue={service?.capacity ?? 8}
              required
            />
          </div>
        )}
      </div>
      {kind === "workshop" && (
        <div className="flex flex-col gap-2">
          <Label htmlFor="service-location">Where it happens</Label>
          <Input
            id="service-location"
            name="location"
            maxLength={200}
            defaultValue={service?.location ?? ""}
            placeholder="The studio, 2nd floor, 12 Mill Street"
          />
          <p className="text-muted-foreground text-xs">
            Shown to people as they pick a date and in their emails.
          </p>
        </div>
      )}
      {service && (
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="active" defaultChecked={service.active} />
          Show on my booking page
        </label>
      )}
      <Result state={state} />
      <SubmitButton pendingText="Saving…" className="sm:w-fit">
        {service ? "Save changes" : "Add it"}
      </SubmitButton>
    </form>
  );
}

export function AddSessionForm({
  slug,
  serviceId,
  capacity,
  timezone,
  others = [],
  sharesWith = null,
  startPrivate = false,
}: {
  slug: string;
  serviceId: string;
  /** Start with "Private" ticked (from "Add a private class"). */
  startPrivate?: boolean;
  capacity: number;
  timezone: string;
  /** The other workshops, to share a room's places with at the same times. */
  others?: { id: string; name: string }[];
  /** The workshop this one usually shares with, and how many places, if any. */
  sharesWith?: { id: string; limit: number } | null;
}) {
  const [state, action] = useActionState(addSession.bind(null, slug, serviceId), {});
  const [shareWith, setShareWith] = useState(sharesWith?.id ?? "");
  return (
    <form action={action} className="flex flex-col gap-3">
      <div className="grid gap-4 sm:grid-cols-3">
        <div className="flex flex-col gap-2">
          <Label htmlFor="session-day">Date</Label>
          <Input id="session-day" name="day" type="date" required />
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="session-time">Starts at</Label>
          <Input id="session-time" name="time" type="time" required />
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="session-capacity">Places</Label>
          <Input
            id="session-capacity"
            name="capacity"
            type="number"
            min={1}
            max={500}
            defaultValue={capacity}
          />
        </div>
      </div>
      <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
        <div className="flex flex-col gap-2">
          <Label htmlFor="session-weeks">Repeat</Label>
          <Select id="session-weeks" name="weeks" defaultValue="1" className="w-52">
            <option value="1">Just this date</option>
            <option value="4">Weekly, 4 weeks</option>
            <option value="6">Weekly, 6 weeks</option>
            <option value="8">Weekly, 8 weeks</option>
            <option value="12">Weekly, 12 weeks</option>
            <option value="26">Weekly, 26 weeks</option>
          </Select>
        </div>
        <label className="flex h-9 items-center gap-2 text-sm">
          <input type="checkbox" name="private" defaultChecked={startPrivate} />
          Private (not on my booking page)
        </label>
      </div>
      {others.length > 0 && (
        <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
          <div className="flex flex-col gap-2">
            <Label htmlFor="session-share">Share places with</Label>
            <Select
              id="session-share"
              name="share_with"
              value={shareWith}
              onChange={(e) => setShareWith(e.target.value)}
              className="w-72"
            >
              <option value="">No one: this class has its own places</option>
              {others.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}, when it runs at the same time
                </option>
              ))}
            </Select>
          </div>
          {shareWith && (
            <div className="flex flex-col gap-2">
              <Label htmlFor="session-share-limit">Places between them</Label>
              <Input
                id="session-share-limit"
                name="share_limit"
                type="number"
                min={1}
                max={1000}
                defaultValue={sharesWith?.limit ?? capacity}
                className="w-28"
              />
            </div>
          )}
        </div>
      )}
      <p className="text-muted-foreground text-xs">
        Times are in your workspace&apos;s timezone ({timezone.replace(/_/g, " ")}). A weekly repeat
        keeps the same time on the clock all the way through.
      </p>
      <Result state={state} />
      <SubmitButton pendingText="Adding…" variant="outline" className="sm:w-fit">
        Add to the calendar
      </SubmitButton>
    </form>
  );
}

/**
 * "Add a date" from the calendar or the Bookings home: pick the workshop
 * first, then the same form as on the workshop's own page.
 */
export function AddDateAnywhere({
  slug,
  timezone,
  workshops,
  startPrivate,
}: {
  slug: string;
  timezone: string;
  workshops: { id: string; name: string; capacity: number; active: boolean }[];
  startPrivate: boolean;
}) {
  const [picked, setPicked] = useState(workshops.length === 1 ? workshops[0].id : "");
  const workshop = workshops.find((w) => w.id === picked) ?? null;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <Label htmlFor="add-date-workshop">Which workshop?</Label>
        <Select
          id="add-date-workshop"
          value={picked}
          onChange={(e) => setPicked(e.target.value)}
          className="w-full max-w-md"
        >
          <option value="">Pick a workshop</option>
          {workshops.map((w) => (
            <option key={w.id} value={w.id}>
              {w.name}
              {w.active ? "" : " (hidden from your booking page)"}
            </option>
          ))}
        </Select>
      </div>
      {workshop && (
        <AddSessionForm
          key={workshop.id}
          slug={slug}
          serviceId={workshop.id}
          capacity={workshop.capacity}
          timezone={timezone}
          startPrivate={startPrivate}
        />
      )}
    </div>
  );
}

export function CancelSessionForm({ slug, sessionId }: { slug: string; sessionId: string }) {
  const [state, action] = useActionState(cancelSession.bind(null, slug, sessionId), {});
  const [sure, setSure] = useState(false);
  return (
    <form action={action} className="flex flex-col gap-3">
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={sure} onChange={(e) => setSure(e.target.checked)} />
        Yes, call this date off and email everyone who booked
      </label>
      <Result state={state} />
      <SubmitButton
        pendingText="Canceling…"
        variant="outline"
        className="sm:w-fit"
        disabled={!sure}
      >
        Cancel this date
      </SubmitButton>
    </form>
  );
}

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export function AvailabilityForm({
  slug,
  serviceId,
  hours,
}: {
  slug: string;
  serviceId: string;
  /** weekday → ["09:00", "17:00"] */
  hours: Record<number, [string, string]>;
}) {
  const [state, action] = useActionState(saveAvailability.bind(null, slug, serviceId), {});
  return (
    <form action={action} className="flex flex-col gap-3">
      <div className="flex flex-col gap-2">
        {[1, 2, 3, 4, 5, 6, 0].map((weekday) => (
          <div key={weekday} className="flex flex-col gap-1 sm:flex-row sm:items-center sm:gap-2">
            <span className="text-sm font-medium sm:w-28 sm:shrink-0 sm:font-normal">
              {WEEKDAYS[weekday]}
            </span>
            <div className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2">
              <Input
                name={`from_${weekday}`}
                type="time"
                aria-label={`${WEEKDAYS[weekday]} opens`}
                defaultValue={hours[weekday]?.[0]}
                className="min-w-0"
              />
              <span className="text-muted-foreground text-sm">to</span>
              <Input
                name={`to_${weekday}`}
                type="time"
                aria-label={`${WEEKDAYS[weekday]} closes`}
                defaultValue={hours[weekday]?.[1]}
                className="min-w-0"
              />
            </div>
          </div>
        ))}
      </div>
      <p className="text-muted-foreground text-xs">Leave a day empty if you&apos;re closed.</p>
      <Result state={state} />
      <SaveButton pendingText="Saving…" className="sm:w-fit">
        Save hours
      </SaveButton>
    </form>
  );
}

export function BookingQuestionsForm({ slug, questions }: { slug: string; questions: string }) {
  const [state, action] = useActionState(saveBookingForm.bind(null, slug), {});
  return (
    <form action={action} className="flex flex-col gap-3">
      <Label htmlFor="questions">Questions</Label>
      <textarea
        id="questions"
        name="questions"
        rows={5}
        defaultValue={questions}
        placeholder={"Any allergies we should know about?\nPhone number *"}
        className={textarea}
      />
      <p className="text-muted-foreground text-xs">
        One question per line. End a line with * if it must be answered. Name and email are always
        asked.
      </p>
      <Result state={state} />
      <SaveButton pendingText="Saving…" className="sm:w-fit">
        Save questions
      </SaveButton>
    </form>
  );
}

export function WebsiteForm({ slug, origins }: { slug: string; origins: string[] }) {
  const [state, action] = useActionState(saveWebsite.bind(null, slug), {});
  return (
    <form action={action} className="flex flex-col gap-3">
      <Label htmlFor="origins">Your website address</Label>
      <textarea
        id="origins"
        name="origins"
        rows={2}
        defaultValue={origins.join("\n")}
        placeholder="https://yourstudio.com"
        className={textarea}
      />
      <p className="text-muted-foreground text-xs">
        The address people type to reach your site, starting with https. If it works with and
        without www, put both, one per line.
      </p>
      <Result state={state} />
      <SaveButton pendingText="Saving…" className="sm:w-fit">
        Save website
      </SaveButton>
    </form>
  );
}

/** "Stop taking online bookings … before a class starts": hours and minutes. */
export function OnlineCutoffForm({ slug, minutes }: { slug: string; minutes: number }) {
  const [state, action] = useActionState(saveOnlineCutoff.bind(null, slug), {});
  const start = cutoffBoxes(minutes);
  return (
    <form action={action} className="flex flex-col gap-3">
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 text-sm font-medium">
          Stop taking online bookings this long before a class starts
        </legend>
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2">
            <Input
              id="cutoff-hours"
              name="cutoff_hours"
              type="number"
              min={0}
              max={168}
              step={1}
              defaultValue={start.hours}
              className="w-24"
            />
            <Label htmlFor="cutoff-hours">hours</Label>
          </div>
          <div className="flex items-center gap-2">
            <Input
              id="cutoff-minutes"
              name="cutoff_minutes"
              type="number"
              min={0}
              max={59}
              step={1}
              defaultValue={start.minutes}
              className="w-24"
            />
            <Label htmlFor="cutoff-minutes">minutes</Label>
          </div>
        </div>
      </fieldset>
      <p className="text-muted-foreground text-xs">
        Leave both at 0 to take bookings right up until the start. Up to a week. You can still add
        people yourself from a class&apos;s list. Your Eventbrite listings close their own sales,
        and classes sold in your shop use the cut-off under Shop product page.
      </p>
      <Result state={state} />
      <SaveButton pendingText="Saving…" className="sm:w-fit">
        Save
      </SaveButton>
    </form>
  );
}

/** "Customers who cancel get their money back automatically if they cancel at least … hours before". */
export function CustomerRefundsForm({
  slug,
  on,
  hours,
}: {
  slug: string;
  on: boolean;
  hours: number;
}) {
  const [state, action] = useActionState(saveCustomerRefunds.bind(null, slug), {});
  const [ticked, setTicked] = useState(on);
  return (
    <form action={action} className="flex flex-col gap-3">
      <label className="flex items-center gap-2 text-sm font-medium">
        <input
          type="checkbox"
          name="refund_on"
          checked={ticked}
          onChange={(e) => setTicked(e.target.checked)}
        />
        Customers who cancel get their money back automatically
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <Label htmlFor="refund-hours">if they cancel at least</Label>
        <Input
          id="refund-hours"
          name="refund_hours"
          type="number"
          min={0}
          max={720}
          step={1}
          defaultValue={hours}
          disabled={!ticked}
          className="w-24"
        />
        <span className="text-sm">hours before the start</span>
      </div>
      {!ticked && <input type="hidden" name="refund_hours" value={hours} />}
      <p className="text-muted-foreground text-xs">
        Only for bookings paid by card on your booking page. The full amount goes back to their card
        from your Stripe account, and you get an email saying so. Closer to the start, their booking
        page asks them to get in touch with you. Untick it to refund people yourself.
      </p>
      <Result state={state} />
      <SaveButton pendingText="Saving…" className="sm:w-fit">
        Save
      </SaveButton>
    </form>
  );
}

export type EmailSettings = {
  /** "Pause messages to customers". */
  paused?: boolean;
  reminder_hours: number;
  day_of_on: boolean;
  day_of_hours: number;
  day_of_note: string;
  shop_cancel_email: boolean;
  followup_on: boolean;
  followup_hours: number;
  confirmation_note: string;
  reminder_note: string;
  followup_message: string;
};

const LEAD_TIMES: [number, string][] = [
  [2, "2 hours"],
  [12, "12 hours"],
  [24, "1 day"],
  [48, "2 days"],
  [72, "3 days"],
  [168, "1 week"],
];

function LeadTime({ id, name, value }: { id: string; name: string; value: number }) {
  const options = LEAD_TIMES.some(([hours]) => hours === value)
    ? LEAD_TIMES
    : [...LEAD_TIMES, [value, `${value} hours`] as [number, string]];
  return (
    <Select id={id} name={name} defaultValue={String(value)} className="w-40">
      {options.map(([hours, label]) => (
        <option key={hours} value={hours}>
          {label}
        </option>
      ))}
    </Select>
  );
}

export function BookingEmailsForm({ slug, settings }: { slug: string; settings: EmailSettings }) {
  const [state, action] = useActionState(saveBookingEmails.bind(null, slug), {});
  const [followup, setFollowup] = useState(settings.followup_on);
  const [dayOf, setDayOf] = useState(settings.day_of_on);
  const [paused, setPaused] = useState(settings.paused ?? false);
  const read = `${textarea} font-read`;
  return (
    <form action={action} className="flex flex-col gap-5">
      <div
        className={`flex flex-col gap-2 rounded-md border p-3 ${paused ? "border-ochre/60 bg-ochre-soft" : "border-border"}`}
      >
        <label className="flex items-center gap-2 text-sm font-semibold">
          <input
            type="checkbox"
            name="paused"
            checked={paused}
            onChange={(e) => setPaused(e.target.checked)}
          />
          Pause messages to customers
        </label>
        <p className="text-muted-foreground text-xs">
          For a pause while you sort something out, like moving from another booking app.{" "}
          {PAUSED_WORDS.while}
        </p>
        <div className="text-muted-foreground flex flex-col gap-1 text-xs">
          <p className="text-foreground font-semibold">When you untick it:</p>
          <ul className="list-disc pl-4">
            {PAUSED_WORDS.after.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
          <p>{PAUSED_WORDS.presses}</p>
        </div>
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="confirmation-note">Add to the “you&apos;re booked” email</Label>
        <textarea
          id="confirmation-note"
          name="confirmation_note"
          rows={3}
          maxLength={1500}
          defaultValue={settings.confirmation_note}
          placeholder="We're at 12 Mill Lane, up the stairs. Wear clothes you don't mind getting fluffy."
          className={read}
        />
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="reminder-hours">Send a reminder</Label>
        <div className="flex items-center gap-2 text-sm">
          <LeadTime id="reminder-hours" name="reminder_hours" value={settings.reminder_hours} />
          before
        </div>
        <Label htmlFor="reminder-note" className="mt-1">
          Add to the reminder
        </Label>
        <textarea
          id="reminder-note"
          name="reminder_note"
          rows={3}
          maxLength={1500}
          defaultValue={settings.reminder_note}
          placeholder="Doors open 15 minutes early. Parking is free behind the building."
          className={read}
        />
      </div>
      <div className="flex flex-col gap-2">
        <label className="flex items-center gap-2 text-sm font-semibold">
          <input
            type="checkbox"
            name="day_of_on"
            checked={dayOf}
            onChange={(e) => setDayOf(e.target.checked)}
          />
          Send a second, short reminder on the day
        </label>
        {/* Kept in the page while off, so words already written aren't lost. */}
        <div className="flex flex-col gap-2" hidden={!dayOf}>
          <div className="flex items-center gap-2 text-sm">
            <Input
              id="day-of-hours"
              name="day_of_hours"
              type="number"
              min={1}
              max={24}
              defaultValue={settings.day_of_hours}
              className="w-20"
              aria-label="Hours before it starts"
            />
            hours before it starts
          </div>
          <Label htmlFor="day-of-note" className="mt-1">
            Add to the day-of reminder
          </Label>
          <textarea
            id="day-of-note"
            name="day_of_note"
            rows={2}
            maxLength={1500}
            defaultValue={settings.day_of_note}
            placeholder="Running late? Call us on 555 0100. The door is the blue one."
            className={read}
          />
          <p className="text-muted-foreground text-xs">
            It only goes out when it comes after the first reminder, and not to someone who booked
            in those last hours: they&apos;ve just had their confirmation.
          </p>
        </div>
      </div>
      <div className="flex flex-col gap-2">
        <label className="flex items-center gap-2 text-sm font-semibold">
          <input
            type="checkbox"
            name="followup_on"
            checked={followup}
            onChange={(e) => setFollowup(e.target.checked)}
          />
          Send a thank-you afterwards
        </label>
        {followup && (
          <>
            <div className="flex items-center gap-2 text-sm">
              <LeadTime id="followup-hours" name="followup_hours" value={settings.followup_hours} />
              after it ends
            </div>
            <Label htmlFor="followup-message" className="mt-1">
              What it says
            </Label>
            <textarea
              id="followup-message"
              name="followup_message"
              rows={4}
              maxLength={1500}
              defaultValue={settings.followup_message}
              placeholder="Thank you for coming! Tag us in a photo of your rug, and here's 10% off your next workshop: COMEBACK10"
              className={read}
            />
            <p className="text-muted-foreground text-xs">
              Leave it empty for a simple thank-you. People marked as a no-show don&apos;t get it.
            </p>
          </>
        )}
      </div>
      <div className="flex flex-col gap-1">
        <label className="flex items-center gap-2 text-sm font-semibold">
          <input
            type="checkbox"
            name="shop_cancel_email"
            defaultChecked={settings.shop_cancel_email}
          />
          Tell the customer when a refund in your shop cancels their booking
        </label>
        <p className="text-muted-foreground text-xs">
          For workshops sold through your own shop. When the order is refunded or canceled there,
          the place is freed here and they get a short email, as long as the date is still to come.
        </p>
      </div>
      <Result state={state} />
      <SaveButton pendingText="Saving…" className="sm:w-fit">
        Save emails
      </SaveButton>
    </form>
  );
}
