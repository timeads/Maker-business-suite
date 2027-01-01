export type DesignDoc = { id: string; data: Record<string, unknown> };

/** An SVG or a picture, by how it begins: our route says only "a file", so nothing opens it as a page. */
async function asPicture(file: Blob): Promise<Blob> {
  const start = new Uint8Array(await file.slice(0, 4).arrayBuffer());
  const type =
    start[0] === 0x3c
      ? "image/svg+xml"
      : start[0] === 0xff
        ? "image/jpeg"
        : start[0] === 0x89
          ? "image/png"
          : "image/webp";
  return new Blob([file], { type });
}

/**
 * Where the studio keeps a person's own designs (`designs/store.js` there says what it asks for):
 * a list of what they are, and a private file for each. Only ever this person's, in this workspace.
 */
export function designKeeper(slug: string, who: string) {
  const at = `/w/${slug}/social/studio/designs`;
  let writes = 0;
  let busy = 0;
  let again: (() => void) | null = null;
  const over = new AbortController();
  const ask = async (path: string, init?: RequestInit) => {
    const answer = await fetch(at + path, { ...init, credentials: "same-origin" });
    if (!answer.ok) throw new Error(`designs ${answer.status}`);
    return answer;
  };
  const say = async (id: string, body: Record<string, unknown> | null) => {
    writes += 1;
    busy += 1;
    try {
      await ask("", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id, body }),
      });
    } finally {
      busy -= 1;
      if (!busy) again?.();
    }
  };
  return {
    who,
    list(tell: (docs: DesignDoc[]) => void) {
      let reading = false;
      let owed = false;
      let last = 0;
      const read = async () => {
        // A list read while something is being saved may not have it yet, so it is read again after.
        if (over.signal.aborted) return;
        if (reading || busy) {
          owed = true;
          return;
        }
        reading = true;
        owed = false;
        last = Date.now();
        const before = writes;
        try {
          const { designs } = (await (await ask("")).json()) as { designs: DesignDoc[] };
          if (over.signal.aborted) return;
          if (writes === before) tell(designs);
          else owed = true;
        } catch {
          setTimeout(() => void read(), 20_000);
        } finally {
          reading = false;
          if (owed && !busy) void read();
        }
      };
      again = () => {
        if (owed) void read();
      };
      document.addEventListener(
        "visibilitychange",
        () => {
          if (document.visibilityState === "visible" && Date.now() - last > 60_000) void read();
        },
        { signal: over.signal },
      );
      void read();
    },
    put: (id: string, data: Record<string, unknown>) => say(id, data),
    drop: (id: string) => say(id, null),
    send: async (name: string, file: Blob) => {
      await ask(`/${name}`, { method: "PUT", body: file });
    },
    get: async (name: string) => asPicture(await (await ask(`/${name}`)).blob()),
    // The files go by themselves once the design is off the list.
    bin: async () => {},
    /** The studio's page is gone: nobody is left to tell. */
    stop: () => over.abort(),
  };
}
