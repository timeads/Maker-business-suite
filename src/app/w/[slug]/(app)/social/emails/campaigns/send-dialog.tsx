"use client";

import { useEffect, useId, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { SetupChecklist } from "@/components/email-list/setup-checklist";
import { Button } from "@/components/ui/button";
import { FormMessage } from "@/components/ui/form-message";
import { Input } from "@/components/ui/input";
import type { Audience } from "@/lib/email-list/audience";
import { utcToZoned, whenWords, zoneLabel, zonedToUtc } from "@/lib/email-list/schedule-time";
import { countAudience, prepareSend, sendCampaign, sendTestEmail, type SendSetup } from "./actions";

type Kind = Audience["kind"];

const people = (n: number) => `${n.toLocaleString("en-US")} ${n === 1 ? "person" : "people"}`;

/** Tomorrow at 9:00 AM on the workspace's clock: the schedule's first guess. */
function tomorrowMorning(zone: string): { date: string; time: string } {
  const local = utcToZoned(new Date(Date.now() + 86_400_000).toISOString(), zone);
  return { date: local?.date ?? "", time: "09:00" };
}

/**
 * "Send…" on an email: who it goes to (with a live count), the subject and
 * preview line, a test to yourself, then Send now or Schedule, and a last
 * check that says exactly how many people it goes to.
 */
export function SendDialog({
  slug,
  emailId,
  title,
}: {
  slug: string;
  emailId: string;
  title: string;
}) {
  const router = useRouter();
  const sheet = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [setup, setSetup] = useState<SendSetup | null>(null);
  const [loadError, setLoadError] = useState("");
  const [loading, startLoading] = useTransition();

  const [kind, setKind] = useState<Kind>("all");
  const [sessionId, setSessionId] = useState("");
  const [tag, setTag] = useState("");
  const [subject, setSubject] = useState("");
  const [previewText, setPreviewText] = useState("");
  const [whenKind, setWhenKind] = useState<"now" | "later">("now");
  const [date, setDate] = useState("");
  const [time, setTime] = useState("09:00");

  // The last count, and which choice it was for; a different choice is still counting.
  const [counted, setCounted] = useState<{ key: string; count: number | null; error: string }>({
    key: "",
    count: null,
    error: "",
  });
  // The clock, read when the person acts (not while drawing).
  const [now, setNow] = useState(0);

  const [step, setStep] = useState<"compose" | "confirm">("compose");
  const [confirmCount, setConfirmCount] = useState<number | null>(null);
  const [campaignId, setCampaignId] = useState<string | null>(null);
  // One key for this dialog's press: pressing again after a lost answer
  // finds the same campaign instead of sending a second one.
  const [requestKey] = useState(() => crypto.randomUUID());
  const [error, setError] = useState("");
  const [testWords, setTestWords] = useState<{ ok: boolean; words: string } | null>(null);
  const [busy, startBusy] = useTransition();

  const audience: Audience | null =
    kind === "session"
      ? sessionId
        ? { kind: "session", session_id: sessionId }
        : null
      : kind === "tag"
        ? tag.trim()
          ? { kind: "tag", tag: tag.trim() }
          : null
        : { kind };
  const audienceKey = JSON.stringify(audience);
  const counting = audience !== null && counted.key !== audienceKey;
  const count = audience !== null && !counting ? counted.count : null;
  const countError = audience !== null && !counting ? counted.error : "";

  function open() {
    sheet.current?.showModal();
    setNow(Date.now());
    setStep("compose");
    setError("");
    setTestWords(null);
    if (setup) return;
    startLoading(async () => {
      const answer = await prepareSend(slug, emailId);
      if ("error" in answer) {
        setLoadError(answer.error);
        return;
      }
      setSetup(answer.setup);
      setSubject(answer.setup.subject);
      setPreviewText(answer.setup.previewText);
      setDate(tomorrowMorning(answer.setup.timezone).date);
      setSessionId(answer.setup.classDates[0]?.id ?? "");
    });
  }

  // The live count, a moment after the choice settles.
  useEffect(() => {
    if (!setup) return;
    const chosen = JSON.parse(audienceKey) as Audience | null;
    if (!chosen) return;
    let live = true;
    const timer = setTimeout(async () => {
      const answer = await countAudience(slug, chosen);
      if (!live) return;
      setCounted(
        "error" in answer
          ? { key: audienceKey, count: null, error: answer.error }
          : { key: audienceKey, count: answer.count, error: "" },
      );
    }, 300);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [audienceKey, setup, slug]);

  const zone = setup?.timezone ?? "UTC";
  const moment = whenKind === "later" ? zonedToUtc(date, time, zone) : null;
  const ready = setup !== null && setup.problem === null;
  const canGo =
    ready &&
    audience !== null &&
    subject.trim() !== "" &&
    count !== null &&
    count > 0 &&
    !counting &&
    (whenKind === "now" || (moment !== null && Date.parse(moment.iso) > now));

  function review() {
    if (!audience) return;
    setError("");
    startBusy(async () => {
      // Counted again right before asking, so the number is the real one.
      const answer = await countAudience(slug, audience);
      if ("error" in answer) {
        setError(answer.error);
        return;
      }
      setCounted({ key: audienceKey, count: answer.count, error: "" });
      if (answer.count === 0) {
        setError("Nobody is in that group right now.");
        return;
      }
      setConfirmCount(answer.count);
      setStep("confirm");
    });
  }

  function go() {
    if (!audience) return;
    setError("");
    startBusy(async () => {
      let answer: Awaited<ReturnType<typeof sendCampaign>>;
      try {
        answer = await sendCampaign(slug, {
          emailId,
          campaignId,
          requestKey,
          subject,
          previewText,
          audience,
          when: whenKind === "now" ? { kind: "now" } : { kind: "later", date, time },
        });
      } catch {
        setError("We couldn't tell whether that went through. Press again: it won't go twice.");
        return;
      }
      if ("error" in answer) {
        if (answer.campaignId) setCampaignId(answer.campaignId);
        setError(answer.error);
        return;
      }
      sheet.current?.close();
      router.push(`/w/${slug}/social/emails/campaigns/${answer.id}`);
    });
  }

  function test() {
    setTestWords(null);
    startBusy(async () => {
      setTestWords(
        await sendTestEmail(slug, {
          emailId,
          subject,
          previewText,
          audience: audience ?? { kind: "all" },
        }),
      );
    });
  }

  const whenText =
    whenKind === "now" || !moment
      ? "now"
      : `on ${whenWords(moment.iso, zone)} (${zoneLabel(zone, new Date(moment.iso))})`;

  return (
    <>
      <Button type="button" variant="ghost" size="sm" onClick={open}>
        Send…
      </Button>
      <dialog
        ref={sheet}
        aria-labelledby={titleId}
        onClick={(event) => {
          if (event.target === sheet.current && !busy) sheet.current?.close();
        }}
        onCancel={(event) => {
          if (busy) event.preventDefault();
        }}
        className="border-border bg-card text-foreground backdrop:bg-teal/40 m-auto max-h-[calc(100dvh-2rem)] w-[min(36rem,calc(100vw-2rem))] overflow-y-auto rounded-2xl border p-0 shadow-lg"
      >
        <div className="flex flex-col gap-4 p-5">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h2 id={titleId} className="text-title-sm font-display">
                Send to your list
              </h2>
              <p className="text-muted-foreground text-meta truncate">{title}</p>
            </div>
            <button
              type="button"
              onClick={() => sheet.current?.close()}
              disabled={busy}
              aria-label="Close"
              className="text-muted-foreground hover:text-foreground -mt-1 -mr-1 rounded-full px-2 text-xl leading-none"
            >
              ×
            </button>
          </div>

          {loadError ? (
            <FormMessage>{loadError}</FormMessage>
          ) : !setup ? (
            <p className="text-muted-foreground text-sm">{loading ? "Getting ready…" : ""}</p>
          ) : step === "confirm" && confirmCount !== null ? (
            <div className="flex flex-col gap-4" data-testid="send-confirm">
              <p className="text-title-sm">
                {whenKind === "now"
                  ? `Send to ${people(confirmCount)} now?`
                  : `Send to ${people(confirmCount)} ${whenText}?`}
              </p>
              <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
                <dt className="text-muted-foreground">Subject</dt>
                <dd className="min-w-0 break-words">{subject}</dd>
                <dt className="text-muted-foreground">From</dt>
                <dd className="min-w-0 break-words">{setup.from}</dd>
                <dt className="text-muted-foreground">Replies go to</dt>
                <dd className="min-w-0 break-words">{setup.replyTo}</dd>
              </dl>
              {kind === "session" && (
                <p className="bg-note rounded-md px-3 py-2 text-sm">
                  This goes to everyone booked on that date, even people who unsubscribed from your
                  news. Keep it to news about the class.
                </p>
              )}
              <FormMessage>{error}</FormMessage>
              <div className="flex flex-wrap justify-end gap-2">
                <Button
                  type="button"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => setStep("compose")}
                >
                  Back
                </Button>
                <Button type="button" disabled={busy} onClick={go}>
                  {busy ? "Working…" : whenKind === "now" ? "Send now" : "Schedule"}
                </Button>
              </div>
            </div>
          ) : (
            <div className="flex flex-col gap-4">
              {!ready && <SetupChecklist slug={slug} steps={setup.steps} canManage />}

              <fieldset className="flex flex-col gap-2">
                <legend className="text-label mb-1 font-semibold">Who it goes to</legend>
                <Choice
                  name={`${titleId}-audience`}
                  checked={kind === "all"}
                  onChange={() => setKind("all")}
                  label="Everyone subscribed"
                />
                <Choice
                  name={`${titleId}-audience`}
                  checked={kind === "booked"}
                  onChange={() => setKind("booked")}
                  label="Subscribed people who've booked before"
                />
                <Choice
                  name={`${titleId}-audience`}
                  checked={kind === "tag"}
                  onChange={() => setKind("tag")}
                  label="Subscribed people with a tag"
                />
                {kind === "tag" && (
                  <div className="ml-6">
                    <Input
                      aria-label="Tag"
                      list={`${titleId}-tags`}
                      value={tag}
                      maxLength={40}
                      placeholder={setup.tags[0] ? `For example, ${setup.tags[0]}` : "A tag"}
                      onChange={(event) => setTag(event.target.value)}
                    />
                    <datalist id={`${titleId}-tags`}>
                      {setup.tags.map((each) => (
                        <option key={each} value={each} />
                      ))}
                    </datalist>
                  </div>
                )}
                <Choice
                  name={`${titleId}-audience`}
                  checked={kind === "session"}
                  onChange={() => setKind("session")}
                  label="The people booked on one class date"
                  note="Only for news about that class, like “parking has changed tonight”. It goes to that date's bookings, even people who unsubscribed from your news."
                />
                {kind === "session" && (
                  <div className="ml-6">
                    {setup.classDates.length === 0 ? (
                      <p className="text-muted-foreground text-sm">
                        No class dates with bookings in the last two weeks or the next three months.
                      </p>
                    ) : (
                      <select
                        aria-label="Class date"
                        value={sessionId}
                        onChange={(event) => setSessionId(event.target.value)}
                        className="border-input bg-card h-10 w-full rounded-full border px-3 text-sm"
                      >
                        {setup.classDates.some((d) => d.upcoming) && (
                          <optgroup label="Coming up">
                            {setup.classDates
                              .filter((d) => d.upcoming)
                              .map((d) => (
                                <option key={d.id} value={d.id}>
                                  {d.label}
                                </option>
                              ))}
                          </optgroup>
                        )}
                        {setup.classDates.some((d) => !d.upcoming) && (
                          <optgroup label="Recent">
                            {setup.classDates
                              .filter((d) => !d.upcoming)
                              .map((d) => (
                                <option key={d.id} value={d.id}>
                                  {d.label}
                                </option>
                              ))}
                          </optgroup>
                        )}
                      </select>
                    )}
                  </div>
                )}
                <p className="text-sm" aria-live="polite" data-testid="audience-count">
                  {countError ? (
                    <span className="text-brick">{countError}</span>
                  ) : counting || (audience && count === null) ? (
                    <span className="text-muted-foreground">Counting…</span>
                  ) : count !== null ? (
                    <span className="font-semibold">
                      {count === 0 ? "Nobody in this group yet" : `${people(count)} right now`}
                    </span>
                  ) : null}
                </p>
              </fieldset>

              <label className="flex flex-col gap-1 text-sm">
                <span className="font-semibold">Subject</span>
                <Input
                  value={subject}
                  maxLength={200}
                  onChange={(event) => setSubject(event.target.value)}
                />
              </label>
              <label className="flex flex-col gap-1 text-sm">
                <span className="font-semibold">Preview text</span>
                <span className="text-muted-foreground text-meta">
                  The line most inboxes show after the subject.
                </span>
                <Input
                  value={previewText}
                  maxLength={200}
                  onChange={(event) => setPreviewText(event.target.value)}
                />
              </label>

              <div className="flex flex-col gap-1">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="w-fit"
                  disabled={busy || !subject.trim()}
                  onClick={test}
                >
                  Send yourself a test
                </Button>
                {testWords && (
                  <FormMessage kind={testWords.ok ? "success" : "error"}>
                    {testWords.words}
                  </FormMessage>
                )}
              </div>

              <fieldset className="flex flex-col gap-2">
                <legend className="text-label mb-1 font-semibold">When</legend>
                <Choice
                  name={`${titleId}-when`}
                  checked={whenKind === "now"}
                  onChange={() => setWhenKind("now")}
                  label="Send now"
                />
                <Choice
                  name={`${titleId}-when`}
                  checked={whenKind === "later"}
                  onChange={() => {
                    setWhenKind("later");
                    setNow(Date.now());
                  }}
                  label="Schedule for later"
                />
                {whenKind === "later" && (
                  <div className="ml-6 flex flex-col gap-1">
                    <div className="flex flex-wrap gap-2">
                      <Input
                        type="date"
                        aria-label="Date"
                        value={date}
                        onChange={(event) => {
                          setDate(event.target.value);
                          setNow(Date.now());
                        }}
                        className="w-auto"
                      />
                      <Input
                        type="time"
                        aria-label="Time"
                        value={time}
                        onChange={(event) => {
                          setTime(event.target.value);
                          setNow(Date.now());
                        }}
                        className="w-auto"
                      />
                    </div>
                    <p className="text-muted-foreground text-meta">
                      Your workspace&apos;s time ({zone.replace(/_/g, " ")}).
                    </p>
                    {moment?.shifted && (
                      <p className="text-ochre-text text-meta">
                        The clocks go forward that night, so that time doesn&apos;t happen. It will
                        go at {whenWords(moment.iso, zone)}.
                      </p>
                    )}
                    {moment && now > 0 && Date.parse(moment.iso) <= now && (
                      <p className="text-ochre-text text-meta">That time has already passed.</p>
                    )}
                  </div>
                )}
              </fieldset>

              <FormMessage>{error}</FormMessage>
              <div className="flex flex-wrap items-center justify-end gap-2">
                <Button
                  type="button"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => sheet.current?.close()}
                >
                  Not now
                </Button>
                <Button type="button" disabled={!canGo || busy} onClick={review}>
                  {whenKind === "now" ? "Send now…" : "Schedule…"}
                </Button>
              </div>
            </div>
          )}
        </div>
      </dialog>
    </>
  );
}

function Choice({
  name,
  checked,
  onChange,
  label,
  note,
}: {
  name: string;
  checked: boolean;
  onChange: () => void;
  label: string;
  note?: string;
}) {
  return (
    <label className="flex items-start gap-2 text-sm">
      <input
        type="radio"
        name={name}
        checked={checked}
        onChange={onChange}
        className="accent-primary mt-1"
      />
      <span>
        {label}
        {note && <span className="text-muted-foreground text-meta block">{note}</span>}
      </span>
    </label>
  );
}
