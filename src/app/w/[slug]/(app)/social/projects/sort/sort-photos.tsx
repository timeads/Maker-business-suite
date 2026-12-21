"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { FormMessage } from "@/components/ui/form-message";
import { Input, Label, Select, Textarea } from "@/components/ui/input";
import { MAX_GROUPS, PER_GROUP, spreadPick } from "@/lib/social/photo-groups";
import { fileGroup, nameGroupsWithClaude } from "../../sort-actions";

export type SortGroup = {
  key: string;
  when: string;
  near: { id: string; name: string } | null;
  photos: { id: string; url: string; video: boolean }[];
};

type Draft = { name: string; note: string; target: string; left: string[] };

const NEW = "new";
const COPY_SIZE = 1024;

/** A small JPEG copy of a photo for Claude to look at, made in this browser. */
function smallCopy(url: string): Promise<string | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      try {
        const scale = Math.min(1, COPY_SIZE / Math.max(img.naturalWidth, img.naturalHeight));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
        const draw = canvas.getContext("2d");
        if (!draw) return resolve(null);
        draw.fillStyle = "#fff";
        draw.fillRect(0, 0, canvas.width, canvas.height);
        draw.drawImage(img, 0, 0, canvas.width, canvas.height);
        const data = canvas.toDataURL("image/jpeg", 0.8);
        resolve(data.startsWith("data:image/jpeg;base64,") ? data.slice(23) : null);
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

export function SortPhotos({
  slug,
  groups,
  looseCount,
  groupCount,
  gap,
  gaps,
  projects,
  canWrite,
}: {
  slug: string;
  groups: SortGroup[];
  looseCount: number;
  groupCount: number;
  gap: string;
  gaps: { key: string; words: string }[];
  projects: { id: string; name: string }[];
  canWrite: boolean;
}) {
  const router = useRouter();
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [gone, setGone] = useState<string[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [naming, setNaming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filed, setFiled] = useState<{ name: string; href: string; count: number } | null>(null);

  const shown = groups.filter((group) => !gone.includes(group.key));
  const draftOf = (group: SortGroup): Draft =>
    drafts[group.key] ?? { name: "", note: "", target: group.near?.id ?? NEW, left: [] };
  const change = (group: SortGroup, patch: Partial<Draft>) =>
    setDrafts((all) => ({ ...all, [group.key]: { ...draftOf(group), ...patch } }));

  const unnamed = shown.filter((group) => {
    const draft = draftOf(group);
    return draft.target === NEW && !draft.name.trim() && group.photos.some((p) => !p.video);
  });

  async function nameWithClaude() {
    setError(null);
    setFiled(null);
    setNaming(true);
    try {
      const batch = unnamed.slice(0, MAX_GROUPS);
      const prepared = await Promise.all(
        batch.map(async (group, index) => {
          const draft = draftOf(group);
          const stills = group.photos.filter((p) => !p.video && !draft.left.includes(p.id));
          const copies = await Promise.all(
            spreadPick(stills, PER_GROUP).map((photo) => smallCopy(photo.url)),
          );
          return {
            group,
            ask: {
              ref: `G${index + 1}`,
              when: group.when,
              count: group.photos.length - draft.left.length,
              copies: copies.filter((copy): copy is string => copy !== null),
            },
          };
        }),
      );
      const result = await nameGroupsWithClaude(
        slug,
        prepared.map((item) => item.ask),
      );
      if ("error" in result) {
        setError(result.error);
        return;
      }
      setDrafts((all) => {
        const next = { ...all };
        for (const { group, ask } of prepared) {
          const named = result.names[ask.ref];
          if (!named) continue;
          const draft = next[group.key] ?? draftOf(group);
          if (draft.name.trim()) continue;
          next[group.key] = { ...draft, name: named.name, note: draft.note || named.note };
        }
        return next;
      });
    } finally {
      setNaming(false);
    }
  }

  async function file(group: SortGroup) {
    const draft = draftOf(group);
    const ids = group.photos.map((p) => p.id).filter((id) => !draft.left.includes(id));
    setError(null);
    setFiled(null);
    setBusy(group.key);
    try {
      const result = await fileGroup(
        slug,
        ids,
        draft.target === NEW
          ? { kind: "new", name: draft.name, note: draft.note }
          : { kind: "project", id: draft.target },
      );
      if ("error" in result) {
        setError(result.error);
        return;
      }
      const name =
        draft.target === NEW
          ? draft.name.trim()
          : (projects.find((p) => p.id === draft.target)?.name ?? "the project");
      setFiled({
        name,
        href: `/w/${slug}/social/projects/${result.projectId}`,
        count: result.filed,
      });
      setGone((all) => [...all, group.key]);
      router.refresh();
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <p className="text-body">
          {looseCount === 0
            ? "Every photo is in a project. Nice work."
            : `${looseCount} photo${looseCount === 1 ? "" : "s"} not in a project yet, in ${groupCount} group${groupCount === 1 ? "" : "s"}.`}
        </p>
        <span className="text-meta text-muted-foreground">Start a new group after:</span>
        <div className="flex gap-1">
          {gaps.map((option) => (
            <Button
              key={option.key}
              asChild
              size="sm"
              variant={option.key === gap ? "dark" : "ghost"}
            >
              <Link href={`/w/${slug}/social/projects/sort?gap=${option.key}`} scroll={false}>
                {option.words}
              </Link>
            </Button>
          ))}
        </div>
        {canWrite && unnamed.length > 0 && (
          <Button className="ml-auto" disabled={naming} onClick={nameWithClaude}>
            {naming
              ? "Claude is looking…"
              : `Name ${Math.min(unnamed.length, MAX_GROUPS)} group${Math.min(unnamed.length, MAX_GROUPS) === 1 ? "" : "s"} with Claude`}
          </Button>
        )}
      </div>

      <FormMessage>{error}</FormMessage>
      {filed && (
        <FormMessage kind="success">
          Filed {filed.count} photo{filed.count === 1 ? "" : "s"} in{" "}
          <Link href={filed.href} className="underline">
            {filed.name}
          </Link>
          .
        </FormMessage>
      )}

      {shown.length === 0 && looseCount > 0 && (
        <p className="text-meta text-muted-foreground">
          That&apos;s all the groups on this page. Reload to see the next ones.
        </p>
      )}

      {shown.map((group) => {
        const draft = draftOf(group);
        const kept = group.photos.length - draft.left.length;
        const toNew = draft.target === NEW;
        const targetName = projects.find((p) => p.id === draft.target)?.name;
        const ready = kept > 0 && (!toNew || draft.name.trim().length > 0);
        const id = (part: string) => `${group.key}-${part}`;
        return (
          <Card key={group.key}>
            <CardContent className="space-y-3 pt-5">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h3 className="text-title-sm">{group.when}</h3>
                <span className="text-meta text-muted-foreground">
                  {kept} of {group.photos.length} photo{group.photos.length === 1 ? "" : "s"}
                  {draft.left.length > 0
                    ? " (tap a photo to put it back)"
                    : " (tap one to leave it out)"}
                </span>
              </div>
              <ul className="grid grid-cols-4 gap-2 sm:grid-cols-6 lg:grid-cols-10">
                {group.photos.map((photo) => {
                  const out = draft.left.includes(photo.id);
                  return (
                    <li key={photo.id}>
                      <button
                        type="button"
                        aria-pressed={!out}
                        aria-label={out ? "Left out. Put it back" : "Leave this one out"}
                        onClick={() =>
                          change(group, {
                            left: out
                              ? draft.left.filter((x) => x !== photo.id)
                              : [...draft.left, photo.id],
                          })
                        }
                        className={`relative block aspect-square w-full overflow-hidden rounded-md border transition-opacity ${out ? "border-dashed opacity-30" : "border-border"}`}
                      >
                        {photo.video ? (
                          <video
                            src={photo.url}
                            preload="metadata"
                            muted
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          // eslint-disable-next-line @next/next/no-img-element -- a user upload on another host
                          <img
                            src={photo.url}
                            alt=""
                            loading="lazy"
                            className="h-full w-full object-cover"
                          />
                        )}
                        {photo.video && (
                          <span className="text-tiny bg-teal text-on-teal absolute bottom-1 left-1 rounded px-1">
                            Video
                          </span>
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
              {canWrite && (
                <div className="grid gap-3 md:grid-cols-[1fr_1fr_auto] md:items-end">
                  <div className="space-y-1">
                    <Label htmlFor={id("target")}>Where they go</Label>
                    <Select
                      id={id("target")}
                      value={draft.target}
                      onChange={(e) => change(group, { target: e.target.value })}
                    >
                      <option value={NEW}>A new project</option>
                      {projects.map((project) => (
                        <option key={project.id} value={project.id}>
                          {project.name}
                          {group.near?.id === project.id ? " (taken around the same time)" : ""}
                        </option>
                      ))}
                    </Select>
                  </div>
                  {toNew ? (
                    <div className="space-y-1">
                      <Label htmlFor={id("name")}>Project name</Label>
                      <Input
                        id={id("name")}
                        value={draft.name}
                        maxLength={80}
                        placeholder="e.g. Blue wave rug"
                        onChange={(e) => change(group, { name: e.target.value })}
                      />
                    </div>
                  ) : (
                    <div />
                  )}
                  <Button
                    variant="outline"
                    disabled={!ready || busy !== null}
                    onClick={() => file(group)}
                  >
                    {busy === group.key
                      ? "Filing…"
                      : toNew
                        ? "Make this project"
                        : `Add to ${targetName ?? "project"}`}
                  </Button>
                  {toNew && (
                    <div className="space-y-1 md:col-span-3">
                      <Label htmlFor={id("note")}>Note (optional)</Label>
                      <Textarea
                        id={id("note")}
                        rows={2}
                        value={draft.note}
                        maxLength={2000}
                        placeholder="What it is, who it was for, anything Claude should know when writing about it."
                        onChange={(e) => change(group, { note: e.target.value })}
                      />
                    </div>
                  )}
                </div>
              )}
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}
