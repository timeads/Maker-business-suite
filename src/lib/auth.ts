import { cache } from "react";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

/** Who is signed in: all the app ever reads of them. */
export type SignedInUser = { id: string; email: string | undefined };

/**
 * The signed-in user, from the session's token. Its signature is checked here
 * against the project's published signing key (cached), so no page waits on a
 * round trip to Supabase Auth just to learn who is asking. The database checks
 * the same token on every read. Null when signed out.
 */
export const getUser = cache(async (): Promise<SignedInUser | null> => {
  const supabase = await createClient();
  const { data, error } = await supabase.auth.getClaims();
  const claims = data?.claims;
  if (error || !claims?.sub || claims.role !== "authenticated") return null;
  return { id: claims.sub, email: typeof claims.email === "string" ? claims.email : undefined };
});

export async function requireUser(next?: string) {
  const user = await getUser();
  if (!user) {
    redirect(next ? `/login?next=${encodeURIComponent(next)}` : "/login");
  }
  return user;
}
