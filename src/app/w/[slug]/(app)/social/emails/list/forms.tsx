"use client";

import { useActionState, useRef, useState, useTransition } from "react";
import { Badge, type BadgeTone } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { FormMessage } from "@/components/ui/form-message";
import { Input, Label } from "@/components/ui/input";
import { SubmitButton } from "@/components/ui/submit-button";
import { Table, TableScroll, Td, Th } from "@/components/ui/table";
import { STATUS_WORDS, type SubscriberStatus } from "@/lib/email-list/audience";
import {
  importCountLines,
  importDetails,
  parseTags,
  readListCsv,
  type ImportAnswer,
  type ListCsvRead,
} from "@/lib/email-list/csv";
import {
  addSubscriber,
  importSubscribers,
  removeSubscriber,
  tagSubscribers,
  unsubscribeSubscriber,
  type ListState,
} from "./actions";

const CONSENT = "They agreed to hear from you";
/** Files bigger than this aren't read (5,000 rows is far less). */
const MAX_FILE_BYTES = 5 * 1024 * 1024;

const STATUS_TONE: Record<SubscriberStatus, BadgeTone> = {
  pending: "waiting",
  subscribed: "good",
  unsubscribed: "closed",
  bounced: "bad",
  complained: "bad",
};

/** Adds one person by hand, with the tick that says they agreed. */
export function AddPerson({ slug }: { slug: string }) {
  const [state, action] = useActionState(addSubscriber.bind(null, slug), {} as ListState);
  return (
    <form action={action} className="flex flex-col gap-4">
      <div className="grid gap-4 sm:grid-cols-3">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="add-email">Email</Label>
          <Input id="add-email" name="email" type="email" required maxLength={254} />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="add-name">
            Name <span className="text-muted-foreground font-normal">(optional)</span>
          </Label>
          <Input id="add-name" name="name" maxLength={120} />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="add-tags">
            Tags <span className="text-muted-foreground font-normal">(optional)</span>
          </Label>
          <Input id="add-tags" name="tags" maxLength={400} placeholder="workshop, kids" />
        </div>
      </div>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" name="consent" required className="mt-1" />
        <span>
          {CONSENT}. <span className="text-muted-foreground">We keep a note of who ticked it.</span>
        </span>
      </label>
      <FormMessage>{state.error}</FormMessage>
      <FormMessage kind="success">{state.message}</FormMessage>
      <SubmitButton variant="outline" pendingText="Adding…" className="sm:w-fit">
        Add to my list
      </SubmitButton>
    </form>
  );
}

type Read = Extract<ListCsvRead, { ok: true }> & { fileName: string };

/**
 * Brings people across from a CSV: read here in the browser, looked at by the
 * database without writing anything (the preview), then added. Only new
 * people are added; nothing is sent.
 */
export function ImportPeople({ slug }: { slug: string }) {
  const [file, setFile] = useState<Read | null>(null);
  const [preview, setPreview] = useState<ImportAnswer | null>(null);
  const [done, setDone] = useState<ImportAnswer | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [consent, setConsent] = useState(false);
  const [where, setWhere] = useState("");
  const [tags, setTags] = useState("");
  const [busy, start] = useTransition();
  const input = useRef<HTMLInputElement>(null);

  const reset = () => {
    setFile(null);
    setPreview(null);
    setError(null);
    if (input.current) input.current.value = "";
  };

  const send = (dryRun: boolean) => {
    if (!file) return;
    setError(null);
    start(async () => {
      const result = await importSubscribers(
        slug,
        { rows: file.rows, tags: parseTags(tags), consent, consentText: where.trim() },
        dryRun,
      );
      if ("error" in result) {
        setError(result.error);
        return;
      }
      if (dryRun) {
        setPreview(result.answer);
      } else {
        setDone(result.answer);
        reset();
      }
    });
  };

  const pickFile = async (picked: File | undefined) => {
    setDone(null);
    setPreview(null);
    setError(null);
    if (!picked) return setFile(null);
    if (picked.size > MAX_FILE_BYTES) {
      setFile(null);
      return setError("That file is too big. Save up to 5,000 people at a time as CSV.");
    }
    const read = readListCsv(await picked.text());
    if (!read.ok) {
      setFile(null);
      return setError(read.error);
    }
    setFile({ ...read, fileName: picked.name });
  };

  const details = preview && file ? importDetails(preview, file) : null;
  const ready = consent && where.trim() !== "";

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="import-file">CSV file</Label>
        <input
          ref={input}
          id="import-file"
          type="file"
          accept=".csv,text/csv"
          className="text-sm"
          onChange={(event) => void pickFile(event.target.files?.[0])}
        />
        <p className="text-muted-foreground text-xs">
          Columns: <strong>email</strong> (needed), <strong>name</strong> (or first name and last
          name), <strong>tags</strong> (split by commas or semicolons) and <strong>notes</strong>.
          Up to 5,000 people at a time.
        </p>
      </div>

      {file && (
        <div className="flex flex-col gap-4">
          <p className="text-sm">
            <span className="font-read">{file.fileName}</span>:{" "}
            {file.rows.length.toLocaleString("en-US")} {file.rows.length === 1 ? "row" : "rows"} to
            look at.
            {file.ignored.length > 0 && (
              <span className="text-muted-foreground">
                {" "}
                We&apos;ll leave out {file.ignored.length === 1 ? "the column" : "the columns"}{" "}
                {file.ignored.map((name) => `“${name}”`).join(", ")}.
              </span>
            )}
          </p>
          <div className="flex flex-col gap-1.5 sm:max-w-md">
            <Label htmlFor="import-where">Where did these people agree to hear from you?</Label>
            <Input
              id="import-where"
              value={where}
              maxLength={300}
              onChange={(event) => setWhere(event.target.value)}
              placeholder="Sign-up sheet at classes, 2025"
            />
            <p className="text-muted-foreground text-xs">
              Kept with each new person, so you can always say how they joined.
            </p>
          </div>
          <div className="flex flex-col gap-1.5 sm:max-w-md">
            <Label htmlFor="import-tags">
              Tag everyone in this file{" "}
              <span className="text-muted-foreground font-normal">(optional)</span>
            </Label>
            <Input
              id="import-tags"
              value={tags}
              maxLength={400}
              onChange={(event) => setTags(event.target.value)}
              placeholder="fair 2025"
            />
          </div>
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              checked={consent}
              onChange={(event) => setConsent(event.target.checked)}
              className="mt-1"
            />
            <span>{CONSENT}: everyone in this file said yes to emails from you.</span>
          </label>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={busy || !ready}
              onClick={() => send(true)}
            >
              {busy && !preview ? "Looking…" : preview ? "Look again" : "Look before adding"}
            </Button>
            <Button type="button" variant="ghost" disabled={busy} onClick={reset}>
              Choose another file
            </Button>
          </div>
          {!ready && (
            <p className="text-muted-foreground text-xs">
              Say where they agreed and tick the box to carry on.
            </p>
          )}
        </div>
      )}

      {preview && file && details && (
        <div className="border-border flex flex-col gap-3 rounded-lg border p-4">
          <h4 className="text-sm font-semibold">What this file would do</h4>
          <ul className="flex list-disc flex-col gap-1 pl-5 text-sm">
            {importCountLines(preview, file.duplicates.length, false).map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
          {(details.stopped.length > 0 || details.bad.length > 0) && (
            <details className="text-sm">
              <summary className="cursor-pointer font-semibold">
                Rows that won&apos;t be added
              </summary>
              <TableScroll className="mt-2 max-h-72 overflow-y-auto">
                <Table>
                  <thead>
                    <tr>
                      <Th numeric>Line</Th>
                      <Th>Email</Th>
                      <Th>Why</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {[...details.bad, ...details.stopped]
                      .sort((a, b) => a.line - b.line)
                      .slice(0, 500)
                      .map((row) => (
                        <tr key={`${row.line}-${row.email}`}>
                          <Td numeric>{row.line}</Td>
                          <Td className="font-read break-all">{row.email || "—"}</Td>
                          <Td>{row.why}</Td>
                        </tr>
                      ))}
                  </tbody>
                </Table>
              </TableScroll>
            </details>
          )}
          <p className="text-muted-foreground text-xs">
            People already on your list stay exactly as they are. Nothing is sent to anyone.
          </p>
          <Button
            type="button"
            variant="dark"
            className="sm:w-fit"
            disabled={busy || !ready || preview.added === 0}
            onClick={() => send(false)}
          >
            {busy
              ? "Adding…"
              : preview.added === 0
                ? "Nobody new to add"
                : `Add ${preview.added.toLocaleString("en-US")} ${preview.added === 1 ? "person" : "people"}`}
          </Button>
        </div>
      )}

      <FormMessage>{error}</FormMessage>
      {done && (
        <FormMessage kind="success">
          {importCountLines(done, 0, true).join(". ")}. Nothing was sent.
        </FormMessage>
      )}
    </div>
  );
}

export type PersonRow = {
  id: string;
  email: string;
  name: string;
  status: SubscriberStatus;
  source: string;
  tags: string[];
  joined: string;
};

const SOURCE_WORDS: Record<string, string> = {
  website: "Website sign-up",
  booking: "Booked a class",
  eventbrite: "Eventbrite",
  import: "Spreadsheet",
  manual: "Added by hand",
};

/**
 * The people on this page. Owners and admins can tick people to add or take
 * off tags, and unsubscribe or remove one person.
 */
export function PeopleTable({
  slug,
  people,
  canEdit,
}: {
  slug: string;
  people: PersonRow[];
  canEdit: boolean;
}) {
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [add, setAdd] = useState("");
  const [remove, setRemove] = useState("");
  const [state, setState] = useState<ListState>({});
  const [busy, start] = useTransition();
  const [confirm, setConfirm] = useState<{ id: string; kind: "unsubscribe" | "remove" } | null>(
    null,
  );

  const toggle = (id: string) =>
    setPicked((now) => {
      const next = new Set(now);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const allPicked = people.length > 0 && people.every((p) => picked.has(p.id));

  const run = (work: () => Promise<ListState>, after?: () => void) =>
    start(async () => {
      const answer = await work();
      setState(answer);
      if (!answer.error) after?.();
    });

  return (
    <div className="flex flex-col gap-3">
      {canEdit && picked.size > 0 && (
        <div className="border-border bg-sunken flex flex-wrap items-end gap-3 rounded-lg border p-3">
          <p className="w-full text-sm font-semibold">
            {picked.size} {picked.size === 1 ? "person" : "people"} ticked
          </p>
          <div className="flex flex-col gap-1">
            <Label htmlFor="tag-add">Add tags</Label>
            <Input
              id="tag-add"
              value={add}
              onChange={(event) => setAdd(event.target.value)}
              placeholder="workshop"
              className="w-48"
            />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="tag-remove">Take off tags</Label>
            <Input
              id="tag-remove"
              value={remove}
              onChange={(event) => setRemove(event.target.value)}
              className="w-48"
            />
          </div>
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={() =>
              run(
                () => tagSubscribers(slug, [...picked], add, remove),
                () => {
                  setAdd("");
                  setRemove("");
                  setPicked(new Set());
                },
              )
            }
          >
            {busy ? "Saving…" : "Change tags"}
          </Button>
          <Button type="button" variant="ghost" onClick={() => setPicked(new Set())}>
            Clear ticks
          </Button>
        </div>
      )}
      <FormMessage>{state.error}</FormMessage>
      <FormMessage kind="success">{state.message}</FormMessage>
      <TableScroll>
        <Table>
          <thead>
            <tr>
              {canEdit && (
                <Th className="w-8">
                  <input
                    type="checkbox"
                    aria-label="Tick everyone on this page"
                    checked={allPicked}
                    onChange={() =>
                      setPicked(allPicked ? new Set() : new Set(people.map((p) => p.id)))
                    }
                  />
                </Th>
              )}
              <Th>Person</Th>
              <Th>Status</Th>
              <Th>Tags</Th>
              <Th>How they joined</Th>
              {canEdit && <Th className="sr-only">Actions</Th>}
            </tr>
          </thead>
          <tbody>
            {people.map((person) => {
              const stopped = ["unsubscribed", "bounced", "complained"].includes(person.status);
              const asking = confirm?.id === person.id ? confirm.kind : null;
              return (
                <tr key={person.id}>
                  {canEdit && (
                    <Td>
                      <input
                        type="checkbox"
                        aria-label={`Tick ${person.email}`}
                        checked={picked.has(person.id)}
                        onChange={() => toggle(person.id)}
                      />
                    </Td>
                  )}
                  <Td>
                    <span className="font-read block break-all">{person.email}</span>
                    {person.name && (
                      <span className="text-muted-foreground font-read block text-xs">
                        {person.name}
                      </span>
                    )}
                  </Td>
                  <Td>
                    <Badge tone={STATUS_TONE[person.status]}>{STATUS_WORDS[person.status]}</Badge>
                  </Td>
                  <Td>
                    <span className="flex flex-wrap gap-1">
                      {person.tags.map((tag) => (
                        <Badge key={tag} tone="open">
                          {tag}
                        </Badge>
                      ))}
                    </span>
                  </Td>
                  <Td>
                    <span className="block">{SOURCE_WORDS[person.source] ?? person.source}</span>
                    <span className="text-muted-foreground block text-xs">{person.joined}</span>
                  </Td>
                  {canEdit && (
                    <Td className="text-right">
                      {asking ? (
                        <span className="flex flex-col items-end gap-1">
                          <span className="text-xs">
                            {asking === "unsubscribe"
                              ? "Unsubscribe them?"
                              : "Take them off your list?"}
                          </span>
                          <span className="flex gap-1">
                            <Button
                              type="button"
                              size="sm"
                              variant={asking === "remove" ? "danger" : "outline"}
                              disabled={busy}
                              onClick={() =>
                                run(
                                  () =>
                                    asking === "unsubscribe"
                                      ? unsubscribeSubscriber(slug, person.id)
                                      : removeSubscriber(slug, person.id),
                                  () => setConfirm(null),
                                )
                              }
                            >
                              {asking === "unsubscribe" ? "Unsubscribe" : "Remove"}
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              onClick={() => setConfirm(null)}
                            >
                              Keep
                            </Button>
                          </span>
                        </span>
                      ) : stopped ? (
                        <span
                          className="text-muted-foreground text-xs"
                          title="We keep them so they're never added back by mistake."
                        >
                          Kept so they&apos;re never added back
                        </span>
                      ) : (
                        <span className="flex justify-end gap-1">
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            onClick={() => setConfirm({ id: person.id, kind: "unsubscribe" })}
                          >
                            Unsubscribe
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="danger"
                            onClick={() => setConfirm({ id: person.id, kind: "remove" })}
                          >
                            Remove
                          </Button>
                        </span>
                      )}
                    </Td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </Table>
      </TableScroll>
    </div>
  );
}
