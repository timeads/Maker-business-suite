"use client";

import { useActionState, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { FormMessage } from "@/components/ui/form-message";
import { SubmitButton } from "@/components/ui/submit-button";
import {
  createEmail,
  keepEmailLook,
  writeEmailWithClaude,
  type EmailLookChoice,
  type EmailState,
  type WriteEmailState,
} from "../../../emails/actions";

/** Pick a starter; the email opens in the builder straight away. */
export function NewEmail({
  slug,
  starters,
  brandId = null,
}: {
  slug: string;
  starters: { id: string; name: string; about: string }[];
  /** The brand it is drawn in; null for the main brand. */
  brandId?: string | null;
}) {
  const [state, action] = useActionState<EmailState, FormData>(createEmail.bind(null, slug), {});
  return (
    <form action={action} className="flex flex-col gap-3">
      {brandId && <input type="hidden" name="brand_id" value={brandId} />}
      <fieldset className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <legend className="sr-only">Start from</legend>
        {starters.map((starter, index) => (
          <label
            key={starter.id}
            className="bg-card hover:bg-hover has-checked:border-teal has-checked:ring-teal flex cursor-pointer flex-col gap-1 rounded-lg border p-3 has-checked:ring-1"
          >
            <span className="flex items-center gap-2 text-sm font-semibold">
              <input type="radio" name="template" value={starter.id} defaultChecked={index === 0} />
              {starter.name}
            </span>
            <span className="text-muted-foreground text-xs">{starter.about}</span>
          </label>
        ))}
      </fieldset>
      <FormMessage>{state.error}</FormMessage>
      <SubmitButton pendingText="Opening…" className="sm:w-fit">
        Start this email
      </SubmitButton>
    </form>
  );
}

/**
 * Describe the email; Claude writes a first draft in your voice, laid out three ways. Pick the
 * look you like and it opens in the builder.
 */
export function WriteWithClaude({
  slug,
  brandId = null,
}: {
  slug: string;
  brandId?: string | null;
}) {
  const [state, action] = useActionState<WriteEmailState, FormData>(
    writeEmailWithClaude.bind(null, slug),
    {},
  );
  return (
    <div className="flex flex-col gap-5">
      <form action={action} className="flex flex-col gap-3">
        {brandId && <input type="hidden" name="brand_id" value={brandId} />}
        <label className="flex flex-col gap-1.5">
          <span className="text-xs leading-tight font-semibold">What is this email about?</span>
          <textarea
            name="ask"
            rows={3}
            required
            minLength={8}
            maxLength={2000}
            defaultValue={state.prompt}
            placeholder="Six new autumn rugs are in the shop. 15% off this weekend with the code LEAVES."
            className="border-input bg-card placeholder:text-muted-foreground focus-visible:border-foreground focus-visible:ring-foreground/15 font-read w-full rounded-sm border px-[11px] py-2 text-sm outline-none focus-visible:ring-2"
          />
          <span className="text-muted-foreground text-xs">
            Give the facts: dates, prices, codes. Claude won&rsquo;t make them up; anything missing
            is left as a gap [like this] for you to fill in. If your shop sells what the email is
            about, its own photos and prices go in.
          </span>
        </label>
        <details className="text-sm">
          <summary className="cursor-pointer text-xs font-semibold">
            Use an example for this email (optional)
          </summary>
          <div className="mt-2 flex flex-col gap-1.5">
            <input
              name="example"
              type="file"
              aria-label="An email to follow"
              accept=".png,.jpg,.jpeg,.pdf,.html,.htm,image/png,image/jpeg,application/pdf,text/html"
              className="text-sm"
            />
            <span className="text-muted-foreground text-xs">
              An email whose layout you&rsquo;d like this one to follow: a picture, PDF or HTML
              file. Claude rebuilds its design first, then writes to fit it, so this takes a little
              longer. It&rsquo;s offered as the first look and isn&rsquo;t kept. To keep a look for
              every email, add it under Settings → Brand kit.
            </span>
          </div>
        </details>
        <FormMessage>{state.error}</FormMessage>
        {state.notice && <p className="text-muted-foreground text-xs">{state.notice}</p>}
        <SubmitButton variant="dark" pendingText="Claude is writing…" className="sm:w-fit">
          {state.looks ? "Write it again" : "Write a first draft"}
        </SubmitButton>
      </form>
      {state.looks && state.looks.length > 0 && (
        <LookChooser
          key={state.looks.map((l) => l.html.length).join("-")}
          slug={slug}
          brandId={brandId}
          prompt={state.prompt ?? ""}
          looks={state.looks}
        />
      )}
    </div>
  );
}

/** The same words in three looks, side by side; the chosen one is saved and opened. */
function LookChooser({
  slug,
  brandId,
  prompt,
  looks,
}: {
  slug: string;
  brandId: string | null;
  prompt: string;
  looks: EmailLookChoice[];
}) {
  const [picked, setPicked] = useState(looks[0].look);
  const [error, setError] = useState<string | undefined>();
  const [pending, start] = useTransition();
  const chosen = looks.find((l) => l.look === picked) ?? looks[0];
  return (
    <section className="flex flex-col gap-3" aria-label="Choose a look">
      <div>
        <h3 className="text-sm font-semibold">Choose a look</h3>
        <p className="text-muted-foreground text-xs">
          Same words, three layouts in your brand&rsquo;s colors. Looks from your examples come
          first. You can change anything in the builder afterwards. Banners show as text here; their
          pictures are drawn when the email opens.
        </p>
      </div>
      <fieldset className="flex flex-wrap gap-3">
        <legend className="sr-only">Look</legend>
        {looks.map((l) => (
          <label
            key={l.look}
            className="bg-card hover:bg-hover has-checked:border-teal has-checked:ring-teal flex w-[318px] cursor-pointer flex-col gap-2 rounded-lg border p-2 has-checked:ring-2"
          >
            <span className="border-border block h-[420px] w-[300px] overflow-hidden rounded border bg-white">
              <iframe
                title={`${l.name} preview`}
                srcDoc={l.html}
                sandbox=""
                loading="lazy"
                tabIndex={-1}
                className="pointer-events-none h-[840px] w-[600px] origin-top-left scale-50 border-0"
              />
            </span>
            <span className="flex items-center gap-2 px-1 text-sm font-semibold">
              <input
                type="radio"
                name="look"
                value={l.look}
                checked={picked === l.look}
                onChange={() => setPicked(l.look)}
              />
              {l.name}
            </span>
            <span className="text-muted-foreground px-1 text-xs">{l.about}</span>
          </label>
        ))}
      </fieldset>
      <FormMessage>{error}</FormMessage>
      <Button
        type="button"
        className="sm:w-fit"
        disabled={pending}
        onClick={() =>
          start(async () => {
            const result = await keepEmailLook(slug, chosen.doc, prompt, brandId);
            if (result?.error) setError(result.error);
          })
        }
      >
        {pending ? "Opening…" : `Use “${chosen.name}”`}
      </Button>
    </section>
  );
}
