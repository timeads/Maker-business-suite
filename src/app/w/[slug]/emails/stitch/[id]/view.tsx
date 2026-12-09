"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { FormMessage } from "@/components/ui/form-message";
import { renderFixedEmail } from "@/lib/design/fixed-email";
import { convertMeasuredPage, type ConvertResult } from "@/lib/stitch/convert";
import type { MeasuredPage } from "@/lib/stitch/measured";
import { keepStitchEmail } from "../../stitch-actions";

const FRAME_WIDTH = 720;
const SHOWN = 0.5;

/**
 * Stitch's own page runs in a sandboxed frame (its own policy, no way back to
 * us but one message), where the browser lays it out and our script measures
 * it. The measurements become our email, shown beside it as it will be sent.
 */
export function StitchDesignView({
  slug,
  id,
  title: firstTitle,
  back,
}: {
  slug: string;
  id: string;
  title: string;
  back: string;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [result, setResult] = useState<ConvertResult | null>(null);
  const [failed, setFailed] = useState(false);
  const [height, setHeight] = useState(1600);
  const [title, setTitle] = useState(firstTitle);
  const [error, setError] = useState("");
  const [pending, start] = useTransition();

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (!frame.current || event.source !== frame.current.contentWindow) return;
      const data = event.data as { type?: string; page?: MeasuredPage; error?: boolean };
      if (data?.type !== "mbs-stitch-measure") return;
      if (data.error || !data.page) {
        setFailed(true);
        return;
      }
      const r = data.page.tree?.r;
      if (Array.isArray(r) && typeof r[3] === "number")
        setHeight(Math.min(8000, Math.max(400, r[3])));
      const converted = convertMeasuredPage(data.page);
      if (converted) setResult(converted);
      else setFailed(true);
    };
    window.addEventListener("message", onMessage);
    const timer = setTimeout(() => setFailed((f) => f || !frame.current), 30_000);
    return () => {
      window.removeEventListener("message", onMessage);
      clearTimeout(timer);
    };
  }, []);

  const html = useMemo(
    () => (result ? renderFixedEmail(result.email, title) : ""),
    [result, title],
  );

  return (
    <div className="bg-background flex h-dvh flex-col">
      <header className="bg-card flex flex-wrap items-center gap-3 border-b px-4 py-3">
        <Link href={back} className="text-link text-sm hover:underline">
          ← Emails
        </Link>
        <label className="flex min-w-0 flex-1 items-center gap-2">
          <span className="text-muted-foreground text-xs">Name</span>
          <input
            value={title}
            maxLength={160}
            onChange={(e) => setTitle(e.target.value)}
            className="border-input bg-card h-8 min-w-0 flex-1 rounded-full border px-3 text-sm"
          />
        </label>
        <Button
          type="button"
          disabled={!result || pending}
          onClick={() =>
            start(async () => {
              setError("");
              const out = await keepStitchEmail(slug, id, result?.email, title);
              if (out?.error) setError(out.error);
            })
          }
        >
          {pending ? "Keeping…" : "Keep this email"}
        </Button>
      </header>
      {error && (
        <div className="px-4 pt-3">
          <FormMessage>{error}</FormMessage>
        </div>
      )}
      <div className="flex min-h-0 flex-1 flex-wrap gap-6 overflow-auto p-4">
        <section className="flex flex-col gap-2">
          <h2 className="text-label font-semibold">Stitch&apos;s design</h2>
          <div
            className="overflow-hidden rounded border bg-white"
            style={{ width: FRAME_WIDTH * SHOWN, height: height * SHOWN }}
          >
            <iframe
              ref={frame}
              title="Stitch's design"
              src={`/api/emails/stitch/${id}/frame`}
              sandbox="allow-scripts"
              tabIndex={-1}
              className="pointer-events-none origin-top-left border-0"
              style={{ width: FRAME_WIDTH, height, transform: `scale(${SHOWN})` }}
            />
          </div>
        </section>
        <section className="flex max-w-[640px] min-w-[320px] flex-1 flex-col gap-2">
          <h2 className="text-label font-semibold">As an email</h2>
          {result ? (
            <>
              <iframe
                title="The email"
                srcDoc={html}
                sandbox=""
                className="h-[70vh] w-full rounded border bg-white"
              />
              <ul className="text-muted-foreground list-disc pl-5 text-xs">
                <li>
                  Stitch&apos;s photos are its own stand-ins. Swap them for yours once you keep the
                  email.
                </li>
                {result.dropped.icons > 0 && (
                  <li>
                    {result.dropped.icons === 1
                      ? "One small icon was"
                      : `${result.dropped.icons} small icons were`}{" "}
                    left out: email apps can&apos;t show Stitch&apos;s icon font.
                  </li>
                )}
                {result.dropped.pictures > 0 && (
                  <li>
                    {result.dropped.pictures === 1
                      ? "One picture"
                      : `${result.dropped.pictures} pictures`}{" "}
                    had no web address and was left out.
                  </li>
                )}
                <li>Gmail may show photos a little taller or shorter than Stitch drew them.</li>
              </ul>
            </>
          ) : failed ? (
            <p className="text-sm">
              This design couldn&apos;t be measured. Reload the page, or ask Stitch again.
            </p>
          ) : (
            <p className="text-muted-foreground text-sm">Measuring Stitch&apos;s page…</p>
          )}
        </section>
      </div>
    </div>
  );
}
