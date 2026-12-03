import Link from "next/link";
import { Card, CardContent } from "@/components/ui/card";
import { cardTitle, requiredItems, type SetupItem } from "@/lib/setup/items";
import { SetupList } from "./setup-list";

/**
 * The quiet card at the top of a tool's page: "3 things would make these
 * figures truer", folded until opened, and gone when nothing is left.
 * Optional items never show here: they wait on the guided page.
 */
export function SetupCard({
  slug,
  tool,
  items,
  canSnooze,
  setupHref,
  ending,
  canAct = true,
}: {
  slug: string;
  tool: string;
  items: readonly SetupItem[];
  canSnooze: boolean;
  /** The tool's guided setup, inside the workspace. */
  setupHref: string;
  ending?: string;
  /** The person is an owner or admin who can change things. */
  canAct?: boolean;
}) {
  const shown = requiredItems(items);
  if (shown.length === 0) return null;
  return (
    <Card className="py-0">
      <details className="group">
        <summary className="flex cursor-pointer flex-wrap items-center justify-between gap-2 px-5 py-4">
          <span className="text-sm font-semibold">{cardTitle(shown.length, ending)}</span>
          <span className="text-ochre-text text-xs font-semibold underline-offset-2 hover:underline">
            <span className="group-open:hidden">Show me how</span>
            <span className="hidden group-open:inline">Hide these</span>
          </span>
        </summary>
        <CardContent className="flex flex-col gap-3 px-5 pt-0 pb-5 sm:px-5 sm:pt-0">
          <SetupList slug={slug} tool={tool} items={shown} canSnooze={canSnooze} canAct={canAct} />
          <Link
            href={`/w/${slug}/${setupHref}`}
            className="text-muted-foreground w-fit text-sm hover:underline"
          >
            Or go through it step by step →
          </Link>
        </CardContent>
      </details>
    </Card>
  );
}
