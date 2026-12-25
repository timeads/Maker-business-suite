"use client";

import { useId, useRef, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { FormMessage } from "@/components/ui/form-message";
import { Input, Label } from "@/components/ui/input";
import { SaveButton } from "@/components/ui/save-button";
import type { HookKind } from "@/lib/website/types";
import { ConfirmDialog } from "../../website/confirm-dialog";
import { makeDraftToken, saveAddresses, saveHook } from "./actions";

type Said = { error?: string; message?: string };
const NETWORK = "We couldn't reach the server. Check your connection, then try again.";

/** The live site's address and the preview's. Blank clears one. */
export function AddressesForm({
  slug,
  live,
  preview,
}: {
  slug: string;
  live: string | null;
  preview: string | null;
}) {
  const id = useId();
  const [said, setSaid] = useState<Said>({});
  const [pending, start] = useTransition();
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        const form = event.currentTarget;
        const data = new FormData(form);
        setSaid({});
        start(async () => {
          try {
            const done = await saveAddresses(
              slug,
              String(data.get("live") ?? ""),
              String(data.get("preview") ?? ""),
            );
            if ("error" in done) setSaid({ error: done.error });
            else {
              setSaid({ message: "Saved." });
              form.dispatchEvent(new Event("reset"));
            }
          } catch {
            setSaid({ error: NETWORK });
          }
        });
      }}
    >
      <div className="grid gap-4 md:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-live`}>Live address</Label>
          <Input
            id={`${id}-live`}
            name="live"
            type="text"
            inputMode="url"
            autoComplete="off"
            placeholder="https://yourname.com"
            defaultValue={live ?? ""}
            aria-describedby={`${id}-live-help ${id}-address-help`}
          />
          <p id={`${id}-live-help`} className="text-muted-foreground text-meta">
            Where people see your site.
          </p>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-preview`}>Preview address</Label>
          <Input
            id={`${id}-preview`}
            name="preview"
            type="text"
            inputMode="url"
            autoComplete="off"
            placeholder="https://preview.yourname.com"
            defaultValue={preview ?? ""}
            aria-describedby={`${id}-preview-help ${id}-address-help`}
          />
          <p id={`${id}-preview-help`} className="text-muted-foreground text-meta">
            Where your host puts the preview of your draft. If your site runs a live preview server,
            put its address here: your site then shows beside the editor and changes as you work.
            Your site has to allow this app to show it (its FRAME_ANCESTORS setting names this
            app&apos;s address).
          </p>
        </div>
      </div>
      <p id={`${id}-address-help`} className="text-muted-foreground text-meta">
        Just the address of the site, like https://yourname.com.
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <SaveButton disabled={pending}>{pending ? "Saving…" : "Save addresses"}</SaveButton>
        <FormMessage>{said.error}</FormMessage>
        <FormMessage kind="success">{said.message}</FormMessage>
      </div>
    </form>
  );
}

const HOOK_WORDS: Record<HookKind, { label: string; help: string; remove: string }> = {
  publish: {
    label: "Publish hook",
    help: "Your host's deploy hook for the live site. We call it when you press Publish.",
    remove:
      "Your site won't rebuild by itself when you publish until you save a hook again. What you've published stays.",
  },
  preview: {
    label: "Preview hook",
    help: "Your host's deploy hook for the preview. We call it when you press Preview.",
    remove: "Preview won't start a build until you save a hook again.",
  },
};

/**
 * A build hook. The box is always empty: a saved hook is never shown back,
 * only that it's saved and when. Saving a new one replaces it.
 */
export function HookForm({
  slug,
  kind,
  savedOn,
  isSet,
}: {
  slug: string;
  kind: HookKind;
  /** "12 Dec 2026", when it was saved; null when not known. */
  savedOn: string | null;
  isSet: boolean;
}) {
  const id = useId();
  const words = HOOK_WORDS[kind];
  const input = useRef<HTMLInputElement>(null);
  const [said, setSaid] = useState<Said>({});
  const [pending, start] = useTransition();
  const [removing, setRemoving] = useState(false);

  const send = (url: string | null, form?: HTMLFormElement) => {
    setSaid({});
    start(async () => {
      try {
        const done = await saveHook(slug, kind, url);
        if ("error" in done) setSaid({ error: done.error });
        else {
          setSaid({ message: url ? "Saved." : "Removed." });
          if (input.current) input.current.value = "";
          form?.dispatchEvent(new Event("reset"));
        }
      } catch {
        setSaid({ error: NETWORK });
      } finally {
        setRemoving(false);
      }
    });
  };

  return (
    <form
      className="flex flex-col gap-1.5"
      onSubmit={(event) => {
        event.preventDefault();
        const url = input.current?.value.trim() ?? "";
        if (!url) {
          setSaid({ error: "Paste the hook address first." });
          return;
        }
        send(url, event.currentTarget);
      }}
    >
      <Label htmlFor={`${id}-hook`}>{words.label}</Label>
      <p className="text-meta">
        {isSet ? (
          <span className="text-mint-ink font-semibold">
            {savedOn ? `Saved on ${savedOn}` : "Saved"}
          </span>
        ) : (
          <span className="text-muted-foreground">Not set</span>
        )}
      </p>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Input
          ref={input}
          id={`${id}-hook`}
          type="password"
          autoComplete="off"
          spellCheck={false}
          placeholder={isSet ? "Paste a new hook to replace it" : "https://…"}
          aria-describedby={`${id}-hook-help`}
          className="sm:flex-1"
        />
        <div className="flex gap-2">
          <SaveButton disabled={pending}>{pending ? "Saving…" : "Save"}</SaveButton>
          {isSet && (
            <Button
              type="button"
              variant="danger"
              disabled={pending}
              onClick={() => setRemoving(true)}
            >
              Remove
            </Button>
          )}
        </div>
      </div>
      <p id={`${id}-hook-help`} className="text-muted-foreground text-meta">
        {words.help}
      </p>
      <FormMessage>{said.error}</FormMessage>
      <FormMessage kind="success">{said.message}</FormMessage>
      <ConfirmDialog
        open={removing}
        title={`Remove the ${words.label.toLowerCase()}?`}
        body={words.remove}
        confirm="Remove it"
        danger
        busy={pending}
        onConfirm={() => send(null)}
        onCancel={() => setRemoving(false)}
      />
    </form>
  );
}

/**
 * The token preview builds read the draft with. Made here and shown once:
 * we keep only a fingerprint of it, so it can't be shown again.
 */
export function DraftTokenForm({
  slug,
  hasToken,
  madeOn,
}: {
  slug: string;
  hasToken: boolean;
  madeOn: string | null;
}) {
  const [token, setToken] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [pending, start] = useTransition();
  const id = useId();

  const make = () => {
    setError(null);
    setCopied(false);
    start(async () => {
      try {
        const done = await makeDraftToken(slug);
        if ("error" in done) setError(done.error);
        else setToken(done.token);
      } catch {
        setError(NETWORK);
      } finally {
        setAsking(false);
      }
    });
  };

  return (
    <div className="flex flex-col gap-3">
      <p className="text-meta">
        {hasToken || token ? (
          <span className="text-mint-ink font-semibold">
            {token ? "Made just now" : madeOn ? `Made on ${madeOn}` : "Made"}
          </span>
        ) : (
          <span className="text-muted-foreground">Not made yet</span>
        )}
      </p>

      {token && (
        <div className="border-border bg-sunken flex flex-col gap-2 rounded-lg border p-3">
          <Label htmlFor={`${id}-token`}>Your draft token</Label>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Input
              id={`${id}-token`}
              readOnly
              value={token}
              spellCheck={false}
              className="font-mono sm:flex-1"
              onFocus={(event) => event.currentTarget.select()}
              aria-describedby={`${id}-token-help`}
            />
            <Button
              type="button"
              variant="outline"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(token);
                  setCopied(true);
                } catch {
                  setCopied(false);
                }
              }}
            >
              {copied ? "Copied" : "Copy"}
            </Button>
          </div>
          <p id={`${id}-token-help`} className="text-ochre-text text-meta font-semibold">
            Copy it now: we won&apos;t show it again. Put it in your site host&apos;s preview
            settings as SITE_PREVIEW_TOKEN.
          </p>
        </div>
      )}

      <div className="flex flex-col gap-1.5">
        <Button
          type="button"
          variant="outline"
          className="w-fit"
          disabled={pending}
          onClick={() => (hasToken || token ? setAsking(true) : make())}
        >
          {pending ? "Making it…" : hasToken || token ? "Make a new token" : "Make a token"}
        </Button>
        {(hasToken || token) && (
          <p className="text-muted-foreground text-meta">
            Making a new one stops the old one at once, so previews fail until the new one is in
            your host&apos;s settings.
          </p>
        )}
      </div>
      <FormMessage>{error}</FormMessage>
      <ConfirmDialog
        open={asking}
        title="Make a new token?"
        body="The token your preview uses now stops working straight away. Previews won't show your draft until you put the new one in your host's settings."
        confirm="Make a new token"
        busy={pending}
        onConfirm={make}
        onCancel={() => setAsking(false)}
      />
    </div>
  );
}
