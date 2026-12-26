import Link from "next/link";
import { Check, Circle } from "lucide-react";
import { cn } from "@/lib/utils";

/** What's done of the three things sending to your list needs. */
export type SetupSteps = { sender: boolean; domain: boolean; address: boolean };

const STEPS: { key: keyof SetupSteps; words: string; why: string }[] = [
  {
    key: "sender",
    words: "Add the address your emails come from",
    why: "An address at your own website's domain, like hello@yourshop.com.",
  },
  {
    key: "domain",
    words: "Verify your sending domain",
    why: "Add two DNS records so inboxes know the emails really are from you.",
  },
  {
    key: "address",
    words: "Add your postal mailing address",
    why: "The law asks for one at the foot of every marketing email.",
  },
];

/**
 * The setup checklist shown on Campaigns and in the Send dialog until
 * sending is ready. Plain markup, no state: works on a server page and
 * inside a client dialog alike.
 */
export function SetupChecklist({
  slug,
  steps,
  canManage,
  className,
}: {
  slug: string;
  steps: SetupSteps;
  canManage: boolean;
  className?: string;
}) {
  const href = `/w/${slug}/settings/social/sending`;
  return (
    <section
      aria-labelledby="list-setup-title"
      className={cn("border-border bg-card flex flex-col gap-3 rounded-lg border p-4", className)}
      data-testid="sending-checklist"
    >
      <div>
        <h2 id="list-setup-title" className="text-title-sm">
          A few things before you can send
        </h2>
        <p className="text-muted-foreground text-sm">
          {canManage
            ? "Once these are done, Send now and Schedule switch on. Sending yourself a test works already."
            : "An owner or admin can finish these in Settings."}
        </p>
      </div>
      <ol className="flex flex-col gap-2">
        {STEPS.map((step) => {
          const done = steps[step.key];
          return (
            <li key={step.key} className="flex items-start gap-2 text-sm">
              {done ? (
                <Check className="text-mint-ink mt-0.5 size-4 shrink-0" aria-hidden />
              ) : (
                <Circle className="text-muted-foreground mt-0.5 size-4 shrink-0" aria-hidden />
              )}
              <span className="min-w-0">
                <span className={cn("font-semibold", done && "text-muted-foreground line-through")}>
                  {step.words}
                </span>
                <span className="sr-only">{done ? " (done)" : " (still to do)"}</span>
                {!done && <span className="text-muted-foreground block">{step.why}</span>}
              </span>
            </li>
          );
        })}
      </ol>
      {canManage && (
        <Link href={href} className="text-link w-fit text-sm font-semibold hover:underline">
          Go to Settings → Sending email
        </Link>
      )}
    </section>
  );
}
