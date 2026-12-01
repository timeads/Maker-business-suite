import { parseCsv } from "../../stock/import/csv";
import { readMoment } from "../../bookings/import/files";
import { ASSET_TYPES, maxBytesFor } from "../asset-limits";

/**
 * The list of files a photo and video library is brought across from
 * (Settings → Social & emails → Bring your library across;
 * docs/social-import.md). One row per file; a file in several projects may
 * be on several rows. Pure: it takes the file's text and the workspace's
 * timezone and gives back the files, the projects they name, and every row
 * left out, by line and in plain words. The file is read in the person's
 * browser and never sent anywhere; nothing here fetches anything.
 *
 * Nothing is decided by what a tag or folder says: a person leaves out the
 * old app's working copies by ticking in the preview, or in their query.
 */

export const MAX_MANIFEST_BYTES = 8_000_000;
export const MAX_MANIFEST_ROWS = 20_000;

export type Problem = { line: number; reason: string };
export type FileKind = "image" | "video";
export type ProjectRole = "process" | "finished" | "artwork";

export type ManifestProject = {
  /** How rows find it: `id:<old id>`, else `name:<name in lower case>`. */
  key: string;
  sourceId: string | null;
  name: string;
  kind: string;
  status: string;
  note: string;
  topic: string;
  /** The old app had put it away. */
  archived: boolean;
  /** The first line that named it. */
  line: number;
};

export type ManifestFile = {
  line: number;
  sourceId: string;
  fileName: string;
  url: string;
  kind: FileKind;
  /** What the list says the file is, when it says; the browser and server check the bytes. */
  mimeType: string | null;
  /** Null when the list doesn't say (or says 0). */
  bytes: number | null;
  tags: string[];
  folder: string | null;
  createdAt: string | null;
  takenAt: string | null;
  /** The project it goes in, by `ManifestProject.key`; the suite keeps a file in one project. */
  project: { key: string; role: ProjectRole | null; position: number | null } | null;
};

export type ManifestRead =
  | {
      ok: true;
      files: ManifestFile[];
      projects: ManifestProject[];
      /** Rows of the file. */
      read: number;
      problems: Problem[];
      notes: string[];
    }
  | { ok: false; error: string };

/** Other names a column may go by: the Content Hub's own, and plainer ones. */
export const MANIFEST_ALIASES: Record<string, string[]> = {
  source_id: ["id", "asset_id", "old_id", "file_id"],
  file_name: ["name", "filename", "title"],
  url: ["public_url", "address", "link", "file_url", "download_url"],
  kind: ["category", "media_type", "type"],
  mime_type: ["file_type", "content_type", "mime"],
  size_bytes: ["file_size", "size", "bytes"],
  tags: ["labels", "keywords"],
  folder: ["folder_name"],
  created_at: ["added_at", "uploaded_at", "created"],
  taken_at: ["captured_at", "shot_at", "taken"],
  project: ["project_name"],
  project_source_id: ["project_id"],
  project_kind: ["project_type"],
  project_status: [],
  project_note: ["project_notes", "project_description"],
  project_topic: [],
  project_role: ["role"],
  project_position: ["position", "order", "project_order"],
};

/** The columns described in docs/social-import.md, in the order the doc lists them. */
export const MANIFEST_COLUMNS = Object.keys(MANIFEST_ALIASES);

const ROLE_WORDS: Record<string, ProjectRole> = {
  process: "process",
  progress: "process",
  wip: "process",
  finished: "finished",
  final: "finished",
  done: "finished",
  artwork: "artwork",
  design: "artwork",
  sketch: "artwork",
  mockup: "artwork",
};

const EXTENSION_TYPES: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  mp4: "video/mp4",
  m4v: "video/mp4",
  mov: "video/quicktime",
  webp: "image/webp",
  gif: "image/gif",
  heic: "image/heic",
  heif: "image/heif",
  avif: "image/avif",
  webm: "video/webm",
};

/** What a file name's ending says it is, if it says. */
export function typeFromName(name: string): string | null {
  const match = /\.([a-z0-9]{2,5})$/i.exec(name.trim());
  return match ? (EXTENSION_TYPES[match[1].toLowerCase()] ?? null) : null;
}

/** A tag as the library keeps it (the database's `private.tidy_tags` rule), or null. */
export function tidyTag(typed: string): string | null {
  const tag = typed.trim().replace(/^"|"$/g, "").trim().toLowerCase();
  return /^[a-z0-9][a-z0-9 _-]{0,29}$/.test(tag) ? tag : null;
}

/** "a|b", "a, b" or "{a,b}" (as a database writes a list). Unusable tags come back apart. */
export function readTagList(typed: string): { tags: string[]; dropped: string[] } {
  const inner = typed.trim().replace(/^\{|\}$/g, "");
  const tags: string[] = [];
  const dropped: string[] = [];
  for (const part of inner.split(/[|,;]/)) {
    if (part.trim() === "") continue;
    const tag = tidyTag(part);
    if (tag) {
      if (!tags.includes(tag)) tags.push(tag);
    } else dropped.push(part.trim());
  }
  return { tags: tags.slice(0, 30), dropped };
}

const TRUE_WORDS = new Set(["archived", "yes", "true", "t", "1"]);

function nameKey(name: string) {
  return name.trim().replace(/\s+/g, " ").toLowerCase();
}

/** Reads the list. Every row it can't use is in `problems` with its line. */
export function readLibraryManifest(text: string, timeZone: string): ManifestRead {
  if (new TextEncoder().encode(text).length > MAX_MANIFEST_BYTES) {
    return {
      ok: false,
      error: `That file is bigger than ${MAX_MANIFEST_BYTES / 1_000_000} MB. Split it into smaller files and bring them in one at a time.`,
    };
  }
  const file = parseCsv(text);
  if (!file.ok) return file;
  if (file.rows.length === 0) {
    return { ok: false, error: "That file has headings but no rows under them." };
  }
  if (file.rows.length > MAX_MANIFEST_ROWS) {
    return {
      ok: false,
      error: `That file has more than ${MAX_MANIFEST_ROWS.toLocaleString("en-US")} rows. Split it and bring the parts in one at a time.`,
    };
  }
  const headers = new Set(file.headers);
  const source = (column: string): string | null =>
    [column, ...(MANIFEST_ALIASES[column] ?? [])].find((name) => headers.has(name)) ?? null;
  for (const needed of ["source_id", "url"]) {
    if (!source(needed)) {
      return {
        ok: false,
        error:
          needed === "url"
            ? "The file needs a url column: each file's https address."
            : "The file needs a source_id column: each file's id in the app you're coming from.",
      };
    }
  }

  const problems: Problem[] = [];
  const notes: string[] = [];
  const files: ManifestFile[] = [];
  const projects = new Map<string, ManifestProject>();
  const bySource = new Map<string, ManifestFile>();
  const byUrl = new Map<string, ManifestFile>();
  const droppedTags = new Set<string>();
  let datesUnread = 0;

  for (const row of file.rows) {
    const get = (column: string) => {
      const name = source(column);
      return name ? (row.cells[name] ?? "").trim() : "";
    };
    const line = row.line;
    const leave = (reason: string) => problems.push({ line, reason });

    const sourceId = get("source_id");
    if (sourceId === "") {
      leave("No source_id: every file needs its id from the app you're coming from.");
      continue;
    }
    if (sourceId.length > 100) {
      leave("The source_id is longer than 100 characters.");
      continue;
    }

    // The project this row puts the file in, made once per old id (or name).
    const projectName = get("project").replace(/\s+/g, " ").slice(0, 200);
    const projectSourceId = get("project_source_id");
    let projectKey: string | null = null;
    if (projectName !== "" || projectSourceId !== "") {
      if (projectName === "") {
        // An id with no name: only usable if an earlier row named it.
        projectKey = projects.has(`id:${projectSourceId}`) ? `id:${projectSourceId}` : null;
      } else if (projectName.length > 80) {
        notes.push(
          `Line ${line}: the project name “${projectName.slice(0, 40)}…” is longer than 80 characters, so the file is brought in without it.`,
        );
      } else if (projectSourceId.length > 100) {
        notes.push(
          `Line ${line}: the project_source_id is longer than 100 characters, so the file is brought in without its project.`,
        );
      } else {
        projectKey = projectSourceId ? `id:${projectSourceId}` : `name:${nameKey(projectName)}`;
        if (!projects.has(projectKey)) {
          const status = get("project_status").toLowerCase();
          projects.set(projectKey, {
            key: projectKey,
            sourceId: projectSourceId || null,
            name: projectName,
            kind: get("project_kind").toLowerCase(),
            status,
            note: get("project_note").slice(0, 2000),
            topic: get("project_topic").slice(0, 40),
            archived: TRUE_WORDS.has(status),
            line,
          });
        }
      }
    }
    const roleTyped = get("project_role").toLowerCase();
    const role = roleTyped === "" ? null : (ROLE_WORDS[roleTyped] ?? null);
    if (roleTyped !== "" && !role && projectKey) {
      notes.push(
        `Line ${line}: “${roleTyped}” isn't a role we know (process, finished or artwork), so the file is left unmarked.`,
      );
    }
    const positionTyped = get("project_position");
    const position = /^\d{1,6}$/.test(positionTyped) ? Number(positionTyped) : null;
    const project = projectKey ? { key: projectKey, role, position } : null;

    const earlier = bySource.get(sourceId);
    if (earlier) {
      // The same file again: only another project is worth reading.
      if (project && !earlier.project) {
        earlier.project = project;
      } else if (project && earlier.project && earlier.project.key !== project.key) {
        const kept = projects.get(earlier.project.key)?.name ?? "";
        leave(
          `The same file as line ${earlier.line}, in another project. A file here sits in one project, so it stays in “${kept}”.`,
        );
      } else if (!project) {
        leave(`The same file as line ${earlier.line}, so it's brought in once.`);
      }
      continue;
    }

    const url = get("url");
    let parsed: URL | null = null;
    try {
      parsed = new URL(url);
    } catch {
      parsed = null;
    }
    if (!parsed || parsed.protocol !== "https:" || parsed.username || parsed.password) {
      leave(
        url === ""
          ? "No url: we need the file's https address."
          : "The url isn't an https address, so the file can't be fetched safely.",
      );
      continue;
    }
    const twin = byUrl.get(parsed.href);
    if (twin) {
      leave(`The same address as line ${twin.line} under another id, so it's brought in once.`);
      continue;
    }

    const fileName = (
      get("file_name") || decodeURIComponent(parsed.pathname.split("/").pop() ?? "")
    ).slice(0, 200);
    const typed = get("mime_type").toLowerCase().split(";")[0].trim();
    const mimeType = typed || typeFromName(fileName) || typeFromName(parsed.pathname);
    const kindTyped = get("kind").toLowerCase();
    const kind: FileKind | null = /^(image|photo|picture)s?$/.test(kindTyped)
      ? "image"
      : /^(video|clip|movie)s?$/.test(kindTyped)
        ? "video"
        : kindTyped === "" && mimeType?.startsWith("image/")
          ? "image"
          : kindTyped === "" && mimeType?.startsWith("video/")
            ? "video"
            : null;
    if (!kind) {
      leave(
        kindTyped
          ? `“${kindTyped}” isn't a kind we know: use image or video.`
          : "We can't tell whether it's a photo or a video. Fill in kind (image or video).",
      );
      continue;
    }
    if (mimeType && !(mimeType in ASSET_TYPES)) {
      const what = mimeType.split("/")[1]?.toUpperCase() ?? mimeType;
      leave(
        kind === "image"
          ? `It's a ${what} picture. The library takes JPEG and PNG, so save it as JPEG first and add it by hand.`
          : `It's a ${what} video. The library takes MP4 and MOV.`,
      );
      continue;
    }
    if (mimeType && !mimeType.startsWith(kind)) {
      leave(
        `The list says it's ${kind === "image" ? "a photo" : "a video"} but its type is ${mimeType}.`,
      );
      continue;
    }

    const sizeTyped = get("size_bytes").replace(/[,_\s]/g, "");
    let bytes: number | null = null;
    if (sizeTyped !== "") {
      if (!/^\d{1,13}$/.test(sizeTyped)) {
        leave(`“${get("size_bytes")}” isn't a size in bytes.`);
        continue;
      }
      bytes = Number(sizeTyped) || null;
    }
    const max = maxBytesFor(kind);
    if (bytes !== null && bytes > max) {
      leave(
        `It's ${(bytes / 1024 / 1024).toFixed(0)} MB. ${kind === "video" ? "Videos" : "Photos"} can be up to ${max / 1024 / 1024} MB, so make it smaller and add it by hand.`,
      );
      continue;
    }

    const { tags, dropped } = readTagList(get("tags"));
    for (const tag of dropped) droppedTags.add(tag);
    const folder = get("folder").replace(/\s+/g, " ").slice(0, 60) || null;
    const when = (column: string) => {
      const value = get(column);
      if (value === "") return null;
      const read = readMoment(value, timeZone, true);
      if (!read) datesUnread++;
      return read;
    };

    const entry: ManifestFile = {
      line,
      sourceId,
      fileName,
      url: parsed.href,
      kind,
      mimeType: mimeType ?? null,
      bytes,
      tags,
      folder,
      createdAt: when("created_at"),
      takenAt: when("taken_at"),
      project,
    };
    bySource.set(sourceId, entry);
    byUrl.set(parsed.href, entry);
    files.push(entry);
  }

  if (droppedTags.size > 0) {
    const list = [...droppedTags].slice(0, 5).map((tag) => `“${tag}”`);
    notes.push(
      `${droppedTags.size === 1 ? "One tag is" : `${droppedTags.size} tags are`} left off because tags here are up to 30 letters, numbers, spaces, - or _: ${list.join(", ")}${droppedTags.size > 5 ? " and more" : ""}.`,
    );
  }
  if (datesUnread > 0) {
    notes.push(
      `${datesUnread === 1 ? "One date" : `${datesUnread} dates`} couldn't be read and ${datesUnread === 1 ? "is" : "are"} left blank. Write them like 2026-03-04 10:00.`,
    );
  }
  const used = new Set(files.map((f) => f.project?.key).filter(Boolean));
  return {
    ok: true,
    files,
    projects: [...projects.values()].filter((p) => used.has(p.key)),
    read: file.rows.length,
    problems,
    notes,
  };
}
