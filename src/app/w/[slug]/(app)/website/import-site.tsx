"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { FormMessage } from "@/components/ui/form-message";
import {
  buildImportContent,
  type ImportCounts,
  type ImportPlan,
  type Skipped,
} from "@/lib/website/import";
import { ConfirmDialog } from "./confirm-dialog";
import { importSite, readSiteExport } from "./import-actions";
import { uploadSitePhoto } from "./photo-upload";

type Stage =
  | { kind: "idle" }
  | { kind: "reading" }
  | { kind: "confirm"; plan: ImportPlan; counts: ImportCounts }
  | { kind: "copying"; done: number; total: number }
  | { kind: "saving" }
  | { kind: "done"; left: Skipped[] };

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Fetches one photo from the live site through our route, so the browser may read it. */
async function fetchSitePhoto(slug: string, url: string): Promise<Blob | { error: string }> {
  try {
    const res = await fetch(
      `/api/website/import-photo?workspace=${encodeURIComponent(slug)}&url=${encodeURIComponent(url)}`,
      { cache: "no-store" },
    );
    if (!res.ok) {
      const words = (await res.text().catch(() => "")).slice(0, 200);
      return { error: words || "We couldn't fetch it from your site." };
    }
    return await res.blob();
  } catch {
    return { error: "We couldn't fetch it from your site." };
  }
}

/** The file's own name, for telling a person which photo didn’t come across. */
function photoName(url: string): string {
  try {
    const last = new URL(url).pathname.split("/").filter(Boolean).pop();
    return last ? decodeURIComponent(last) : url;
  } catch {
    return url;
  }
}

/**
 * "Import from my site": copies the live site's words and photos into the draft, once. Reads
 * the site's export file, asks first, copies each photo (fetched through our route, made ready
 * and uploaded like any photo), then files everything in one go. A photo that fails is skipped
 * and listed at the end.
 */
export function ImportSite({ slug, siteAddress }: { slug: string; siteAddress?: string | null }) {
  const router = useRouter();
  const [stage, setStage] = useState<Stage>({ kind: "idle" });
  const [error, setError] = useState<string | null>(null);

  async function read() {
    setError(null);
    setStage({ kind: "reading" });
    const result = await readSiteExport(slug);
    if ("error" in result) {
      setError(result.error);
      setStage({ kind: "idle" });
      return;
    }
    setStage({ kind: "confirm", plan: result.plan, counts: result.counts });
  }

  async function run(plan: ImportPlan) {
    setError(null);
    const left: Skipped[] = [...plan.skipped];
    const ids: Record<string, string> = {};
    const total = plan.photoUrls.length;
    for (const [index, url] of plan.photoUrls.entries()) {
      setStage({ kind: "copying", done: index + 1, total });
      const blob = await fetchSitePhoto(slug, url);
      const kept = "error" in blob ? blob : await uploadSitePhoto(slug, blob, { source: "import" });
      if ("error" in kept) left.push({ what: `Photo “${photoName(url)}”`, reason: kept.error });
      else ids[url] = kept.id;
    }
    setStage({ kind: "saving" });
    const saved = await importSite(slug, buildImportContent(plan, ids));
    if ("error" in saved) {
      setError(saved.error);
      setStage({ kind: "idle" });
      return;
    }
    const unmatched = plan.class_extras.length - saved.classExtras;
    if (unmatched > 0) {
      left.push({
        what: plural(unmatched, "class", "classes"),
        reason: "We couldn’t find them in Bookings, so their extras weren’t copied.",
      });
    }
    setStage({ kind: "done", left });
    router.refresh();
  }

  if (stage.kind === "done") {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Your site is in your draft</CardTitle>
          <CardDescription>
            Look it over, change what you like, then press Publish when you’re happy.
          </CardDescription>
        </CardHeader>
        {stage.left.length > 0 && (
          <CardContent className="flex flex-col gap-2">
            <p className="text-body font-semibold">A few things didn’t come across:</p>
            <ul className="text-body text-muted-foreground font-read list-disc space-y-1 pl-5">
              {stage.left.map((item, index) => (
                <li key={index}>
                  {item.what}: {item.reason}
                </li>
              ))}
            </ul>
            <p className="text-meta text-muted-foreground">
              You can add those photos or words here by hand.
            </p>
          </CardContent>
        )}
      </Card>
    );
  }

  const working = stage.kind === "copying" || stage.kind === "saving";
  const confirm = stage.kind === "confirm" ? stage : null;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Bring in what’s on your site now</CardTitle>
        <CardDescription>
          We’ll copy the words and photos from {siteAddress ? siteAddress : "your live site"} into
          your draft, so you start from what’s there. Nothing on your site changes.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col items-start gap-3">
        {working ? (
          <p className="text-body" role="status" aria-live="polite">
            {stage.kind === "copying"
              ? `Copying photo ${stage.done} of ${stage.total}…`
              : "Putting it all in your draft…"}
          </p>
        ) : (
          <Button type="button" onClick={read} disabled={stage.kind === "reading"}>
            {stage.kind === "reading" ? "Looking at your site…" : "Import from my site"}
          </Button>
        )}
        <FormMessage>{error}</FormMessage>
      </CardContent>
      <ConfirmDialog
        open={confirm !== null}
        title="Import from your site?"
        body={
          confirm && (
            <div className="flex flex-col gap-2">
              <p>This copies your site’s words and photos into your draft. It runs once.</p>
              <p>
                We found {plural(confirm.counts.pieces, "piece", "pieces")},{" "}
                {plural(confirm.counts.photos, "photo", "photos")} and{" "}
                {plural(confirm.counts.classExtras, "class with extras", "classes with extras")}.
              </p>
              {confirm.plan.skipped.length > 0 && (
                <p>
                  {plural(confirm.plan.skipped.length, "thing", "things")} in the file can’t be
                  used; we’ll list them at the end.
                </p>
              )}
            </div>
          )
        }
        confirm="Import"
        onConfirm={() => confirm && void run(confirm.plan)}
        // Only a cancel from the question itself goes back; the dialog closing as the import
        // starts must not.
        onCancel={() => setStage((now) => (now.kind === "confirm" ? { kind: "idle" } : now))}
      />
    </Card>
  );
}
