"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { FormMessage } from "@/components/ui/form-message";
import { UNSUBSCRIBE_PLACEHOLDER } from "@/lib/design/email";
import { UNSUBSCRIBE_TAG } from "@/lib/design/email-doc";
import {
  findNode,
  parseFixedEmail,
  removeNode,
  renderFixedEmail,
  updateNode,
  walkFixed,
  type FixedEmail,
  type FixedImg,
  type FixedNode,
  type FixedRun,
} from "@/lib/design/fixed-email";
import { listPhotos } from "../actions";
import { openInFullEditor, saveFixedEmail } from "../stitch-actions";

type Photo = { id: string; url: string; title: string; tags: string[] };

const field = "border-input bg-card w-full rounded-sm border px-2 py-1.5 text-sm";
const HEX = /^#[0-9a-f]{6}$/;

/**
 * An email kept from a Stitch design. Its layout stays as Stitch drew it;
 * click anything in it to change the words, links, colors or pictures.
 */
export function FixedEditor({
  slug,
  id,
  initial,
  initialTitle,
}: {
  slug: string;
  id: string;
  initial: FixedEmail;
  initialTitle: string;
}) {
  const [email, setEmail] = useState(initial);
  const [title, setTitle] = useState(initialTitle);
  const [saved, setSaved] = useState({ email: initial, title: initialTitle });
  const [selected, setSelected] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [pending, start] = useTransition();
  const preview = useRef<HTMLIFrameElement>(null);
  const scroll = useRef(0);
  const dirty = email !== saved.email || title !== saved.title;

  const html = useMemo(() => {
    const page = renderFixedEmail(email, title, { marks: true });
    const mark = selected
      ? `[data-fx="${selected}"]{outline:2px solid #4b54c9;outline-offset:2px}`
      : "";
    return page.replace(
      "</head>",
      `<style>[data-fx]{cursor:pointer}[data-fx]:hover{outline:1px dashed #4b54c9;outline-offset:2px}${mark}</style></head>`,
    );
  }, [email, title, selected]);

  // Clicks in the preview pick what to change. The preview runs no script of its own.
  const wire = useCallback(() => {
    const doc = preview.current?.contentDocument;
    if (!doc) return;
    doc.defaultView?.scrollTo(0, scroll.current);
    doc.defaultView?.addEventListener("scroll", () => {
      scroll.current = doc.defaultView?.scrollY ?? 0;
    });
    doc.addEventListener("click", (event) => {
      event.preventDefault();
      const target = (event.target as Element | null)?.closest?.("[data-fx]");
      setSelected(target?.getAttribute("data-fx") ?? null);
    });
  }, []);

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const node = selected ? findNode(email, selected) : null;
  const change = (nodeId: string, fn: (n: FixedNode) => FixedNode) =>
    setEmail((e) => updateNode(e, nodeId, fn));

  const pictures = useMemo(() => {
    const list: FixedImg[] = [];
    walkFixed(email.root, (n) => {
      if (n.t === "img") list.push(n);
    });
    return list;
  }, [email]);

  const save = () =>
    start(async () => {
      setError("");
      setNote("");
      const checked = parseFixedEmail(email);
      if (!checked) {
        setError("Something in this email isn't allowed. Links and pictures must start https://.");
        return;
      }
      const out = await saveFixedEmail(slug, id, checked, title);
      if (out.error) setError(out.error);
      else {
        setSaved({ email, title });
        setNote("Saved.");
      }
    });

  const toBuilder = () => {
    setNote("");
    if (dirty) {
      setError("Save your changes first, then open it in the full editor.");
      return;
    }
    setError("");
    start(async () => {
      const out = await openInFullEditor(slug, id);
      if (out?.error) setError(out.error);
    });
  };

  const copy = async () => {
    setNote("");
    try {
      await navigator.clipboard.writeText(renderFixedEmail(email, title));
      setNote("Copied. Paste it into your email tool as HTML.");
    } catch {
      setError("Your browser wouldn't copy. Try again.");
    }
  };

  return (
    <div className="bg-background flex h-dvh flex-col">
      <header className="bg-card flex flex-wrap items-center gap-3 border-b px-4 py-3">
        <Link href={`/w/${slug}/social/emails`} className="text-link text-sm hover:underline">
          ← Emails
        </Link>
        <input
          aria-label="Name"
          value={title}
          maxLength={160}
          onChange={(e) => setTitle(e.target.value)}
          className="border-input bg-card h-8 min-w-0 flex-1 rounded-full border px-3 text-sm font-semibold"
        />
        {note && <span className="text-muted-foreground text-xs">{note}</span>}
        <Button
          type="button"
          variant="outline"
          disabled={pending}
          onClick={toBuilder}
          title="Makes a copy built from the editor's blocks, to change freely and save as a template or a look for Write with Claude. This one stays as it is."
        >
          Open in the full editor
        </Button>
        <Button type="button" variant="outline" onClick={copy}>
          Copy HTML
        </Button>
        <Button
          type="button"
          variant={dirty ? "default" : "outline"}
          disabled={pending || !dirty}
          onClick={save}
        >
          {pending ? "Saving…" : dirty ? "Save" : "Saved"}
        </Button>
      </header>
      {error && (
        <div className="px-4 pt-3">
          <FormMessage>{error}</FormMessage>
        </div>
      )}
      <div className="flex min-h-0 flex-1">
        <div className="min-w-0 flex-1 overflow-hidden p-4">
          <iframe
            ref={preview}
            title="Email preview"
            srcDoc={html}
            sandbox="allow-same-origin"
            onLoad={wire}
            className="h-full w-full rounded border bg-white"
          />
        </div>
        <aside className="bg-card w-[340px] shrink-0 overflow-y-auto border-l p-4">
          {node ? (
            <NodePanel
              key={node.id}
              slug={slug}
              node={node}
              onChange={(fn) => change(node.id, fn)}
              onRemove={
                node.id === email.root.id
                  ? undefined
                  : () => {
                      setEmail((e) => removeNode(e, node.id));
                      setSelected(null);
                    }
              }
              onDone={() => setSelected(null)}
            />
          ) : (
            <div className="flex flex-col gap-4">
              <p className="text-sm">Click anything in the email to change it.</p>
              <label className="flex flex-col gap-1">
                <span className="text-xs font-semibold">Preview line</span>
                <input
                  value={email.preheader}
                  maxLength={300}
                  placeholder="The short line shown after the subject in an inbox"
                  onChange={(e) => setEmail((x) => ({ ...x, preheader: e.target.value }))}
                  className={field}
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-xs font-semibold">Page background</span>
                <input
                  type="color"
                  value={email.pageBg}
                  onChange={(e) =>
                    HEX.test(e.target.value) && setEmail((x) => ({ ...x, pageBg: e.target.value }))
                  }
                  className="h-8 w-16 rounded border"
                />
              </label>
              {pictures.length > 0 && (
                <div className="flex flex-col gap-2">
                  <span className="text-xs font-semibold">Photos in this email</span>
                  <p className="text-muted-foreground text-xs">
                    Stitch&apos;s photos are stand-ins. Click one to swap it for yours.
                  </p>
                  <div className="grid grid-cols-3 gap-2">
                    {pictures.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => setSelected(p.id)}
                        className="aspect-square overflow-hidden rounded border"
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={p.src} alt={p.alt} className="h-full w-full object-cover" />
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}

function LinkField({
  value,
  onChange,
  offerUnsubscribe,
}: {
  value: string;
  onChange: (href: string | undefined) => void;
  offerUnsubscribe?: boolean;
}) {
  const [text, setText] = useState(value);
  const ok =
    text === "" ||
    /^https:\/\/\S+$/.test(text) ||
    /^mailto:\S+$/.test(text) ||
    text === UNSUBSCRIBE_TAG ||
    text === UNSUBSCRIBE_PLACEHOLDER;
  return (
    <label className="flex flex-col gap-1">
      <span className="text-xs font-semibold">Link</span>
      <input
        value={text}
        placeholder="https://"
        onChange={(e) => {
          const v = e.target.value.trim();
          setText(v);
          const good =
            v === "" ||
            /^https:\/\/\S+$/.test(v) ||
            /^mailto:\S+$/.test(v) ||
            v === UNSUBSCRIBE_TAG ||
            v === UNSUBSCRIBE_PLACEHOLDER;
          if (good) onChange(v || undefined);
        }}
        className={field}
      />
      {!ok && <span className="text-brick text-xs">Links start https:// (or mailto:).</span>}
      {offerUnsubscribe && (
        <span className="flex flex-wrap gap-1">
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => {
              setText(UNSUBSCRIBE_TAG);
              onChange(UNSUBSCRIBE_TAG);
            }}
          >
            Shopify Email&apos;s unsubscribe link
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => {
              setText(UNSUBSCRIBE_PLACEHOLDER);
              onChange(UNSUBSCRIBE_PLACEHOLDER);
            }}
          >
            A marker to replace
          </Button>
        </span>
      )}
    </label>
  );
}

function NodePanel({
  slug,
  node,
  onChange,
  onRemove,
  onDone,
}: {
  slug: string;
  node: FixedNode;
  onChange: (fn: (n: FixedNode) => FixedNode) => void;
  onRemove?: () => void;
  onDone: () => void;
}) {
  const footer = (
    <div className="flex flex-wrap gap-2 border-t pt-3">
      <Button type="button" size="sm" variant="outline" onClick={onDone}>
        Done
      </Button>
      {onRemove && (
        <Button type="button" size="sm" variant="danger" onClick={onRemove}>
          Take this out
        </Button>
      )}
    </div>
  );

  if (node.t === "text") {
    const setRun = (i: number, patch: Partial<FixedRun>) =>
      onChange((n) =>
        n.t === "text"
          ? { ...n, runs: n.runs.map((r, j) => (j === i ? { ...r, ...patch } : r)) }
          : n,
      );
    return (
      <div className="flex flex-col gap-4">
        <h2 className="text-title-sm">Words</h2>
        {node.runs.map((run, i) =>
          run.text === "\n" ? null : (
            <div key={i} className="flex flex-col gap-2 rounded border p-2">
              <textarea
                value={run.text}
                rows={Math.min(8, Math.max(1, Math.ceil(run.text.length / 34)))}
                maxLength={4000}
                onChange={(e) => setRun(i, { text: e.target.value })}
                className={field}
              />
              {(run.href !== undefined || run.bg) && (
                <LinkField
                  value={run.href ?? ""}
                  onChange={(href) => setRun(i, { href })}
                  offerUnsubscribe={/unsubscribe/i.test(run.text)}
                />
              )}
              {run.bg && (
                <label className="flex items-center gap-2 text-xs font-semibold">
                  Button color
                  <input
                    type="color"
                    value={run.bg}
                    onChange={(e) => HEX.test(e.target.value) && setRun(i, { bg: e.target.value })}
                    className="h-7 w-12 rounded border"
                  />
                </label>
              )}
            </div>
          ),
        )}
        {node.runs.every((r) => r.href === undefined && !r.bg) && (
          <LinkField
            value=""
            onChange={(href) =>
              onChange((n) =>
                n.t === "text" ? { ...n, runs: n.runs.map((r) => ({ ...r, href })) } : n,
              )
            }
            offerUnsubscribe={node.runs.some((r) => /unsubscribe/i.test(r.text))}
          />
        )}
        <div className="flex flex-wrap gap-4">
          <label className="flex items-center gap-2 text-xs font-semibold">
            Color
            <input
              type="color"
              value={node.color}
              onChange={(e) =>
                HEX.test(e.target.value) &&
                onChange((n) => (n.t === "text" ? { ...n, color: e.target.value } : n))
              }
              className="h-7 w-12 rounded border"
            />
          </label>
          <label className="flex items-center gap-2 text-xs font-semibold">
            Size
            <input
              type="number"
              min={8}
              max={96}
              value={Math.round(node.size)}
              onChange={(e) => {
                const size = Number(e.target.value);
                if (!Number.isFinite(size) || size < 8 || size > 96) return;
                onChange((n) =>
                  n.t === "text"
                    ? {
                        ...n,
                        size,
                        lineHeight: Math.round((n.lineHeight / n.size) * size * 2) / 2,
                        runs: n.runs.map((r) => ({ ...r, size: undefined })),
                      }
                    : n,
                );
              }}
              className="border-input bg-card h-7 w-16 rounded-sm border px-2 text-sm"
            />
          </label>
        </div>
        {footer}
      </div>
    );
  }

  if (node.t === "img")
    return <PicturePanel slug={slug} node={node} onChange={onChange} footer={footer} />;

  return (
    <div className="flex flex-col gap-4">
      <h2 className="text-title-sm">Section</h2>
      <label className="flex items-center gap-2 text-xs font-semibold">
        Background
        <input
          type="color"
          value={node.bg ?? "#ffffff"}
          onChange={(e) =>
            HEX.test(e.target.value) &&
            onChange((n) => (n.t === "box" ? { ...n, bg: e.target.value } : n))
          }
          className="h-7 w-12 rounded border"
        />
      </label>
      {node.href !== undefined && (
        <LinkField
          value={node.href}
          onChange={(href) => onChange((n) => (n.t === "box" ? { ...n, href } : n))}
        />
      )}
      {footer}
    </div>
  );
}

function PicturePanel({
  slug,
  node,
  onChange,
  footer,
}: {
  slug: string;
  node: FixedImg;
  onChange: (fn: (n: FixedNode) => FixedNode) => void;
  footer: React.ReactNode;
}) {
  const [photos, setPhotos] = useState<Photo[] | null>(null);
  const [loading, startLoading] = useTransition();
  const [address, setAddress] = useState(node.src);
  const set = (patch: Partial<FixedImg>) =>
    onChange((n) => (n.t === "img" ? { ...n, ...patch } : n));
  return (
    <div className="flex flex-col gap-4">
      <h2 className="text-title-sm">Picture</h2>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={node.src}
        alt={node.alt}
        className="max-h-48 w-full rounded border object-contain"
      />
      <p className="text-muted-foreground text-xs">
        It keeps the space Stitch gave it ({Math.round(node.width)} × {Math.round(node.height)}); a
        photo of another shape is cropped to fit where email apps allow it.
      </p>
      {photos === null ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={loading}
          onClick={() => startLoading(async () => setPhotos(await listPhotos(slug)))}
        >
          {loading ? "Opening…" : "Choose one of your photos"}
        </Button>
      ) : photos.length === 0 ? (
        <p className="text-sm">No photos yet. Add some on Social → Assets.</p>
      ) : (
        <div className="grid max-h-72 grid-cols-3 gap-2 overflow-y-auto">
          {photos.map((p) => (
            <button
              key={p.id}
              type="button"
              title={p.title}
              onClick={() => {
                setAddress(p.url);
                set({ src: p.url, alt: node.alt || p.title });
              }}
              className="aspect-square overflow-hidden rounded border"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={p.url} alt={p.title} className="h-full w-full object-cover" />
            </button>
          ))}
        </div>
      )}
      <label className="flex flex-col gap-1">
        <span className="text-xs font-semibold">Or a picture&apos;s web address</span>
        <input
          value={address}
          onChange={(e) => {
            const v = e.target.value.trim();
            setAddress(v);
            if (/^https:\/\/[^\s"'<>]+$/.test(v)) set({ src: v });
          }}
          className={field}
        />
      </label>
      <label className="flex flex-col gap-1">
        <span className="text-xs font-semibold">Words for people who can&apos;t see it</span>
        <input
          value={node.alt}
          maxLength={300}
          onChange={(e) => set({ alt: e.target.value })}
          className={field}
        />
      </label>
      <LinkField value={node.href ?? ""} onChange={(href) => set({ href })} />
      {footer}
    </div>
  );
}
