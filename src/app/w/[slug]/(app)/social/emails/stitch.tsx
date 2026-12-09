"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useActionState, useEffect, useTransition } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { FormMessage } from "@/components/ui/form-message";
import { SubmitButton } from "@/components/ui/submit-button";
import {
  dismissStitchDesign,
  requestStitchDesign,
  type StitchAskState,
} from "../../../emails/stitch-actions";

export type StitchDesignRow = {
  id: string;
  prompt: string;
  status: "queued" | "working" | "ready" | "failed" | "kept";
  title: string;
  problem: string;
  email_id: string | null;
};

/** Ask Stitch for a design, and see the ones it is working on or has finished. */
export function DesignWithStitch({
  slug,
  brandId,
  designs,
}: {
  slug: string;
  brandId: string | null;
  designs: StitchDesignRow[];
}) {
  const router = useRouter();
  const [state, action] = useActionState<StitchAskState, FormData>(
    requestStitchDesign.bind(null, slug),
    {},
  );
  const waiting = designs.some((d) => d.status === "queued" || d.status === "working");
  // While Stitch is drawing, look again every 20 seconds.
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => router.refresh(), 20_000);
    return () => clearInterval(timer);
  }, [waiting, router]);

  return (
    <div className="flex flex-col gap-4">
      <form action={action} className="flex flex-col gap-3">
        {brandId && <input type="hidden" name="brand_id" value={brandId} />}
        <label className="flex flex-col gap-1.5">
          <span className="text-xs leading-tight font-semibold">What is this email about?</span>
          <textarea
            name="prompt"
            rows={3}
            required
            minLength={8}
            maxLength={2000}
            placeholder="A spring workshop announcement: three dates in South Philly, a photo of a finished rug, and a button to book."
            className="border-input bg-card rounded-sm border px-3 py-2 text-sm"
          />
        </label>
        <p className="text-muted-foreground text-xs">
          We send Stitch your words with your brand colors, type and voice. Stitch usually takes a
          few minutes; you can leave this page and come back.
        </p>
        <FormMessage>{state.error}</FormMessage>
        {state.asked && (
          <p className="text-sm">Asked. It will show up below when Stitch is done.</p>
        )}
        <SubmitButton variant="outline" pendingText="Asking…" className="sm:w-fit">
          Design with Stitch
        </SubmitButton>
      </form>
      {designs.length > 0 && (
        <ul className="divide-border divide-y rounded-lg border">
          {designs.map((d) => (
            <DesignRow key={d.id} slug={slug} design={d} />
          ))}
        </ul>
      )}
    </div>
  );
}

function DesignRow({ slug, design }: { slug: string; design: StitchDesignRow }) {
  const [pending, start] = useTransition();
  const label = design.title || design.prompt;
  return (
    <li className="flex flex-wrap items-center gap-3 px-3 py-2.5">
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold">{label}</p>
        {design.status === "failed" && design.problem && (
          <p className="text-muted-foreground text-xs">{design.problem}</p>
        )}
      </div>
      {design.status === "queued" && <Badge tone="waiting">Waiting for Stitch</Badge>}
      {design.status === "working" && <Badge tone="open">Stitch is drawing it</Badge>}
      {design.status === "failed" && <Badge tone="bad">Didn&apos;t work</Badge>}
      {design.status === "ready" && (
        <Button asChild size="sm" variant="outline">
          <Link href={`/w/${slug}/emails/stitch/${design.id}`}>Look at it</Link>
        </Button>
      )}
      {design.status === "kept" && design.email_id && (
        <Button asChild size="sm" variant="ghost">
          <Link href={`/w/${slug}/emails/${design.email_id}`}>Open the email</Link>
        </Button>
      )}
      {(design.status === "ready" || design.status === "failed" || design.status === "kept") && (
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={pending}
          onClick={() => start(() => dismissStitchDesign(slug, design.id))}
        >
          Take off the list
        </Button>
      )}
    </li>
  );
}
