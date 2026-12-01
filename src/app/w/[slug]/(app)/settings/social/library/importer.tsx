"use client";

import { useMemo, useRef, useState, useTransition } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { FormMessage } from "@/components/ui/form-message";
import {
  MAX_MANIFEST_BYTES,
  readLibraryManifest,
  type ManifestFile,
  type ManifestRead,
} from "@/lib/social/import/manifest";
import {
  filingFor,
  planLibraryImport,
  type Existing,
  type HereRow,
} from "@/lib/social/import/plan";
import {
  FETCH_TIMEOUT_MS,
  answerFailure,
  checkFetched,
  failureWords,
  matchPickedFiles,
  nextBatch,
  pickableIds,
  retryFailed,
  sizeWords,
  takenWords,
  tally,
  type Failure,
  type Status,
} from "@/lib/social/import/run";
import { getBrowserClient } from "@/lib/supabase/browser";
import { finishLibraryUpload, startUpload, type LibraryUploadItem } from "../../../social/actions";
import { lookAtLibrary } from "./actions";

type Ready = Extract<ManifestRead, { ok: true }> & { fileName: string };
const SHOWN = 200;
const plural = (n: number, one: string, many = `${one}s`) =>
  `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

/**
 * Pick the list, look at what it would bring, untick what to leave, then bring the files in a
 * few at a time. Everything happens here in the browser: each file is fetched from its own
 * address by this browser (never by our server) and sent through the same checked upload as
 * any other file. It can be paused, closed and run again: what's already here is skipped.
 */
export function LibraryImporter({ slug, timeZone }: { slug: string; timeZone: string }) {
  const [list, setList] = useState<Ready | null>(null);
  const [look, setLook] = useState<{ here: HereRow[]; existing: Existing } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [skipTags, setSkipTags] = useState<string[]>([]);
  const [skipFolders, setSkipFolders] = useState<string[]>([]);
  const [busy, start] = useTransition();
  const input = useRef<HTMLInputElement>(null);
  const pickInput = useRef<HTMLInputElement>(null);

  // The run: who's waiting, done or failed, kept in a ref too so the loop reads the latest.
  const [statuses, setStatusesState] = useState<Map<string, Status> | null>(null);
  const statusesRef = useRef<Map<string, Status>>(new Map());
  const orderRef = useRef<string[]>([]);
  const filesRef = useRef<Map<string, { file: ManifestFile; pending: boolean }>>(new Map());
  const pickedRef = useRef<Map<string, File>>(new Map());
  const pausedRef = useRef(false);
  const [running, setRunning] = useState(false);
  const [pickNote, setPickNote] = useState<string | null>(null);
  const [takenFrom, setTakenFrom] = useState<Map<string, string>>(new Map());
  /** The run's files, for showing names; fixed when the run begins. */
  const [runFiles, setRunFiles] = useState<Map<string, ManifestFile>>(new Map());

  const setStatuses = (next: Map<string, Status>) => {
    statusesRef.current = next;
    setStatusesState(next);
  };
  const update = (changes: [string, Status][]) => {
    const next = new Map(statusesRef.current);
    for (const [id, status] of changes) next.set(id, status);
    setStatuses(next);
  };

  const plan = useMemo(
    () =>
      list && look
        ? planLibraryImport(list.files, list.projects, look.here, look.existing, {
            skipTags,
            skipFolders,
          })
        : null,
    [list, look, skipTags, skipFolders],
  );

  const reset = () => {
    setList(null);
    setLook(null);
    setError(null);
    setSkipTags([]);
    setSkipFolders([]);
    setStatusesState(null);
    statusesRef.current = new Map();
    pickedRef.current = new Map();
    setPickNote(null);
    if (input.current) input.current.value = "";
  };

  const choose = async (picked: File | undefined) => {
    reset();
    if (!picked) return;
    if (picked.size > MAX_MANIFEST_BYTES) {
      setError(
        `That file is bigger than ${MAX_MANIFEST_BYTES / 1_000_000} MB. Split it and bring the parts in one at a time.`,
      );
      return;
    }
    const read = readLibraryManifest(await picked.text(), timeZone);
    if (!read.ok) {
      setError(read.error);
      return;
    }
    setList({ ...read, fileName: picked.name });
    start(async () => {
      const answer = await lookAtLibrary(
        slug,
        read.files.map((file) => file.sourceId),
      );
      if ("error" in answer) setError(answer.error);
      else setLook(answer);
    });
  };

  const toggle = (value: string, list: string[], set: (next: string[]) => void) =>
    set(list.includes(value) ? list.filter((v) => v !== value) : [...list, value]);

  // ---------------------------------------------------------------------------
  // The run
  // ---------------------------------------------------------------------------

  async function fetchOne(file: ManifestFile): Promise<{ blob: Blob; type: string } | Failure> {
    let blob: Blob | undefined = pickedRef.current.get(file.sourceId);
    if (!blob) {
      try {
        const answer = await fetch(file.url, {
          mode: "cors",
          credentials: "omit",
          redirect: "follow",
          signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        });
        const failure = answerFailure(answer.status);
        if (failure) return failure;
        blob = await answer.blob();
      } catch (err) {
        return err instanceof DOMException && err.name === "TimeoutError"
          ? { why: "timeout" }
          : { why: "blocked" };
      }
    }
    const head = new Uint8Array(await blob.slice(0, 16).arrayBuffer());
    const checked = checkFetched(file.kind, head, blob.size);
    return "failure" in checked ? checked.failure : { blob, type: checked.type };
  }

  async function runBatch(ids: string[]) {
    update(ids.map((id) => [id, { state: "working" }]));
    const items: LibraryUploadItem[] = [];
    const failed: [string, Status][] = [];
    const ready: { id: string; blob: Blob; type: string }[] = [];
    const entries = ids.map((id) => filesRef.current.get(id)!).filter(Boolean);
    for (const { file, pending } of entries) {
      if (pending) {
        items.push({
          sourceId: file.sourceId,
          path: null,
          title: title(file),
          filing: filingFor(file, list!.projects),
        });
        continue;
      }
      const got = await fetchOne(file);
      if ("why" in got) failed.push([file.sourceId, { state: "failed", failure: got }]);
      else ready.push({ id: file.sourceId, ...got });
    }
    if (ready.length > 0) {
      const started = await startUpload(
        slug,
        ready.map((r) => ({ type: r.type, size: r.blob.size })),
      );
      if ("error" in started) {
        for (const r of ready) failed.push([r.id, { state: "failed", failure: { why: "upload" } }]);
      } else {
        const storage = getBrowserClient().storage.from("social");
        for (const [index, r] of ready.entries()) {
          const ticket = started.tickets[index];
          const { error: sent } = await storage.uploadToSignedUrl(
            ticket.path,
            ticket.token,
            r.blob,
            {
              contentType: r.type,
            },
          );
          const { file } = filesRef.current.get(r.id)!;
          if (sent) failed.push([r.id, { state: "failed", failure: { why: "upload" } }]);
          else
            items.push({
              sourceId: r.id,
              path: ticket.path,
              title: title(file),
              filing: filingFor(file, list!.projects),
            });
        }
      }
    }
    const changes: [string, Status][] = [...failed];
    if (items.length > 0) {
      const answer = await finishLibraryUpload(slug, crypto.randomUUID(), items);
      const seen = new Set<string>();
      const taken = new Map(takenFromRef.current);
      if (!("error" in answer)) {
        for (const result of answer.results) {
          seen.add(result.sourceId);
          if (result.outcome === "added") {
            changes.push([result.sourceId, { state: "done", taken: result.taken ?? "none" }]);
            const file = filesRef.current.get(result.sourceId)?.file;
            if (file)
              taken.set(
                result.sourceId,
                takenWords(result.taken ?? "none", filingFor(file, []).takenFrom),
              );
          } else if (result.outcome === "already") {
            changes.push([result.sourceId, { state: "already" }]);
          } else {
            changes.push([result.sourceId, { state: "failed", failure: { why: result.outcome } }]);
          }
          // Whatever happened, it is no longer only waiting to be filed: send it fresh next time.
          const entry = filesRef.current.get(result.sourceId);
          if (entry && result.outcome !== "not_filed") entry.pending = false;
          if (entry && result.outcome === "not_filed") entry.pending = true;
        }
      }
      for (const item of items) {
        if (!seen.has(item.sourceId)) {
          changes.push([item.sourceId, { state: "failed", failure: { why: "not_filed" } }]);
          const entry = filesRef.current.get(item.sourceId);
          if (entry && item.path) entry.pending = true;
        }
      }
      takenFromRef.current = taken;
      setTakenFrom(taken);
    }
    update(changes);
  }
  const takenFromRef = useRef<Map<string, string>>(new Map());
  const runningRef = useRef(false);

  async function runLoop() {
    if (runningRef.current) return;
    runningRef.current = true;
    pausedRef.current = false;
    setRunning(true);
    try {
      for (;;) {
        if (pausedRef.current) break;
        const batch = nextBatch(orderRef.current, statusesRef.current);
        if (batch.length === 0) break;
        await runBatch(batch);
      }
    } finally {
      runningRef.current = false;
      setRunning(false);
    }
  }

  const begin = () => {
    if (!plan || !list) return;
    const files = new Map<string, { file: ManifestFile; pending: boolean }>();
    for (const file of plan.upload) files.set(file.sourceId, { file, pending: false });
    for (const file of plan.toFile) files.set(file.sourceId, { file, pending: true });
    filesRef.current = files;
    setRunFiles(new Map([...files].map(([id, entry]) => [id, entry.file])));
    orderRef.current = [...plan.toFile, ...plan.upload].map((f) => f.sourceId);
    setStatuses(new Map(orderRef.current.map((id) => [id, { state: "waiting" }])));
    void runLoop();
  };

  const tryAgain = () => {
    setPickNote(null);
    setStatuses(retryFailed(statusesRef.current));
    void runLoop();
  };

  const pickFromComputer = (picked: FileList | null) => {
    if (!picked || picked.length === 0) return;
    const ids = pickableIds(statusesRef.current);
    const rows = ids.map((id) => ({
      sourceId: id,
      fileName: filesRef.current.get(id)?.file.fileName ?? "",
    }));
    const files = [...picked];
    const match = matchPickedFiles(rows, files);
    for (const { sourceId, index } of match.matched) pickedRef.current.set(sourceId, files[index]);
    const words = [`${plural(match.matched.length, "file")} matched by name.`];
    if (match.unmatched.length > 0) {
      words.push(
        `${plural(match.unmatched.length, "file")} didn't match anything still to bring in.`,
      );
    }
    if (match.unclear.length > 0) {
      words.push(
        `${match.unclear.slice(0, 5).join(", ")}${match.unclear.length > 5 ? " and more" : ""}: more than one file has that name, so ${match.unclear.length === 1 ? "it was" : "they were"} left for you to add by hand.`,
      );
    }
    setPickNote(words.join(" "));
    if (pickInput.current) pickInput.current.value = "";
    if (match.matched.length > 0) {
      setStatuses(retryFailed(statusesRef.current, new Set(match.matched.map((m) => m.sourceId))));
      void runLoop();
    }
  };

  // ---------------------------------------------------------------------------

  const counts = statuses ? tally(statuses) : null;
  const failures = statuses
    ? [...statuses].filter(
        (entry): entry is [string, Extract<Status, { state: "failed" }>] =>
          entry[1].state === "failed",
      )
    : [];
  const canPick = statuses ? pickableIds(statuses).length > 0 : false;
  const nothingToDo = plan ? plan.upload.length + plan.toFile.length === 0 : true;

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center gap-3">
        <input
          ref={input}
          type="file"
          accept=".csv,text/csv"
          aria-label="Your list of files (CSV)"
          disabled={running}
          onChange={(event) => void choose(event.target.files?.[0])}
          className="text-sm"
        />
        {list && !running && (
          <Button type="button" variant="ghost" size="sm" onClick={reset}>
            Start over
          </Button>
        )}
      </div>
      {error && <FormMessage>{error}</FormMessage>}
      {busy && <p className="text-muted-foreground text-sm">Looking at your library…</p>}

      {list && plan && !statuses && (
        <div className="flex flex-col gap-4">
          <div>
            <h3 className="text-sm font-semibold">What {list.fileName} would bring</h3>
            <ul className="font-read mt-2 flex flex-col gap-1 text-sm">
              <li>
                {plural(plan.photos, "photo")} and {plural(plan.videos, "video")} to bring in
                {plan.bytes > 0 && <>, about {sizeWords(plan.bytes)}</>}
                {plan.unknownSizes > 0 && (
                  <>
                    {" "}
                    (and {plural(plan.unknownSizes, "file")} whose size the list doesn&apos;t say)
                  </>
                )}
                .
              </li>
              {plan.toFile.length > 0 && (
                <li>
                  {plural(plan.toFile.length, "file")} arrived last time but still need
                  {plan.toFile.length === 1 ? "s" : ""} their tags, folder and project: done first,
                  with no second upload.
                </li>
              )}
              {plan.alreadyHere > 0 && (
                <li>{plural(plan.alreadyHere, "file")} already here, skipped.</li>
              )}
              {plan.leftOutByChoice > 0 && (
                <li>{plural(plan.leftOutByChoice, "file")} left out by your choices below.</li>
              )}
              <li>
                {plan.foldersToMake.length > 0
                  ? `Folders to make: ${plan.foldersToMake.slice(0, 8).join(", ")}${plan.foldersToMake.length > 8 ? ` and ${plan.foldersToMake.length - 8} more` : ""}.`
                  : "No new folders."}{" "}
                {plan.projectsToMake.length > 0
                  ? `${plural(plan.projectsToMake.length, "project")} to make.`
                  : "No new projects."}
              </li>
              <li className="text-muted-foreground">
                Photos can be up to 8 MB each and videos up to 50 MB; there&apos;s no limit on how
                much your library holds in all. Nothing is posted, scheduled or drafted.
              </li>
            </ul>
          </div>

          {(plan.tags.length > 0 || plan.folders.length > 1) && (
            <div className="grid gap-4 sm:grid-cols-2">
              {plan.tags.length > 0 && (
                <fieldset className="flex flex-col gap-1">
                  <legend className="text-sm font-semibold">Tags</legend>
                  <p className="text-muted-foreground text-xs">
                    Untick a tag to leave out every file carrying it, such as the old app&apos;s own
                    working copies.
                  </p>
                  <div className="max-h-56 overflow-y-auto">
                    {plan.tags.map((tag) => (
                      <label key={tag.name} className="flex items-center gap-2 py-0.5 text-sm">
                        <input
                          type="checkbox"
                          checked={!tag.skipped}
                          onChange={() => toggle(tag.name, skipTags, setSkipTags)}
                        />
                        <span className="font-read">{tag.name}</span>
                        <span className="text-muted-foreground">
                          ({tag.files.toLocaleString("en-US")})
                        </span>
                      </label>
                    ))}
                  </div>
                </fieldset>
              )}
              {plan.folders.length > 1 && (
                <fieldset className="flex flex-col gap-1">
                  <legend className="text-sm font-semibold">Folders</legend>
                  <p className="text-muted-foreground text-xs">
                    Untick a folder to leave its files out.
                  </p>
                  <div className="max-h-56 overflow-y-auto">
                    {plan.folders.map((folder) => (
                      <label
                        key={folder.name || "(none)"}
                        className="flex items-center gap-2 py-0.5 text-sm"
                      >
                        <input
                          type="checkbox"
                          checked={!folder.skipped}
                          onChange={() => toggle(folder.name, skipFolders, setSkipFolders)}
                        />
                        <span className="font-read">{folder.name || "Not in a folder"}</span>
                        <span className="text-muted-foreground">
                          ({folder.files.toLocaleString("en-US")})
                        </span>
                      </label>
                    ))}
                  </div>
                </fieldset>
              )}
            </div>
          )}

          {(list.problems.length > 0 || list.notes.length > 0) && (
            <details className="border-border rounded-lg border px-3 py-2">
              <summary className="cursor-pointer text-sm font-semibold">
                {list.problems.length > 0
                  ? `${plural(list.problems.length, "row")} left out`
                  : "Notes on the list"}
              </summary>
              <ul className="font-read mt-2 flex flex-col gap-1 text-sm">
                {list.notes.map((note) => (
                  <li key={note} className="text-muted-foreground">
                    {note}
                  </li>
                ))}
                {list.problems.slice(0, SHOWN).map((problem, index) => (
                  <li key={`${problem.line}-${index}`}>
                    <span className="font-semibold">Line {problem.line}:</span> {problem.reason}
                  </li>
                ))}
                {list.problems.length > SHOWN && (
                  <li className="text-muted-foreground">
                    and {plural(list.problems.length - SHOWN, "more row")}.
                  </li>
                )}
              </ul>
            </details>
          )}

          <div>
            <Button type="button" onClick={begin} disabled={nothingToDo || busy}>
              Bring these in
            </Button>
            {nothingToDo && (
              <p className="text-muted-foreground mt-2 text-sm">
                Nothing to bring in: everything on the list is already here or left out.
              </p>
            )}
          </div>
        </div>
      )}

      {counts && (
        <div className="flex flex-col gap-3">
          <p className="text-sm" aria-live="polite">
            <span className="font-semibold">
              {(counts.done + counts.already + counts.failed).toLocaleString("en-US")} of{" "}
              {counts.total.toLocaleString("en-US")} looked at.
            </span>{" "}
            {plural(counts.done, "file")} brought in
            {counts.already > 0 && <>, {counts.already.toLocaleString("en-US")} already here</>}
            {counts.failed > 0 && (
              <>, {counts.failed.toLocaleString("en-US")} didn&apos;t come across</>
            )}
            .{running ? " Keep this page open while it works." : ""}
          </p>
          <div className="flex flex-wrap gap-2">
            {running ? (
              <Button type="button" variant="outline" onClick={() => (pausedRef.current = true)}>
                Pause
              </Button>
            ) : counts.waiting > 0 ? (
              <Button type="button" variant="outline" onClick={() => void runLoop()}>
                Carry on
              </Button>
            ) : null}
            {!running && counts.failed > 0 && (
              <Button type="button" variant="outline" onClick={tryAgain}>
                Try these again
              </Button>
            )}
            {!running && canPick && (
              <>
                <Button type="button" variant="outline" onClick={() => pickInput.current?.click()}>
                  Pick these files from your computer
                </Button>
                <input
                  ref={pickInput}
                  type="file"
                  multiple
                  accept="image/jpeg,image/png,video/mp4,video/quicktime"
                  className="hidden"
                  onChange={(event) => pickFromComputer(event.target.files)}
                />
              </>
            )}
          </div>
          {pickNote && <p className="font-read text-sm">{pickNote}</p>}
          {!running && counts.waiting === 0 && counts.failed === 0 && (
            <FormMessage kind="success">
              All done. Your files are in Social → Assets, with their tags, folders and projects.
            </FormMessage>
          )}
          {failures.length > 0 && (
            <div>
              <h3 className="text-sm font-semibold">Didn&apos;t come across</h3>
              <ul className="divide-border mt-1 flex flex-col divide-y text-sm">
                {failures.slice(0, SHOWN).map(([id, status]) => {
                  const file = runFiles.get(id);
                  return (
                    <li key={id} className="flex flex-wrap gap-x-3 py-1.5">
                      <Badge tone="bad">Not brought in</Badge>
                      <span className="font-read min-w-0 flex-1 basis-48 break-all">
                        {file?.fileName || id}
                        <span className="text-muted-foreground"> (line {file?.line})</span>
                      </span>
                      <span className="font-read basis-full">
                        {failureWords(status.failure, file?.kind ?? "image")}
                      </span>
                    </li>
                  );
                })}
                {failures.length > SHOWN && (
                  <li className="text-muted-foreground py-1.5">
                    and {plural(failures.length - SHOWN, "more file")}.
                  </li>
                )}
              </ul>
            </div>
          )}
          {takenFrom.size > 0 && (
            <details className="border-border rounded-lg border px-3 py-2">
              <summary className="cursor-pointer text-sm font-semibold">
                Where each photo&apos;s taken time came from
              </summary>
              <ul className="font-read mt-2 flex flex-col gap-1 text-sm">
                {[...takenFrom].slice(0, SHOWN).map(([id, words]) => (
                  <li key={id}>
                    {runFiles.get(id)?.fileName || id}: {words}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      )}
    </div>
  );
}

const title = (file: ManifestFile) => file.fileName.replace(/\.[^.]+$/, "").slice(0, 120);
