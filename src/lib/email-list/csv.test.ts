import { describe, expect, it } from "vitest";
import {
  MAX_IMPORT_ROWS,
  importCountLines,
  importDetails,
  listCsv,
  parseTags,
  readListCsv,
  searchWords,
} from "./csv";

describe("readListCsv", () => {
  it("matches headings loosely", () => {
    for (const heading of ["Email", "E-mail", "Email Address", "email_address", " EMAIL "]) {
      const read = readListCsv(`${heading},Name\nA@Example.com,Ann\n`);
      expect(read.ok, heading).toBe(true);
      if (read.ok) expect(read.rows[0].email).toBe("a@example.com");
    }
  });

  it("needs an email column", () => {
    const read = readListCsv("name,phone\nAnn,123\n");
    expect(read).toEqual({ ok: false, error: expect.stringContaining("email column") });
  });

  it("joins first and last name when there's no name column", () => {
    const read = readListCsv("First Name,Last-Name,Email\nAnn,  Lee ,ann@x.com\nBo,,bo@x.com\n");
    expect(read.ok && read.rows.map((r) => r.name)).toEqual(["Ann Lee", "Bo"]);
  });

  it("prefers a name column over first and last", () => {
    const read = readListCsv("name,first_name,email\nAnn Lee,Ann,ann@x.com\n");
    expect(read.ok && read.rows[0].name).toBe("Ann Lee");
    expect(read.ok && read.ignored).toEqual(["first name"]);
  });

  it("splits tags on commas and semicolons and keeps notes", () => {
    const read = readListCsv(
      'email,tags,notes\nann@x.com,"Workshop; Kids, workshop",Met at the fair\n',
    );
    expect(read.ok && read.rows[0]).toEqual({
      email: "ann@x.com",
      name: "",
      tags: ["workshop", "kids"],
      notes: "Met at the fair",
    });
  });

  it("names the columns it leaves out", () => {
    const read = readListCsv("Email,Phone Number,City\nann@x.com,1,Philly\n");
    expect(read.ok && read.ignored).toEqual(["phone number", "city"]);
  });

  it("trims and lower-cases emails and counts repeats once, with their lines", () => {
    const read = readListCsv("email\n Ann@X.com \nbo@x.com\nANN@x.com\n");
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(read.rows.map((r) => r.email)).toEqual(["ann@x.com", "bo@x.com"]);
    expect(read.lines).toEqual([2, 3]);
    expect(read.duplicates).toEqual([{ line: 4, email: "ann@x.com" }]);
  });

  it("keeps a row with an empty email so the preview can say why", () => {
    const read = readListCsv("email,name\n,Ann\nbo@x.com,Bo\n");
    expect(read.ok && read.rows.map((r) => r.email)).toEqual(["", "bo@x.com"]);
  });

  it("refuses more than the limit", () => {
    const body = Array.from({ length: MAX_IMPORT_ROWS + 1 }, (_, i) => `p${i}@x.com`).join("\n");
    const read = readListCsv(`email\n${body}\n`);
    expect(read).toEqual({ ok: false, error: expect.stringContaining("5,000") });
  });

  it("says when the file is empty", () => {
    expect(readListCsv("").ok).toBe(false);
    expect(readListCsv("email\n").ok).toBe(false);
  });
});

describe("parseTags", () => {
  it("cleans, dedupes and caps", () => {
    expect(parseTags("  Big   Rugs ,big rugs;KIDS")).toEqual(["big rugs", "kids"]);
    expect(parseTags(Array.from({ length: 40 }, (_, i) => `t${i}`))).toHaveLength(30);
    expect(parseTags("x".repeat(60))[0]).toHaveLength(40);
  });
});

describe("import preview", () => {
  const sent = {
    rows: [
      { email: "", name: "", tags: [], notes: "" },
      { email: "nope", name: "", tags: [], notes: "" },
      { email: "gone@x.com", name: "", tags: [], notes: "" },
    ],
    lines: [2, 4, 7],
  };
  const answer = {
    added: 2,
    unchanged: 1,
    stopped: [{ row: 3, email: "gone@x.com", status: "complained" }],
    bad: [
      { row: 1, reason: "empty" },
      { row: 2, reason: "not_an_email" },
    ],
    twice: 0,
  };

  it("puts rows back on their file lines", () => {
    const details = importDetails(answer, sent);
    expect(details.stopped).toEqual([
      { line: 7, email: "gone@x.com", why: expect.stringContaining("marked you as spam") },
    ]);
    expect(details.bad.map((b) => [b.line, b.why])).toEqual([
      [2, "No email address."],
      [4, "Isn't an email address."],
    ]);
  });

  it("words the counts", () => {
    const lines = importCountLines(answer, 1, false);
    expect(lines[0]).toBe("2 new people to add");
    expect(lines).toContain("1 person is already on your list (left as they are)");
    expect(lines.some((l) => l.startsWith("1 person skipped"))).toBe(true);
    expect(lines).toContain("2 rows have an empty or wrong email address");
    expect(lines).toContain("1 address appears twice in the file (counted once)");
    expect(importCountLines({ ...answer, added: 1 }, 0, true)[0]).toBe("1 new person added");
  });
});

describe("listCsv", () => {
  it("writes the columns and keeps formulas as text", () => {
    const text = listCsv([
      {
        email: "ann@x.com",
        name: '=HYPERLINK("http://evil")',
        status: "subscribed",
        source: "manual",
        tags: ["kids", "workshop"],
        consent_at: "2026-01-02T00:00:00Z",
        consent_text: "+said yes, at the fair",
        confirmed_at: null,
        unsubscribed_at: null,
      },
    ]);
    const [head, row] = text.split("\r\n");
    expect(head).toBe(
      "email,name,status,source,tags,consent_at,consent_text,confirmed_at,unsubscribed_at",
    );
    expect(row).toBe(
      `ann@x.com,"'=HYPERLINK(""http://evil"")",subscribed,manual,kids; workshop,2026-01-02T00:00:00Z,"'+said yes, at the fair",,`,
    );
  });

  it("guards a cell starting with @ or -", () => {
    const text = listCsv([
      {
        email: "a@x.com",
        name: "@SUM(1)",
        status: "subscribed",
        source: "import",
        tags: [],
        consent_at: null,
        consent_text: "-1",
        confirmed_at: null,
        unsubscribed_at: null,
      },
    ]);
    expect(text).toContain(",'@SUM(1),");
    expect(text).toContain(",'-1,");
  });
});

describe("searchWords", () => {
  it("keeps what an email or name uses and drops filter marks", () => {
    expect(searchWords("  Ann.Lee+x@Mail.com ")).toBe("ann.lee+x@mail.com");
    expect(searchWords("a,b(c)*%")).toBe("a b c");
    expect(searchWords("   ")).toBeNull();
    expect(searchWords(undefined)).toBeNull();
    expect(searchWords("O'Neil")).toBe("o'neil");
  });
});
