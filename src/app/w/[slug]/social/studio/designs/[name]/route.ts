import {
  DESIGNS_BUCKET,
  DESIGN_HEADERS,
  DESIGN_MOST_BYTES,
  designPath,
  designType,
} from "@/lib/social/studio-designs";
import { getAdminClient } from "@/lib/supabase/admin";
import { designsOf, missing } from "../who";

type Props = { params: Promise<{ slug: string; name: string }> };

/** Where this one is, for whoever is asking: only ever under their own workspace and themselves. */
async function find(params: Props["params"], toWrite: boolean) {
  const { slug, name } = await params;
  const mine = await designsOf(slug);
  if (!mine || (toWrite && !mine.canWrite) || !process.env.SUPABASE_SECRET_KEY) return null;
  return designPath(mine.tenantId, mine.userId, name);
}

export async function GET(_request: Request, { params }: Props) {
  const path = await find(params, false);
  if (!path) return missing();
  const { data, error } = await getAdminClient().storage.from(DESIGNS_BUCKET).download(path);
  if (error || !data) return missing();
  return new Response(data.stream(), {
    headers: { ...DESIGN_HEADERS, "content-length": String(data.size) },
  });
}

export async function PUT(request: Request, { params }: Props) {
  const path = await find(params, true);
  if (!path) return missing();
  const tooBig = () => new Response("Too big", { status: 413 });
  if (Number(request.headers.get("content-length")) > DESIGN_MOST_BYTES) return tooBig();
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.byteLength > DESIGN_MOST_BYTES) return tooBig();
  const type = designType(bytes);
  if (!type) return new Response("Not a picture", { status: 415 });
  const { error } = await getAdminClient()
    .storage.from(DESIGNS_BUCKET)
    .upload(path, bytes, { contentType: type, upsert: true, cacheControl: "0" });
  return new Response(null, { status: error ? 502 : 204 });
}
