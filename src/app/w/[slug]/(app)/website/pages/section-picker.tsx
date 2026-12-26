"use client";

import { useEffect, useId, useRef } from "react";
import { Button } from "@/components/ui/button";
import { SECTION_INFO, type SectionKind } from "@/lib/website/sections";

/**
 * "Add a section": the kinds allowed at the chosen spot, each with its plain
 * name, one line on what it is for and a small sketch. A real modal (the
 * browser's own <dialog>), as the confirm dialog is.
 */
export function SectionPicker({
  open,
  kinds,
  busy,
  error = null,
  onPick,
  onClose,
}: {
  open: boolean;
  kinds: SectionKind[];
  busy: boolean;
  /** Why the section asked for wasn't added: shown here, with the picker still open. */
  error?: string | null;
  onPick: (kind: SectionKind) => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const opener = useRef<Element | null>(null);
  const wanted = useRef(open);
  const titleId = useId();

  useEffect(() => {
    wanted.current = open;
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      opener.current = document.activeElement;
      dialog.showModal();
      dialog.querySelector<HTMLButtonElement>("button[data-kind]")?.focus();
    }
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      className="fixed inset-0 m-0 h-full max-h-none w-full max-w-none place-items-center overflow-y-auto bg-transparent p-4 backdrop:bg-black/50 open:grid"
      onCancel={(event) => {
        if (busy) event.preventDefault();
      }}
      onClose={() => {
        const back = opener.current;
        opener.current = null;
        if (back instanceof HTMLElement && back.isConnected) back.focus();
        if (wanted.current) onClose();
      }}
      onPointerDown={(event) => {
        if (event.target === event.currentTarget && !busy) onClose();
      }}
    >
      <div className="bg-card text-foreground border-border flex w-full max-w-2xl flex-col gap-4 rounded-xl border p-5 shadow-lg">
        <div className="flex items-start justify-between gap-3">
          <h2 id={titleId} className="text-title-sm">
            Add a section
          </h2>
          <Button type="button" variant="ghost" size="sm" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
        </div>
        {error && (
          <p role="alert" className="text-brick text-meta">
            {error}
          </p>
        )}
        {kinds.length === 0 ? (
          <p className="text-muted-foreground text-body">
            Nothing more can go here. A page holds up to 30 sections, and a few kinds can only be on
            a page, or on your site, once.
          </p>
        ) : (
          <ul className="grid gap-2 sm:grid-cols-2">
            {kinds.map((kind) => (
              <li key={kind}>
                <button
                  type="button"
                  data-kind={kind}
                  disabled={busy}
                  onClick={() => onPick(kind)}
                  className="border-border hover:bg-hover focus-visible:ring-ring flex h-full w-full items-start gap-3 rounded-xl border p-3 text-left outline-none focus-visible:ring-2 disabled:opacity-50"
                >
                  <Sketch kind={kind} />
                  <span className="flex min-w-0 flex-col gap-0.5">
                    <span className="text-body font-semibold">{SECTION_INFO[kind].name}</span>
                    <span className="text-meta text-muted-foreground">
                      {SECTION_INFO[kind].explain}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </dialog>
  );
}

/** A small drawing of each kind: boxes and lines in the text colour. */
export function Sketch({ kind }: { kind: SectionKind }) {
  const line = (x: number, y: number, w: number, o = 0.5) => (
    <rect x={x} y={y} width={w} height={2} rx={1} fill="currentColor" opacity={o} />
  );
  const box = (x: number, y: number, w: number, h: number, o = 0.25) => (
    <rect x={x} y={y} width={w} height={h} rx={2} fill="currentColor" opacity={o} />
  );
  const pill = (x: number, y: number, w = 14) => (
    <rect x={x} y={y} width={w} height={5} rx={2.5} fill="currentColor" opacity={0.8} />
  );
  const parts: Record<SectionKind, React.ReactNode> = {
    hero: (
      <>
        {box(2, 2, 52, 36, 0.15)}
        {line(8, 10, 26, 0.9)}
        {line(8, 16, 20)}
        {line(8, 20, 18)}
        {pill(8, 27)}
        {box(36, 8, 14, 24)}
      </>
    ),
    classes: (
      <>
        {line(4, 5, 24, 0.9)}
        {[0, 1, 2].map((n) => (
          <g key={n}>
            {box(4, 11 + n * 9, 48, 7, 0.15)}
            {line(7, 13.5 + n * 9, 18)}
            {pill(38, 12 + n * 9, 11)}
          </g>
        ))}
      </>
    ),
    work: (
      <>
        {line(4, 5, 16, 0.9)}
        {[0, 1, 2].map((n) => box(4 + n * 17, 11, 14, 12))}
        {[0, 1, 2].map((n) => box(4 + n * 17, 26, 14, 12))}
      </>
    ),
    about: (
      <>
        {box(4, 6, 18, 26)}
        {line(26, 8, 18, 0.9)}
        {line(26, 14, 26)}
        {line(26, 18, 24)}
        {line(26, 22, 26)}
        {line(26, 26, 18)}
      </>
    ),
    newsletter: (
      <>
        {line(12, 8, 32, 0.9)}
        {line(16, 14, 24)}
        {box(8, 22, 28, 7, 0.15)}
        {pill(38, 23, 12)}
      </>
    ),
    text: (
      <>
        {line(4, 6, 22, 0.9)}
        {line(4, 13, 48)}
        {line(4, 18, 46)}
        {line(4, 23, 48)}
        {line(4, 28, 30)}
      </>
    ),
    text_photo: (
      <>
        {line(4, 8, 18, 0.9)}
        {line(4, 14, 24)}
        {line(4, 18, 22)}
        {line(4, 22, 24)}
        {pill(4, 28, 12)}
        {box(32, 6, 20, 28)}
      </>
    ),
    gallery: (
      <>
        {box(4, 4, 22, 16)}
        {box(30, 4, 22, 16)}
        {box(4, 22, 22, 16)}
        {box(30, 22, 22, 16)}
      </>
    ),
    quote: (
      <>
        <text x={6} y={16} fontSize={16} fill="currentColor" opacity={0.6}>
          “
        </text>
        {line(14, 12, 34, 0.7)}
        {line(14, 17, 30, 0.7)}
        {line(14, 22, 26, 0.7)}
        {line(30, 30, 18)}
      </>
    ),
    faq: (
      <>
        {[0, 1, 2].map((n) => (
          <g key={n}>
            {line(4, 6 + n * 11, 30, 0.9)}
            {line(4, 10 + n * 11, 44)}
          </g>
        ))}
      </>
    ),
    button: (
      <>
        {line(14, 10, 28, 0.9)}
        {line(16, 16, 24)}
        {pill(18, 24, 20)}
      </>
    ),
  };
  return (
    <svg
      aria-hidden
      viewBox="0 0 56 40"
      className="text-foreground border-border size-auto h-10 w-14 shrink-0 rounded-md border"
    >
      {parts[kind]}
    </svg>
  );
}
