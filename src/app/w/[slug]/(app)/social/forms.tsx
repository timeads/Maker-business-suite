"use client";

import { useActionState } from "react";
import { FormMessage } from "@/components/ui/form-message";
import { Input, Label, Select } from "@/components/ui/input";
import { SubmitButton } from "@/components/ui/submit-button";
import { saveProject, updatePhoto, uploadPhotos, type SocialState } from "./actions";

const textarea =
  "border-input bg-card placeholder:text-muted-foreground focus-visible:border-foreground focus-visible:ring-foreground/15 font-read w-full rounded-sm border px-[11px] py-2 text-sm outline-none focus-visible:ring-2";
const file =
  "file:border-input text-sm file:mr-3 file:rounded-sm file:border file:bg-transparent file:px-3 file:py-1.5 file:text-sm file:font-semibold";

function Result({ state }: { state: SocialState }) {
  return (
    <>
      <FormMessage>{state.error}</FormMessage>
      <FormMessage kind="success">{state.message}</FormMessage>
    </>
  );
}

type Option = { id: string; name: string };

export function UploadForm({
  slug,
  projects,
  projectId,
}: {
  slug: string;
  projects: Option[];
  /** When set, photos go straight into this project. */
  projectId?: string;
}) {
  const [state, action] = useActionState(uploadPhotos.bind(null, slug), {});
  return (
    <form action={action} className="flex flex-col gap-3">
      <input
        name="photos"
        type="file"
        multiple
        required
        accept="image/jpeg,image/png"
        aria-label="Photos to add"
        className={file}
      />
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="upload-tags">Tags for these</Label>
          <Input id="upload-tags" name="tags" placeholder="process, blue rug" />
        </div>
        {projectId ? (
          <input type="hidden" name="project" value={projectId} />
        ) : (
          projects.length > 0 && (
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="upload-project">Project</Label>
              <Select id="upload-project" name="project" defaultValue="">
                <option value="">No project</option>
                {projects.map((project) => (
                  <option key={project.id} value={project.id}>
                    {project.name}
                  </option>
                ))}
              </Select>
            </div>
          )
        )}
      </div>
      <p className="text-muted-foreground text-xs">
        JPEG or PNG, up to 5 MB each, 20 at a time. Separate tags with commas.
      </p>
      <Result state={state} />
      <SubmitButton variant="outline" pendingText="Adding…" className="sm:w-fit">
        Add photos
      </SubmitButton>
    </form>
  );
}

export function PhotoForm({
  slug,
  photo,
  projects,
}: {
  slug: string;
  photo: { id: string; title: string; tags: string[]; projectId: string | null; hidden: boolean };
  projects: Option[];
}) {
  const [state, action] = useActionState(updatePhoto.bind(null, slug, photo.id), {});
  const id = `ph-${photo.id}`;
  return (
    <form action={action} className="flex flex-col gap-2">
      <Label htmlFor={`${id}-title`}>What it shows</Label>
      <Input id={`${id}-title`} name="title" maxLength={120} defaultValue={photo.title} />
      <Label htmlFor={`${id}-tags`}>Tags</Label>
      <Input id={`${id}-tags`} name="tags" defaultValue={photo.tags.join(", ")} />
      {projects.length > 0 && (
        <>
          <Label htmlFor={`${id}-project`}>Project</Label>
          <Select id={`${id}-project`} name="project" defaultValue={photo.projectId ?? ""}>
            <option value="">No project</option>
            {projects.map((project) => (
              <option key={project.id} value={project.id}>
                {project.name}
              </option>
            ))}
          </Select>
        </>
      )}
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" name="hidden" defaultChecked={photo.hidden} />
        Put away (keeps it on posts that used it)
      </label>
      <Result state={state} />
      <SubmitButton variant="outline" size="sm" pendingText="Saving…" className="w-fit">
        Save
      </SubmitButton>
    </form>
  );
}

export function ProjectForm({
  slug,
  project,
  topics,
}: {
  slug: string;
  project?: { id: string; name: string; note: string; topic: string | null; archived: boolean };
  topics: Option[];
}) {
  const [state, action] = useActionState(saveProject.bind(null, slug, project?.id ?? null), {});
  return (
    <form action={action} className="flex flex-col gap-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="project-name">Name</Label>
          <Input
            id="project-name"
            name="name"
            maxLength={80}
            defaultValue={project?.name}
            placeholder="Blue hallway runner"
            required
          />
        </div>
        {topics.length > 0 && (
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="project-topic">Usual topic</Label>
            <Select id="project-topic" name="topic" defaultValue={project?.topic ?? ""}>
              <option value="">None</option>
              {topics.map((topic) => (
                <option key={topic.id} value={topic.id}>
                  {topic.name}
                </option>
              ))}
            </Select>
          </div>
        )}
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="project-note">About it</Label>
        <textarea
          id="project-note"
          name="note"
          rows={3}
          maxLength={2000}
          defaultValue={project?.note}
          placeholder="A commission for a narrow hallway. Hand-dyed wool, three weeks on the frame."
          className={textarea}
        />
      </div>
      {project && (
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="archived" defaultChecked={project.archived} />
          This one is finished: put it away
        </label>
      )}
      <Result state={state} />
      <SubmitButton variant="outline" pendingText="Saving…" className="sm:w-fit">
        {project ? "Save" : "Start project"}
      </SubmitButton>
    </form>
  );
}
