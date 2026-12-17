"use client";

import { useEffect, useId, useRef } from "react";
import { Button } from "@/components/ui/button";

/**
 * "Are you sure?" as a real modal (the browser's own <dialog>: focus stays
 * inside, Escape closes it). The dialog is always in the page and is opened
 * and closed with `showModal()` / `close()`, so the browser hands focus back
 * to whatever opened it; we also put focus back on that element ourselves.
 * Shown while `open`; the confirm button is the dialog's one filled button
 * and takes focus when it opens.
 */
export function ConfirmDialog({
  open,
  title,
  body,
  confirm,
  danger = false,
  busy = false,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  body: React.ReactNode;
  confirm: string;
  danger?: boolean;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const opener = useRef<Element | null>(null);
  // Whether the page still means it to be open, so a close we asked for
  // ourselves (after Confirm) isn't taken for a Cancel.
  const wanted = useRef(open);
  const titleId = useId();
  const bodyId = useId();

  useEffect(() => {
    wanted.current = open;
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      opener.current = document.activeElement;
      dialog.showModal();
      confirmRef.current?.focus();
    }
    if (!open && dialog.open) dialog.close();
  }, [open]);

  const restoreFocus = () => {
    const back = opener.current;
    opener.current = null;
    if (back instanceof HTMLElement && back.isConnected) back.focus();
  };

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      aria-describedby={bodyId}
      className="fixed inset-0 m-0 h-full max-h-none w-full max-w-none place-items-center overflow-y-auto bg-transparent p-4 backdrop:bg-black/50 open:grid"
      onCancel={(event) => {
        // Escape does nothing while the action is under way.
        if (busy) event.preventDefault();
      }}
      onClose={() => {
        restoreFocus();
        if (wanted.current) onCancel();
      }}
      onPointerDown={(event) => {
        // A press on the dialog itself, not on the box in it, is a press on the backdrop.
        if (event.target === event.currentTarget && !busy) onCancel();
      }}
    >
      <div className="bg-card text-foreground border-border flex w-full max-w-md flex-col gap-4 rounded-xl border p-5 shadow-lg">
        <h2 id={titleId} className="text-title-sm">
          {title}
        </h2>
        <div id={bodyId} className="text-muted-foreground font-read text-body">
          {body}
        </div>
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onCancel} disabled={busy}>
            Cancel
          </Button>
          <Button
            ref={confirmRef}
            type="button"
            variant={danger ? "dark" : "default"}
            onClick={onConfirm}
            disabled={busy}
          >
            {confirm}
          </Button>
        </div>
      </div>
    </dialog>
  );
}
