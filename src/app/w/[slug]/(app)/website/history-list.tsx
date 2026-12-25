"use client";

import { useState, useTransition } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableScroll, Td, Th } from "@/components/ui/table";
import { restoreVersion } from "./actions";
import { ConfirmDialog } from "./confirm-dialog";
import { flushAllSaves, noteDraftChanged } from "./use-autosave";

export type VersionRow = {
  version: number;
  /** "10 Jan 2027, 3:02 pm", in the workspace's time. */
  when: string;
  by: string | null;
};

/** Every published version, newest first, each one can be copied back into the draft. */
export function HistoryList({
  slug,
  versions,
  current,
}: {
  slug: string;
  versions: VersionRow[];
  current: number;
}) {
  const [asking, setAsking] = useState<number | null>(null);
  const [said, setSaid] = useState<{ error?: string; message?: string }>({});
  const [pending, start] = useTransition();

  const restore = (version: number) => {
    setSaid({});
    start(async () => {
      try {
        await flushAllSaves();
        const done = await restoreVersion(slug, version);
        if ("error" in done) setSaid({ error: done.error });
        else {
          setSaid({
            message: `Version ${version} is in your draft now. Look it over, then publish when you're ready.`,
          });
          noteDraftChanged();
        }
      } catch {
        setSaid({ error: "We couldn't reach the server. Check your connection, then try again." });
      } finally {
        setAsking(null);
      }
    });
  };

  return (
    <div className="bg-card border-border flex flex-col gap-3 rounded-xl border p-4 sm:p-5">
      {said.error && (
        <p role="alert" className="text-brick text-sm">
          {said.error}
        </p>
      )}
      {said.message && (
        <p role="status" className="text-mint-ink text-sm">
          {said.message}
        </p>
      )}
      <TableScroll>
        <Table>
          <caption className="sr-only">Published versions, newest first</caption>
          <thead>
            <tr>
              <Th>Version</Th>
              <Th>Published</Th>
              <Th>By</Th>
              <Th className="text-right">
                <span className="sr-only">Restore</span>
              </Th>
            </tr>
          </thead>
          <tbody>
            {versions.map((row) => (
              <tr key={row.version}>
                <Td className="font-semibold whitespace-nowrap">
                  <span className="flex flex-wrap items-center gap-2">
                    Version {row.version}
                    {row.version === current && <Badge tone="good">Latest</Badge>}
                  </span>
                </Td>
                <Td className="whitespace-nowrap">{row.when}</Td>
                <Td className="text-muted-foreground max-w-56 truncate">{row.by ?? ""}</Td>
                <Td className="text-right">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={pending}
                    aria-label={`Restore version ${row.version}`}
                    onClick={() => setAsking(row.version)}
                  >
                    Restore
                  </Button>
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      </TableScroll>
      <ConfirmDialog
        open={asking !== null}
        title={`Restore version ${asking ?? ""}?`}
        body={`This copies version ${asking ?? ""} into your draft. Your words are replaced. Pieces, pages and sections that aren't in version ${asking ?? ""} are kept but hidden (pages come off the menu), and nothing is deleted. Your live site doesn't change until you publish.`}
        confirm="Restore it"
        busy={pending}
        onConfirm={() => asking !== null && restore(asking)}
        onCancel={() => setAsking(null)}
      />
    </div>
  );
}
