import type { Fetch } from "../connections/types";

/**
 * The one way the suite talks to Google Stitch: plain `fetch` to Stitch's
 * MCP endpoint with the workspace's own API key (read from Vault through
 * `getStitchAccess`, never logged, never put in an error, never returned to
 * a browser). No SDK. The endpoint is stateless: each call is one JSON-RPC
 * `tools/call`, with no session to open first.
 *
 * Tools used (docs/stitch-emails.md):
 *   list_projects              proves a key
 *   create_project             a project for the workspace's designs
 *   list_screens               what a project holds
 *   generate_screen_from_text  draws a page (takes minutes)
 *   download_file              a screen's HTML, as text
 *   list_design_systems        the styles a project (or the account) has
 *   create_design_system       a style made from a brand kit
 *   update_design_system       ...shown on the project, as Stitch asks
 *
 * Reads are tried again after a busy answer (429, 5xx) or a lost
 * connection. Drawing a page is NEVER tried again by this client: it costs
 * the workspace's daily allowance and Stitch may finish it even when the
 * answer is lost. The worker looks for the new screen instead.
 */

export const STITCH_ENDPOINT = "https://stitch.googleapis.com/mcp";
/** Stitch's project and screen ids: only these go into a request. */
export const STITCH_ID = /^[A-Za-z0-9_-]{1,100}$/;

export type StitchAccess = { connectionId: string; key: string };

export class StitchError extends Error {
  constructor(
    message: string,
    readonly status: number,
    /** Stitch's words, cut short; never anything of ours that is secret. */
    readonly words: string,
    /** No clear answer (timeout, lost connection, 5xx). */
    readonly unclear: boolean,
  ) {
    super(message);
    this.name = "StitchError";
  }
  get isAuthError(): boolean {
    return this.status === 401 || this.status === 403;
  }
  get isRateLimited(): boolean {
    return this.status === 429 || /rate.?limit|quota|exhausted/i.test(this.words);
  }
}

export type StitchScreen = {
  /** Bare screen id. */
  id: string;
  title: string;
  width: number | null;
  height: number | null;
  /** `projects/{p}/files/{f}`, for `download_file`. */
  htmlFile: string | null;
};

export type GenerateResult =
  | { kind: "screen"; screen: StitchScreen }
  /** Stitch answered with words instead of a page (it wants to know more). */
  | { kind: "words"; text: string };

/** A design system ("style") in the account, as the picker shows it. */
export type StitchStyle = {
  /** `assets/{id}`, as `generate_screen_from_text` takes it. */
  asset: string;
  name: string;
  /** The project it belongs to; null for one made for the whole account. */
  project: string | null;
  /** Its main color, when Stitch says (a plain hex). */
  color: string | null;
  headlineFont: string | null;
  bodyFont: string | null;
};

/** The theme we hand Stitch for a style made from a brand kit. */
export type StitchTheme = {
  colorMode: "LIGHT" | "DARK";
  headlineFont: string;
  bodyFont: string;
  roundness: "ROUND_FOUR" | "ROUND_EIGHT" | "ROUND_TWELVE" | "ROUND_FULL";
  customColor: string;
  colorVariant?: string;
  overridePrimaryColor?: string;
  overrideSecondaryColor?: string;
  overrideTertiaryColor?: string;
  overrideNeutralColor?: string;
  designMd?: string;
};

export interface StitchClientOptions {
  fetchImpl?: Fetch;
  sleep?: (ms: number) => Promise<void>;
  /** For reads (default 60s). */
  timeoutMs?: number;
  /** For drawing a page (default 7 minutes). */
  generateTimeoutMs?: number;
  maxRetries?: number;
}

export interface StitchClient {
  listProjects(pageSize?: number): Promise<{ id: string; title: string }[]>;
  createProject(title: string): Promise<string>;
  listScreens(projectId: string): Promise<StitchScreen[]>;
  /** A project's styles; with no project, the ones made for the whole account. */
  listStyles(projectId: string | null): Promise<StitchStyle[]>;
  /** One style as Stitch keeps it (for copying), or null when it isn't there. */
  readStyleRaw(projectId: string | null, asset: string): Promise<unknown | null>;
  /** Makes a style in a project and shows it there. Asked once. Returns `assets/{id}`. */
  createStyle(
    projectId: string,
    name: string,
    theme: StitchTheme,
    extra?: { designTokens?: string },
  ): Promise<string>;
  generate(projectId: string, prompt: string, style?: string | null): Promise<GenerateResult>;
  downloadHtml(fileName: string): Promise<string>;
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
export const STITCH_ASSET = /^assets\/[A-Za-z0-9_-]{1,100}$/;
const HEX = /^#[0-9a-fA-F]{6}$/;
const FILE_NAME = /^projects\/[A-Za-z0-9_-]{1,100}\/files\/[A-Za-z0-9_-]{1,200}$/;

function short(text: string, n = 300): string {
  return text.replace(/\s+/g, " ").trim().slice(0, n);
}

/** The bare id at the end of `projects/123` or `projects/1/screens/abc`. */
export function lastId(name: unknown): string | null {
  if (typeof name !== "string") return null;
  const id = name.split("/").pop() ?? "";
  return STITCH_ID.test(id) ? id : null;
}

function num(v: unknown): number | null {
  const n = typeof v === "string" ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) ? n : null;
}

export function readScreen(raw: unknown): StitchScreen | null {
  if (!raw || typeof raw !== "object") return null;
  const s = raw as Record<string, unknown>;
  const id = lastId(s.name) ?? (typeof s.id === "string" && STITCH_ID.test(s.id) ? s.id : null);
  if (!id) return null;
  const html = s.htmlCode as Record<string, unknown> | undefined;
  const htmlFile = typeof html?.name === "string" && FILE_NAME.test(html.name) ? html.name : null;
  return {
    id,
    title: typeof s.title === "string" ? s.title.slice(0, 160) : "",
    width: num(s.width),
    height: num(s.height),
    htmlFile,
  };
}

/**
 * A Stitch project's id from what a person pasted: the address of the project
 * on Stitch's site, "projects/<id>", or the id itself. Null when it's none of
 * those. Only the id is ever used; nothing pasted is fetched.
 */
export function stitchProjectFromLink(raw: string): string | null {
  const text = raw.trim();
  if (!text || text.length > 500) return null;
  const inPath = /(?:^|\/)projects\/([A-Za-z0-9_-]{1,100})(?:[/?#]|$)/.exec(text);
  if (inPath) return inPath[1];
  return /^[0-9]{6,40}$/.test(text) ? text : null;
}

/** One style from `list_design_systems`, or null when it isn't one we can use. */
export function readStyle(raw: unknown, project: string | null): StitchStyle | null {
  if (!raw || typeof raw !== "object") return null;
  const a = raw as Record<string, unknown>;
  if (typeof a.name !== "string" || !STITCH_ASSET.test(a.name)) return null;
  const system = (a.designSystem ?? {}) as Record<string, unknown>;
  const theme = (system.theme ?? {}) as Record<string, unknown>;
  const font = (v: unknown) =>
    typeof v === "string" && /^[A-Z0-9_]{1,40}$/.test(v) && v !== "FONT_UNSPECIFIED"
      ? v
          .toLowerCase()
          .split("_")
          .map((w) => (w.length <= 2 ? w.toUpperCase() : w.charAt(0).toUpperCase() + w.slice(1)))
          .join(" ")
      : null;
  const color = [theme.overridePrimaryColor, theme.customColor].find(
    (c): c is string => typeof c === "string" && HEX.test(c),
  );
  const name =
    typeof system.displayName === "string" && system.displayName.trim()
      ? system.displayName.trim().slice(0, 120)
      : "Untitled style";
  return {
    asset: a.name,
    name,
    project,
    color: color ? color.toLowerCase() : null,
    headlineFont: font(theme.headlineFont),
    bodyFont: font(theme.bodyFont),
  };
}

/** Every screen in a generate answer, wherever Stitch put them. */
export function screensIn(result: Record<string, unknown>): StitchScreen[] {
  const out: StitchScreen[] = [];
  const add = (list: unknown) => {
    if (!Array.isArray(list)) return;
    for (const item of list) {
      const s = readScreen(item);
      if (s && !out.some((o) => o.id === s.id)) out.push(s);
    }
  };
  add(result.screens);
  const components = result.outputComponents;
  if (Array.isArray(components)) {
    for (const c of components) {
      const design = (c as Record<string, unknown> | null)?.design as
        Record<string, unknown> | undefined;
      add(design?.screens);
    }
  }
  return out;
}

function wordsIn(result: Record<string, unknown>): string {
  const parts: string[] = [];
  const components = result.outputComponents;
  if (Array.isArray(components)) {
    for (const c of components) {
      const t = (c as Record<string, unknown> | null)?.text;
      if (typeof t === "string") parts.push(t);
    }
  }
  return short(parts.join(" "), 600);
}

/** A JSON-RPC body from a plain JSON answer or an event stream. */
export function parseRpcBody(text: string): Record<string, unknown> | null {
  const trimmed = text.trim();
  if (trimmed.startsWith("{")) {
    try {
      return JSON.parse(trimmed) as Record<string, unknown>;
    } catch {
      return null;
    }
  }
  let last: Record<string, unknown> | null = null;
  for (const line of trimmed.split(/\r?\n/)) {
    if (!line.startsWith("data:")) continue;
    try {
      const v = JSON.parse(line.slice(5).trim()) as Record<string, unknown>;
      if (v && ("result" in v || "error" in v)) last = v;
    } catch {
      // not a JSON line
    }
  }
  return last;
}

/** A tool's answer: its structured content, else the JSON in its text part. */
export function toolPayload(result: Record<string, unknown>): Record<string, unknown> {
  const structured = result.structuredContent;
  if (structured && typeof structured === "object") return structured as Record<string, unknown>;
  const content = Array.isArray(result.content) ? result.content : [];
  for (const part of content) {
    const p = part as Record<string, unknown>;
    if (p?.type === "text" && typeof p.text === "string") {
      try {
        const v = JSON.parse(p.text);
        if (v && typeof v === "object") return v as Record<string, unknown>;
      } catch {
        return { text: p.text };
      }
    }
  }
  return {};
}

function errorWords(result: Record<string, unknown>): string {
  const content = Array.isArray(result.content) ? result.content : [];
  return short(
    content
      .map((p) =>
        typeof (p as { text?: unknown })?.text === "string" ? (p as { text: string }).text : "",
      )
      .join(" "),
  );
}

export function createStitchClient(
  access: Pick<StitchAccess, "key">,
  options: StitchClientOptions = {},
): StitchClient {
  const doFetch: Fetch = options.fetchImpl ?? fetch;
  const sleep = options.sleep ?? defaultSleep;
  const timeoutMs = options.timeoutMs ?? 60_000;
  const generateTimeoutMs = options.generateTimeoutMs ?? 7 * 60_000;
  const maxRetries = options.maxRetries ?? 3;
  let nextId = 1;

  async function once(
    name: string,
    args: Record<string, unknown>,
    ms: number,
  ): Promise<Record<string, unknown>> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), ms);
    let res: Response;
    try {
      res = await doFetch(STITCH_ENDPOINT, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
          "X-Goog-Api-Key": access.key,
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: nextId++,
          method: "tools/call",
          params: { name, arguments: args },
        }),
        signal: controller.signal,
      });
    } catch {
      throw new StitchError("We couldn't reach Stitch", 0, "", true);
    } finally {
      clearTimeout(timer);
    }
    let text = "";
    try {
      text = await res.text();
    } catch {
      throw new StitchError("Stitch's answer was cut off", res.status, "", true);
    }
    const body = parseRpcBody(text);
    const result = (body?.result ?? null) as Record<string, unknown> | null;
    const rpcError = body?.error as { message?: unknown } | undefined;
    if (!res.ok || !body || rpcError || result?.isError) {
      const words = short(
        typeof rpcError?.message === "string"
          ? rpcError.message
          : result
            ? errorWords(result)
            : text,
      );
      const unclear = res.status === 0 || res.status >= 500 || (!body && res.ok);
      throw new StitchError(`Stitch said no (${res.status})`, res.status, words, unclear);
    }
    return toolPayload(result ?? {});
  }

  async function read(name: string, args: Record<string, unknown>) {
    for (let attempt = 0; ; attempt++) {
      try {
        return await once(name, args, timeoutMs);
      } catch (err) {
        const busy =
          err instanceof StitchError && (err.unclear || err.status === 429) && !err.isAuthError;
        if (!busy || attempt >= maxRetries) throw err;
        await sleep(1000 * 2 ** attempt);
      }
    }
  }

  function projectId(id: string): string {
    if (!STITCH_ID.test(id)) throw new Error("That isn't a Stitch project id");
    return id;
  }

  return {
    async listProjects(pageSize = 5) {
      const out = await read("list_projects", {
        pageSize: Math.max(1, Math.min(100, Math.floor(pageSize))),
      });
      const list = Array.isArray(out.projects) ? out.projects : [];
      return list
        .map((p) => {
          const r = p as Record<string, unknown>;
          const id = lastId(r.name);
          return id ? { id, title: typeof r.title === "string" ? r.title : "" } : null;
        })
        .filter((p): p is { id: string; title: string } => p !== null);
    },
    async createProject(title) {
      // Making a project is a write, but a lost answer only leaves an empty
      // project behind, so it is tried once and no more.
      const out = await once("create_project", { title: title.slice(0, 100) }, timeoutMs);
      const id = lastId(out.name);
      if (!id) throw new StitchError("Stitch didn't give a project", 200, "", false);
      return id;
    },
    async listScreens(id) {
      const out = await read("list_screens", { projectId: projectId(id) });
      return (Array.isArray(out.screens) ? out.screens : [])
        .map(readScreen)
        .filter((s): s is StitchScreen => s !== null);
    },
    async listStyles(id) {
      const out = await read("list_design_systems", id ? { projectId: projectId(id) } : {});
      return (Array.isArray(out.designSystems) ? out.designSystems : [])
        .map((a) => readStyle(a, id))
        .filter((a): a is StitchStyle => a !== null);
    },
    async readStyleRaw(id, asset) {
      const out = await read("list_design_systems", id ? { projectId: projectId(id) } : {});
      const list = Array.isArray(out.designSystems) ? out.designSystems : [];
      return list.find((a) => (a as Record<string, unknown> | null)?.name === asset) ?? null;
    },
    async createStyle(id, name, theme, extra) {
      const designSystem = {
        displayName: name.slice(0, 80),
        theme,
        ...(extra?.designTokens ? { designTokens: extra.designTokens } : {}),
      };
      // A write: asked once. A lost answer leaves at most an unused style behind.
      const made = await once(
        "create_design_system",
        { projectId: projectId(id), designSystem },
        timeoutMs,
      );
      const asset =
        typeof made.name === "string" && STITCH_ASSET.test(made.name) ? made.name : null;
      if (!asset) throw new StitchError("Stitch didn't give a style", 200, "", false);
      // Stitch asks for this straight after, to put the style on the project.
      // The style exists either way, so a refusal here doesn't stop us using it.
      try {
        await once(
          "update_design_system",
          { name: asset, projectId: projectId(id), designSystem },
          timeoutMs,
        );
      } catch {
        // drawn with the style all the same
      }
      return asset;
    },
    async generate(id, prompt, style) {
      if (style && !STITCH_ASSET.test(style)) throw new Error("That isn't a Stitch style");
      const out = await once(
        "generate_screen_from_text",
        {
          projectId: projectId(id),
          prompt: prompt.slice(0, 6000),
          deviceType: "DESKTOP",
          ...(style ? { designSystem: style } : {}),
        },
        generateTimeoutMs,
      );
      const screen = screensIn(out)[0];
      if (screen) return { kind: "screen", screen };
      return { kind: "words", text: wordsIn(out) || short(String(out.text ?? ""), 600) };
    },
    async downloadHtml(fileName) {
      if (!FILE_NAME.test(fileName)) throw new Error("That isn't a Stitch file");
      const out = await read("download_file", { name: fileName });
      if (typeof out.html !== "string" || !out.html) {
        throw new StitchError("Stitch gave no page", 200, "", false);
      }
      return out.html;
    },
  };
}
