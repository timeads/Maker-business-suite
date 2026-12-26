"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { giveClassesPage, giveWorkPage } from "../category-actions";
import { ConfirmDialog } from "../confirm-dialog";
import { flushAllSaves, noteDraftChanged } from "../use-autosave";
import { UNDO_WORDS, giveChanges, type GiveFacts, type GiveKind } from "./give-page-words";

const NETWORK = "We couldn't reach the server. Check your connection, then try again.";

const WORDS: Record<GiveKind, { button: string; title: string; explain: string }> = {
  classes: {
    button: "Give classes their own page",
    title: "Give classes their own page?",
    explain:
      "A Classes page with a card for each class, and a short list on your home page that links to it.",
  },
  work: {
    button: "Give your work its own page",
    title: "Give your work its own page?",
    explain:
      "A Work page with all your pieces and your categories above them, and a few pieces on your home page that link to it.",
  },
};

/**
 * One helper's button and its confirm. Pressing it saves what's waiting,
 * makes the change in one go on the server, tells the preview and the
 * publish bar, and opens the new page's editor.
 */
export function GivePageButton({
  slug,
  kind,
  facts,
  variant = "outline",
  size,
}: {
  slug: string;
  kind: GiveKind;
  facts: GiveFacts;
  variant?: "default" | "outline" | "dark";
  size?: "sm";
}) {
  const router = useRouter();
  const [asking, setAsking] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const words = WORDS[kind];

  const go = () => {
    setSaid(null);
    start(async () => {
      try {
        await flushAllSaves();
        const done = await (kind === "classes" ? giveClassesPage(slug) : giveWorkPage(slug));
        if ("error" in done) {
          setAsking(false);
          setSaid(done.error);
          return;
        }
        noteDraftChanged();
        setAsking(false);
        if (done.id) router.push(`/w/${slug}/website/pages/${done.id}`);
        else router.refresh();
      } catch {
        setAsking(false);
        setSaid(NETWORK);
      }
    });
  };

  return (
    <div className="flex flex-col gap-2">
      <div>
        <Button
          type="button"
          variant={variant}
          size={size}
          disabled={pending}
          onClick={() => setAsking(true)}
        >
          {words.button}
        </Button>
      </div>
      {said && (
        <p role="alert" className="text-brick text-meta">
          {said}
        </p>
      )}
      <ConfirmDialog
        open={asking}
        title={words.title}
        body={
          <div className="flex flex-col gap-2">
            <p>This changes:</p>
            <ul className="flex list-disc flex-col gap-1 pl-5">
              {giveChanges(kind, facts).map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
            <p>{UNDO_WORDS}</p>
          </div>
        }
        confirm={pending ? "One moment…" : words.button}
        busy={pending}
        onConfirm={go}
        onCancel={() => setAsking(false)}
      />
    </div>
  );
}

/** The Pages screen's offer: a card for each helper whose page isn't there yet. */
export function GivePageCards({
  slug,
  hasClassesPage,
  hasWorkPage,
  facts,
}: {
  slug: string;
  hasClassesPage: boolean;
  hasWorkPage: boolean;
  facts: Record<GiveKind, GiveFacts>;
}) {
  const kinds = (["classes", "work"] as const).filter((kind) =>
    kind === "classes" ? !hasClassesPage : !hasWorkPage,
  );
  if (kinds.length === 0) return null;
  return (
    <div className="grid gap-3 md:grid-cols-2">
      {kinds.map((kind) => (
        <Card key={kind}>
          <CardHeader>
            <CardTitle as="h2">{WORDS[kind].button}</CardTitle>
            <CardDescription>{WORDS[kind].explain}</CardDescription>
          </CardHeader>
          <CardContent>
            <GivePageButton slug={slug} kind={kind} facts={facts[kind]} />
          </CardContent>
        </Card>
      ))}
    </div>
  );
}
