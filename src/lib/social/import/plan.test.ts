import { describe, expect, it } from "vitest";
import { readLibraryManifest } from "./manifest";
import { filingFor, planLibraryImport, type Existing } from "./plan";

const list = readLibraryManifest(
  "source_id,url,kind,size_bytes,tags,folder,project,project_source_id,project_position,project_role,created_at,taken_at\n" +
    "a,https://x.example.com/a.jpg,image,1000,wip,Rugs,,,,,2026-01-01T00:00:00Z,\n" +
    "b,https://x.example.com/b.jpg,image,2000,compressed,Rugs,Leopard,p1,3,final,2026-01-02T00:00:00Z,2026-01-01T12:00:00Z\n" +
    "c,https://x.example.com/c.mp4,video,,,Clips,Leopard,p1,1,process,,\n" +
    "d,https://x.example.com/d.jpg,image,4000,,,Owl,p2,,,,\n" +
    "e,https://x.example.com/e.jpg,image,5000,,,Leopard,p1,2,,,\n",
  "UTC",
);
if (!list.ok) throw new Error(list.error);
const { files, projects } = list;
const none: Existing = { folders: [], projects: [], libraryFiles: 0 };
const all = { skipTags: [], skipFolders: [] };

describe("planLibraryImport", () => {
  it("brings everything into an empty library, with what it will make", () => {
    const plan = planLibraryImport(files, projects, [], none, all);
    expect(plan.photos).toBe(4);
    expect(plan.videos).toBe(1);
    expect(plan.bytes).toBe(12000);
    expect(plan.unknownSizes).toBe(1);
    expect(plan.alreadyHere).toBe(0);
    expect(plan.foldersToMake).toEqual(["Rugs", "Clips"]);
    expect(plan.projectsToMake).toEqual(["Leopard", "Owl"]);
    // A project's files arrive together, in their positions.
    expect(plan.upload.map((f) => f.sourceId)).toEqual(["a", "c", "e", "b", "d"]);
  });

  it("skips what's here, and files what arrived but wasn't filed", () => {
    const plan = planLibraryImport(
      files,
      projects,
      [
        { sourceId: "a", pending: false },
        { sourceId: "b", pending: true },
      ],
      { folders: ["rugs"], projects: [{ name: "owl", sourceId: null }], libraryFiles: 2 },
      all,
    );
    expect(plan.alreadyHere).toBe(1);
    expect(plan.toFile.map((f) => f.sourceId)).toEqual(["b"]);
    expect(plan.upload.map((f) => f.sourceId)).toEqual(["c", "e", "d"]);
    // Already there, by name (capitals don't matter).
    expect(plan.foldersToMake).toEqual(["Clips"]);
    expect(plan.projectsToMake).toEqual(["Leopard"]);
    // b isn't uploaded again, so its size isn't counted.
    expect(plan.bytes).toBe(9000);
  });

  it("knows a project brought across before by its old id", () => {
    const plan = planLibraryImport(
      files,
      projects,
      [],
      { ...none, projects: [{ name: "Renamed here", sourceId: "p1" }] },
      all,
    );
    expect(plan.projectsToMake).toEqual(["Owl"]);
  });

  it("leaves out files by tag or folder, as ticked", () => {
    const plan = planLibraryImport(files, projects, [], none, {
      skipTags: ["compressed"],
      skipFolders: ["clips", ""],
    });
    expect(plan.upload.map((f) => f.sourceId)).toEqual(["a"]);
    expect(plan.leftOutByChoice).toBe(4);
    expect(plan.tags.find((t) => t.name === "compressed")).toEqual({
      name: "compressed",
      files: 1,
      skipped: true,
    });
    expect(plan.folders.find((f) => f.name === "")).toMatchObject({ files: 2, skipped: true });
  });
});

describe("filingFor", () => {
  it("hands over tags, folder, role, project and the list's best time", () => {
    const b = files.find((f) => f.sourceId === "b")!;
    expect(filingFor(b, projects)).toEqual({
      tags: ["compressed"],
      folder: "Rugs",
      role: "finished",
      takenAt: "2026-01-01T12:00:00.000Z",
      takenFrom: "taken",
      project: { sourceId: "p1", name: "Leopard", note: "", topic: "", archived: false },
    });
    const a = files.find((f) => f.sourceId === "a")!;
    expect(filingFor(a, projects)).toMatchObject({
      takenAt: "2026-01-01T00:00:00.000Z",
      takenFrom: "added",
      project: null,
    });
    const c = files.find((f) => f.sourceId === "c")!;
    expect(filingFor(c, projects)).toMatchObject({ takenAt: null, takenFrom: null });
  });
});
