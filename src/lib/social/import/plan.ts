import type { ManifestFile, ManifestProject, ProjectRole } from "./manifest";

/**
 * What a library import would do, worked out from the list the person picked
 * and what the workspace already has. Pure: the preview shows it, and the
 * run takes its `upload` and `toFile` lists. Matching is by the old app's id
 * (kept on each file brought across), so a second run skips what came in the
 * first; a file that arrived but wasn't filed yet (the run stopped between
 * the two steps) is filed without being uploaded again.
 */

export type HereRow = { sourceId: string; pending: boolean };

export type Existing = {
  /** The workspace's folder names. */
  folders: string[];
  /** The workspace's projects: their names, and the old id of any brought across before. */
  projects: { name: string; sourceId: string | null }[];
  /** How many files the library holds now. */
  libraryFiles: number;
};

export type Choice = {
  /** Files carrying any of these tags are left out. */
  skipTags: string[];
  /** Files in any of these folders are left out; "" means files in no folder. */
  skipFolders: string[];
};

export type Tally = { name: string; files: number; skipped: boolean };

export type LibraryPlan = {
  /** To fetch and upload, in the order they should arrive. */
  upload: ManifestFile[];
  /** Already arrived on an earlier run, still to be filed. */
  toFile: ManifestFile[];
  alreadyHere: number;
  leftOutByChoice: number;
  photos: number;
  videos: number;
  /** Bytes the list gives for what is to upload. */
  bytes: number;
  /** Files to upload whose size the list doesn't say. */
  unknownSizes: number;
  foldersToMake: string[];
  projectsToMake: string[];
  tags: Tally[];
  folders: Tally[];
};

export type LibraryFiling = {
  tags: string[];
  folder: string | null;
  role: ProjectRole | null;
  /** When it was taken, as the list says: used only where the photo itself doesn't say. */
  takenAt: string | null;
  /** Which of the list's times `takenAt` is. */
  takenFrom: "taken" | "added" | null;
  project: {
    sourceId: string | null;
    name: string;
    note: string;
    topic: string;
    archived: boolean;
  } | null;
};

const fold = (name: string) => name.trim().replace(/\s+/g, " ").toLowerCase();

export function planLibraryImport(
  files: ManifestFile[],
  projects: ManifestProject[],
  here: HereRow[],
  existing: Existing,
  choice: Choice,
): LibraryPlan {
  const hereBy = new Map(here.map((row) => [row.sourceId, row.pending]));
  const skipTags = new Set(choice.skipTags);
  const skipFolders = new Set(choice.skipFolders.map((name) => (name === "" ? "" : fold(name))));
  const projectBy = new Map(projects.map((p) => [p.key, p]));

  const tagCount = new Map<string, number>();
  const folderCount = new Map<string, { name: string; files: number }>();
  for (const file of files) {
    for (const tag of file.tags) tagCount.set(tag, (tagCount.get(tag) ?? 0) + 1);
    const key = file.folder ? fold(file.folder) : "";
    const entry = folderCount.get(key) ?? { name: file.folder ?? "", files: 0 };
    entry.files += 1;
    folderCount.set(key, entry);
  }

  const chosen = (file: ManifestFile) =>
    !file.tags.some((tag) => skipTags.has(tag)) &&
    !skipFolders.has(file.folder ? fold(file.folder) : "");

  let alreadyHere = 0;
  let leftOutByChoice = 0;
  const upload: ManifestFile[] = [];
  const toFile: ManifestFile[] = [];
  for (const file of files) {
    const pending = hereBy.get(file.sourceId);
    if (pending === false) {
      alreadyHere += 1;
      continue;
    }
    if (!chosen(file)) {
      leftOutByChoice += 1;
      continue;
    }
    (pending === true ? toFile : upload).push(file);
  }

  // A project's files arrive together, in the list's order for them, so
  // those with no time of their own keep that order by when they were added.
  const firstLine = new Map<string, number>();
  for (const file of upload) {
    if (file.project && !firstLine.has(file.project.key))
      firstLine.set(file.project.key, file.line);
  }
  const anchor = (file: ManifestFile) =>
    file.project ? (firstLine.get(file.project.key) ?? file.line) : file.line;
  upload.sort(
    (a, b) =>
      anchor(a) - anchor(b) ||
      (a.project?.position ?? Number.MAX_SAFE_INTEGER) -
        (b.project?.position ?? Number.MAX_SAFE_INTEGER) ||
      a.line - b.line,
  );

  const going = [...upload, ...toFile];
  const haveFolders = new Set(existing.folders.map(fold));
  const foldersToMake: string[] = [];
  for (const file of going) {
    if (file.folder && !haveFolders.has(fold(file.folder))) {
      haveFolders.add(fold(file.folder));
      foldersToMake.push(file.folder);
    }
  }
  const haveIds = new Set(existing.projects.map((p) => p.sourceId).filter(Boolean));
  const haveNames = new Set(existing.projects.map((p) => fold(p.name)));
  const projectsToMake: string[] = [];
  const counted = new Set<string>();
  for (const file of going) {
    const project = file.project ? projectBy.get(file.project.key) : undefined;
    if (!project || counted.has(project.key)) continue;
    counted.add(project.key);
    const found =
      (project.sourceId && haveIds.has(project.sourceId)) || haveNames.has(fold(project.name));
    if (!found) projectsToMake.push(project.name);
  }

  return {
    upload,
    toFile,
    alreadyHere,
    leftOutByChoice,
    photos: going.filter((f) => f.kind === "image").length,
    videos: going.filter((f) => f.kind === "video").length,
    bytes: upload.reduce((sum, f) => sum + (f.bytes ?? 0), 0),
    unknownSizes: upload.filter((f) => f.bytes === null).length,
    foldersToMake,
    projectsToMake,
    tags: [...tagCount]
      .map(([name, count]) => ({ name, files: count, skipped: skipTags.has(name) }))
      .sort((a, b) => b.files - a.files || a.name.localeCompare(b.name)),
    folders: [...folderCount]
      .map(([key, entry]) => ({
        name: entry.name,
        files: entry.files,
        skipped: skipFolders.has(key),
      }))
      .sort((a, b) => b.files - a.files || a.name.localeCompare(b.name)),
  };
}

/** What the database files a file under once it has arrived. */
export function filingFor(file: ManifestFile, projects: ManifestProject[]): LibraryFiling {
  const project = file.project ? projects.find((p) => p.key === file.project!.key) : undefined;
  return {
    tags: file.tags,
    folder: file.folder,
    role: file.project?.role ?? null,
    takenAt: file.takenAt ?? file.createdAt,
    takenFrom: file.takenAt ? "taken" : file.createdAt ? "added" : null,
    project: project
      ? {
          sourceId: project.sourceId,
          name: project.name,
          note: project.note,
          topic: project.topic,
          archived: project.archived,
        }
      : null,
  };
}

/** The library counts as nearly empty below this many files (Social's setup offers the import). */
export const NEARLY_EMPTY_LIBRARY = 20;
