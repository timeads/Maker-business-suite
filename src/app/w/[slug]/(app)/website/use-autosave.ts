"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { previewBus } from "@/lib/website/preview-bus";

/**
 * Draft edits save by themselves: each change is merged into a waiting patch,
 * which goes to the server a moment after the last change (or at once on
 * `flush`: a field losing focus, the tab hidden, the page left, Publish
 * pressed). Saves run one after another, so an older one never lands after a
 * newer one, and a patch that failed waits to go again with the next change
 * or "Try again". Nothing here is a Save button: the draft never reaches the
 * live site until Publish.
 */

export type SaveResult = { ok: true; revision?: number } | { error: string };

export type SaveState =
  { kind: "idle" } | { kind: "saving" } | { kind: "saved" } | { kind: "error"; message: string };

const OFFLINE = "We couldn't save that just now. Check your connection, then try again.";

// Every form on the page, so Preview and Publish can save what is waiting first.
const flushers = new Set<() => Promise<boolean>>();
const savedListeners = new Set<() => void>();

/** Saves everything waiting on the page; true when all of it is saved. */
export async function flushAllSaves(): Promise<boolean> {
  const results = await Promise.all([...flushers].map((flush) => flush()));
  return results.every(Boolean);
}

/**
 * Tells the publish bar the draft changed (a save, a move, an add or delete),
 * and the live preview pane, which reloads the site (`previewBus` "saved").
 * Every successful autosave calls it, and so must every other draft change.
 */
export function noteDraftChanged(): void {
  for (const listener of savedListeners) listener();
  previewBus.emit("saved");
}

/** Called after any draft change lands. Returns the way to stop listening. */
export function onDraftChanged(listener: () => void): () => void {
  savedListeners.add(listener);
  return () => {
    savedListeners.delete(listener);
  };
}

/** Merges patches: later keys win. Pure; exported for its test. */
export function mergePatch<P extends object>(
  earlier: Partial<P> | null,
  later: Partial<P> | null,
): Partial<P> | null {
  if (!earlier) return later ? { ...later } : null;
  if (!later) return { ...earlier };
  return { ...earlier, ...later };
}

export function usePatchAutosave<P extends object>(
  save: (patch: Partial<P>) => Promise<SaveResult>,
  delay = 800,
) {
  const [state, setState] = useState<SaveState>({ kind: "idle" });
  const pending = useRef<Partial<P> | null>(null);
  const saveRef = useRef(save);
  useEffect(() => {
    saveRef.current = save;
  });
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const queue = useRef<Promise<boolean>>(Promise.resolve(true));
  const alive = useRef(true);

  const show = useCallback((next: SaveState) => {
    if (alive.current) setState(next);
  }, []);

  const flush = useCallback((): Promise<boolean> => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    const run = async (): Promise<boolean> => {
      let wrote = false;
      while (pending.current) {
        const patch = pending.current;
        pending.current = null;
        show({ kind: "saving" });
        let result: SaveResult;
        try {
          result = await saveRef.current(patch);
        } catch {
          result = { error: OFFLINE };
        }
        if ("error" in result) {
          // Keep it, under anything typed since, for the next try.
          pending.current = mergePatch(patch, pending.current);
          show({ kind: "error", message: result.error });
          if (wrote) noteDraftChanged();
          return false;
        }
        wrote = true;
      }
      if (wrote) {
        show({ kind: "saved" });
        noteDraftChanged();
      }
      return true;
    };
    queue.current = queue.current.then(run, run);
    return queue.current;
  }, [show]);

  const set = useCallback(
    (patch: Partial<P>) => {
      pending.current = mergePatch(pending.current, patch);
      setState({ kind: "saving" });
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => {
        void flush();
      }, delay);
    },
    [delay, flush],
  );

  useEffect(() => {
    alive.current = true;
    flushers.add(flush);
    const warn = (event: BeforeUnloadEvent) => {
      if (!pending.current) return;
      void flush();
      event.preventDefault();
      event.returnValue = "";
    };
    const hidden = () => {
      if (document.visibilityState === "hidden") void flush();
    };
    const blur = () => {
      void flush();
    };
    window.addEventListener("beforeunload", warn);
    window.addEventListener("blur", blur);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      window.removeEventListener("beforeunload", warn);
      window.removeEventListener("blur", blur);
      document.removeEventListener("visibilitychange", hidden);
      flushers.delete(flush);
      // Leaving the page by any route saves what is left.
      alive.current = false;
      void flush();
    };
  }, [flush]);

  /**
   * Drops whatever is still waiting (a save the server refused, or one not
   * sent yet) once any save under way has finished, so nothing is sent after
   * it: for a row about to be deleted, after a `flush`.
   */
  const discard = useCallback(async (): Promise<void> => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    await queue.current.catch(() => false);
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    pending.current = null;
  }, []);

  return { state, set, flush, discard };
}
