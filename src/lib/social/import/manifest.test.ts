import { describe, expect, it } from "vitest";
import { readLibraryManifest, readTagList, typeFromName } from "./manifest";

const ZONE = "America/New_York";
const read = (text: string) => {
  const result = readLibraryManifest(text, ZONE);
  if (!result.ok) throw new Error(result.error);
  return result;
};

const HEAD =
  "source_id,file_name,url,kind,size_bytes,tags,folder,created_at,taken_at,project,project_source_id,project_kind,project_status,project_note,project_role,project_position";

describe("readLibraryManifest", () => {
  it("reads a full row", () => {
    const out = read(
      `${HEAD}\n` +
        "a1,rug.jpg,https://files.example.com/a/rug.jpg,image,123456,wip|blue rug,Rugs,2026-03-01T10:00:00Z,2026-02-28 09:30,Blue rug,p1,rug,finished,Big one,final,2\n",
    );
    expect(out.problems).toEqual([]);
    expect(out.files).toHaveLength(1);
    expect(out.files[0]).toMatchObject({
      line: 2,
      sourceId: "a1",
      fileName: "rug.jpg",
      url: "https://files.example.com/a/rug.jpg",
      kind: "image",
      mimeType: "image/jpeg",
      bytes: 123456,
      tags: ["wip", "blue rug"],
      folder: "Rugs",
      createdAt: "2026-03-01T10:00:00.000Z",
      // No zone: read on the workspace's clock (EST in February).
      takenAt: "2026-02-28T14:30:00.000Z",
      project: { key: "id:p1", role: "finished", position: 2 },
    });
    expect(out.projects).toEqual([
      expect.objectContaining({
        key: "id:p1",
        sourceId: "p1",
        name: "Blue rug",
        kind: "rug",
        status: "finished",
        note: "Big one",
        archived: false,
      }),
    ]);
  });

  it("takes other names for the columns", () => {
    const out = read(
      "ID,Public URL,Category,File Type,File Size,Labels,Project Name,Project ID,Role,Position\n" +
        "x,https://h.example.com/v.mov,video,video/quicktime,2048,a,Studio day,77,process,1\n",
    );
    expect(out.files[0]).toMatchObject({
      sourceId: "x",
      kind: "video",
      mimeType: "video/quicktime",
      bytes: 2048,
      tags: ["a"],
      fileName: "v.mov",
      project: { key: "id:77", role: "process", position: 1 },
    });
  });

  it("needs a source id and a url column", () => {
    expect(readLibraryManifest("url\nhttps://x.example.com/a.jpg\n", ZONE)).toMatchObject({
      ok: false,
    });
    expect(readLibraryManifest("source_id\na\n", ZONE)).toMatchObject({ ok: false });
  });

  it("leaves out unusable rows with their line and a reason", () => {
    const out = read(
      "source_id,url,kind,size_bytes,file_name\n" +
        ",https://x.example.com/1.jpg,image,,1.jpg\n" +
        "b,http://x.example.com/2.jpg,image,,2.jpg\n" +
        "c,https://x.example.com/3.gif,image,,3.gif\n" +
        "d,https://x.example.com/4.bin,sound,,4.bin\n" +
        "e,https://x.example.com/5.jpg,image,9999999999,5.jpg\n" +
        "f,https://x.example.com/6.mp4,video,60000000,6.mp4\n" +
        "g,https://x.example.com/7.mp4,image,,7.mp4\n" +
        "h,https://x.example.com/8,,,8\n",
    );
    expect(out.files).toEqual([]);
    expect(out.problems.map((p) => p.line)).toEqual([2, 3, 4, 5, 6, 7, 8, 9]);
    expect(out.problems[1].reason).toMatch(/https/);
    expect(out.problems[2].reason).toMatch(/GIF picture.*JPEG/);
    expect(out.problems[3].reason).toMatch(/“sound”/);
    expect(out.problems[4].reason).toMatch(/8 MB/);
    expect(out.problems[5].reason).toMatch(/50 MB/);
    expect(out.problems[6].reason).toMatch(/video\/mp4/);
    expect(out.problems[7].reason).toMatch(/image or video/);
  });

  it("brings a file in once, keeping its first project", () => {
    const out = read(
      "source_id,url,kind,project,project_source_id,project_role\n" +
        "a,https://x.example.com/a.jpg,image,,,\n" +
        "a,https://x.example.com/a.jpg,image,Rug one,p1,process\n" +
        "a,https://x.example.com/a.jpg,image,Rug two,p2,final\n" +
        "a,https://x.example.com/a.jpg,image,,,\n" +
        "b,https://x.example.com/a.jpg,image,,,\n",
    );
    expect(out.files).toHaveLength(1);
    expect(out.files[0].project).toEqual({ key: "id:p1", role: "process", position: null });
    expect(out.problems).toEqual([
      { line: 4, reason: expect.stringContaining("stays in “Rug one”") },
      { line: 5, reason: expect.stringContaining("same file as line 2") },
      { line: 6, reason: expect.stringContaining("same address as line 2") },
    ]);
    // Rug two holds no file, so it isn't made.
    expect(out.projects.map((p) => p.name)).toEqual(["Rug one"]);
  });

  it("groups files into projects by old id, else by name", () => {
    const out = read(
      "source_id,url,kind,project,project_source_id,project_status\n" +
        "a,https://x.example.com/a.jpg,image,Leopard,,archived\n" +
        "b,https://x.example.com/b.jpg,image,leopard ,,\n" +
        "c,https://x.example.com/c.jpg,image,Leopard,p9,\n" +
        "d,https://x.example.com/d.jpg,image,Leopard (new name),p9,\n",
    );
    expect(out.files.map((f) => f.project?.key)).toEqual([
      "name:leopard",
      "name:leopard",
      "id:p9",
      "id:p9",
    ]);
    expect(out.projects).toHaveLength(2);
    expect(out.projects[0]).toMatchObject({ name: "Leopard", archived: true });
    expect(out.projects[1]).toMatchObject({ name: "Leopard", sourceId: "p9" });
  });

  it("says when tags or dates couldn't be read, and keeps the file", () => {
    const out = read(
      "source_id,url,kind,tags,taken_at\n" +
        'a,https://x.example.com/a.png,image,"ok|!!bad!!|x,y",someday\n',
    );
    expect(out.files[0]).toMatchObject({ tags: ["ok", "x", "y"], takenAt: null });
    expect(out.notes.join(" ")).toMatch(/!!bad!!/);
    expect(out.notes.join(" ")).toMatch(/couldn't be read/);
  });

  it("never decides anything from what a tag says", () => {
    const out = read(
      "source_id,url,kind,tags\n" +
        "a,https://x.example.com/a.mp4,video,compressed|superseded\n" +
        "b,https://x.example.com/b.mp4,video,\n",
    );
    expect(out.files.map((f) => f.sourceId)).toEqual(["a", "b"]);
  });
});

describe("helpers", () => {
  it("reads tag lists split by bars, commas or as a database list", () => {
    expect(readTagList("a|B| c ").tags).toEqual(["a", "b", "c"]);
    expect(readTagList("{one,two}").tags).toEqual(["one", "two"]);
    expect(readTagList("").tags).toEqual([]);
  });
  it("knows a file's type from its ending", () => {
    expect(typeFromName("x.JPEG")).toBe("image/jpeg");
    expect(typeFromName("x.mov")).toBe("video/quicktime");
    expect(typeFromName("x")).toBeNull();
  });
});
