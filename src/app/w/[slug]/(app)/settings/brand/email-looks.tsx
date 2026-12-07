"use client";

import { useActionState, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { FormMessage } from "@/components/ui/form-message";
import { Input, Label } from "@/components/ui/input";
import { Section } from "@/components/ui/section";
import { SubmitButton } from "@/components/ui/submit-button";
import { addEmailLook, removeEmailLook, renameEmailLook, type LookState } from "./actions";

export type LookCard = {
  id: string;
  name: string;
  about: string;
  /** The look drawn with its example's own words, for the preview. */
  html: string;
};

const FROM_WORDS =
  "A picture (PNG or JPEG, up to 5 MB), a PDF (up to 20 MB) or an HTML file (up to 2 MB).";

/**
 * Emails the business likes, read into templates that "Write with Claude" offers first. Only the
 * template is kept; the uploaded file is read once and let go.
 */
export function EmailLooks({
  slug,
  brandId,
  looks,
  canEdit,
  max,
}: {
  slug: string;
  brandId: string | null;
  looks: LookCard[];
  canEdit: boolean;
  max: number;
}) {
  const [state, action] = useActionState<LookState, FormData>(addEmailLook.bind(null, slug), {});
  return (
    <Section
      title="Email looks from your examples"
      description="Upload an email you like and Claude rebuilds it as a template from the builder's own blocks: its bands, columns, badges, buttons, photos and product cards, in your colors and type. The places that change from one email to the next (the announcement, the headline, the story) are kept as spaces for new words. When you write an email with Claude, your looks are offered first and Claude writes words to fit each one. The preview shows the template with your example's own words. You can also make a look in the email builder: open an email, then choose “Save as a look for Write with Claude” from the menu beside Save."
    >
      {looks.length > 0 && (
        <ul className="flex flex-wrap gap-3">
          {looks.map((look) => (
            <LookItem key={look.id} slug={slug} brandId={brandId} look={look} canEdit={canEdit} />
          ))}
        </ul>
      )}
      {canEdit && looks.length < max && (
        <Card>
          <CardContent className="flex flex-col gap-3 pt-4">
            <form action={action} className="flex flex-col gap-3">
              {brandId && <input type="hidden" name="brand_id" value={brandId} />}
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="look-example">An email you like</Label>
                <input
                  id="look-example"
                  name="example"
                  type="file"
                  required
                  accept=".png,.jpg,.jpeg,.pdf,.html,.htm,image/png,image/jpeg,application/pdf,text/html"
                  className="text-sm"
                />
                <span className="text-muted-foreground text-xs">
                  {FROM_WORDS} The file is read once and not kept. Nothing in an HTML file is run or
                  loaded; Claude only reads it.
                </span>
              </div>
              <div className="flex flex-col gap-1.5 sm:max-w-sm">
                <Label htmlFor="look-name">Name (optional)</Label>
                <Input id="look-name" name="name" maxLength={40} placeholder="Workshop news" />
              </div>
              <FormMessage>{state.error}</FormMessage>
              {state.added && (
                <p className="text-sm" role="status">
                  Added &ldquo;{state.added}&rdquo;. It&rsquo;s offered first when you write an
                  email with Claude.
                </p>
              )}
              <SubmitButton
                variant="outline"
                pendingText="Claude is rebuilding it… this can take a minute"
                className="sm:w-fit"
              >
                Read this example
              </SubmitButton>
            </form>
          </CardContent>
        </Card>
      )}
      {canEdit && looks.length >= max && (
        <p className="text-muted-foreground text-sm">
          You&rsquo;re keeping {max} looks, the most there&rsquo;s room for. Remove one to add
          another.
        </p>
      )}
      {!canEdit && looks.length === 0 && (
        <p className="text-muted-foreground text-sm">
          No looks yet. An owner or admin can add some here.
        </p>
      )}
    </Section>
  );
}

function LookItem({
  slug,
  brandId,
  look,
  canEdit,
}: {
  slug: string;
  brandId: string | null;
  look: LookCard;
  canEdit: boolean;
}) {
  const [name, setName] = useState(look.name);
  const [error, setError] = useState<string | undefined>();
  const [pending, start] = useTransition();
  const changed = name.trim() !== look.name && name.trim().length > 0;
  return (
    <li className="bg-card flex w-[318px] flex-col gap-2 rounded-lg border p-2">
      <span className="border-border block h-[420px] w-[300px] overflow-hidden rounded border bg-white">
        <iframe
          title={`${look.name} preview`}
          srcDoc={look.html}
          sandbox=""
          loading="lazy"
          tabIndex={-1}
          className="pointer-events-none h-[840px] w-[600px] origin-top-left scale-50 border-0"
        />
      </span>
      {canEdit ? (
        <form
          className="flex gap-2 px-1"
          onSubmit={(event) => {
            event.preventDefault();
            if (!changed) return;
            start(async () =>
              setError((await renameEmailLook(slug, brandId, look.id, name)).error),
            );
          }}
        >
          <Input
            aria-label="Look name"
            value={name}
            maxLength={40}
            onChange={(event) => setName(event.target.value)}
          />
          {changed && (
            <Button type="submit" variant="outline" size="sm" disabled={pending}>
              Rename
            </Button>
          )}
        </form>
      ) : (
        <span className="px-1 text-sm font-semibold">{look.name}</span>
      )}
      {look.about && <span className="text-muted-foreground px-1 text-xs">{look.about}</span>}
      <FormMessage>{error}</FormMessage>
      {canEdit && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="self-start"
          disabled={pending}
          onClick={() =>
            start(async () => setError((await removeEmailLook(slug, brandId, look.id)).error))
          }
        >
          Remove
        </Button>
      )}
    </li>
  );
}
