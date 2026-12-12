"use client";

import { useActionState, useState } from "react";
import { FormMessage } from "@/components/ui/form-message";
import { Input, Label, Select } from "@/components/ui/input";
import { SubmitButton } from "@/components/ui/submit-button";
import { fileSharedFiles } from "../actions";

type Where = "assets" | "project" | "new";

/** Keep what was shared in Assets, or put it under a project, old or new. */
export function SharedFilingForm({
  slug,
  ids,
  projects,
}: {
  slug: string;
  ids: string[];
  projects: { id: string; name: string }[];
}) {
  const [state, action] = useActionState(fileSharedFiles.bind(null, slug, ids), {});
  const [where, setWhere] = useState<Where>(projects.length > 0 ? "project" : "assets");
  const choice = (value: Where, label: string) => (
    <label className="flex items-center gap-2 text-sm">
      <input
        type="radio"
        name="where"
        value={value}
        checked={where === value}
        onChange={() => setWhere(value)}
      />
      {label}
    </label>
  );

  return (
    <form action={action} className="flex flex-col gap-3">
      <fieldset className="flex flex-col gap-2">
        <legend className="sr-only">Where these go</legend>
        {projects.length > 0 && (
          <div className="flex flex-col gap-1.5">
            {choice("project", "Add to a project")}
            {where === "project" && (
              <Select name="project" aria-label="Project" className="ml-6 max-w-sm">
                {projects.map((project) => (
                  <option key={project.id} value={project.id}>
                    {project.name}
                  </option>
                ))}
              </Select>
            )}
          </div>
        )}
        <div className="flex flex-col gap-1.5">
          {choice("new", "Start a new project with these")}
          {where === "new" && (
            <div className="ml-6 flex max-w-sm flex-col gap-1">
              <Label htmlFor="shared-project-name">Project name</Label>
              <Input id="shared-project-name" name="name" maxLength={80} required />
            </div>
          )}
        </div>
        {choice("assets", "Just keep them in Assets")}
      </fieldset>
      <FormMessage>{state.error}</FormMessage>
      <div>
        <SubmitButton pendingText="Saving…">
          {where === "assets" ? "Go to Assets" : "Add to the project"}
        </SubmitButton>
      </div>
    </form>
  );
}
