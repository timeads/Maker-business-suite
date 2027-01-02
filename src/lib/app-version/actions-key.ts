import { createHmac } from "node:crypto";

/**
 * The key Next names and seals server actions with (32 bytes, base64), the same for every build
 * of one environment: made from a secret only that environment has, and never the secret itself.
 * With no such secret (a laptop, the checks) there is none, and Next makes its own per build.
 */
export function actionsKey(env: Record<string, string | undefined>): string | null {
  const secret = env.SUPABASE_SECRET_KEY;
  return secret
    ? createHmac("sha256", secret).update("maker-business-suite: server actions").digest("base64")
    : null;
}
