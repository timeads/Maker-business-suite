import { createClient } from "@/lib/supabase/server";
import { designsOf, missing } from "./who";

const DOC = /^[A-Za-z0-9_-]{1,64}$/;
/** PostgREST hands over at most this many rows at once. */
const PAGE = 1000;

type Asked = { id?: unknown; body?: unknown } | null;
type Props = { params: Promise<{ slug: string }> };
const answer = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "cache-control": "private, no-store" } });

/** What this person's designs are called and which folders they are in. The files are beside this (`[name]`). */
export async function GET(_request: Request, { params }: Props) {
  const mine = await designsOf((await params).slug);
  if (!mine) return missing();
  const supabase = await createClient();
  const designs: { id: string; data: unknown }[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from("social_studio_kept")
      .select("doc, body")
      .eq("tenant_id", mine.tenantId)
      .eq("user_id", mine.userId)
      .eq("list", "designs")
      .order("doc")
      .range(from, from + PAGE - 1);
    // Half a list would read as "the rest were removed", so it is all of them or none.
    if (error) return answer({ error: "Not read" }, 503);
    const rows = data as { doc: string; body: unknown }[];
    designs.push(...rows.map((row) => ({ id: row.doc, data: row.body })));
    if (rows.length < PAGE) break;
  }
  return answer({ designs });
}

/** Keeps one, or with no body takes it away. The database holds it to this person. */
export async function POST(request: Request, { params }: Props) {
  const mine = await designsOf((await params).slug);
  if (!mine?.canWrite) return missing();
  if (!request.headers.get("content-type")?.startsWith("application/json"))
    return answer({ error: "Not understood" }, 415);
  const text = await request.text();
  let asked: Asked = null;
  try {
    if (text.length <= 8000) asked = JSON.parse(text) as Asked;
  } catch {
    // Said below.
  }
  const body = asked?.body ?? null;
  if (
    typeof asked?.id !== "string" ||
    !DOC.test(asked.id) ||
    (body !== null && (typeof body !== "object" || Array.isArray(body)))
  )
    return answer({ error: "Not understood" }, 400);
  const supabase = await createClient();
  const { error } = await supabase.rpc("keep_social_studio_doc", {
    p_tenant_id: mine.tenantId,
    p_list: "designs",
    p_doc: asked.id,
    p_body: body,
  });
  return error ? answer({ error: "Not kept" }, 409) : answer({ ok: true });
}
