import {
  createClient,
  isAuthRetryableFetchError,
  type SupabaseClient,
} from "@supabase/supabase-js";
import { keepDesigns, type DesignDoc, type DesignKeeper } from "./design-keeper";

/**
 * Unwell, the studio's own site, and its public key (the one its page carries: it opens nothing
 * alone). A person who has an account there can sign in to it from the studio here, and My designs
 * is then that account's, the same in both places. The session stays in this browser, in this
 * page; our server never sees it, and the studio's own page still talks to nobody.
 */
const UNWELL_URL = "https://bixdyzhtxqkmwgpdwymi.supabase.co";
const UNWELL_KEY = "sb_publishable_xJ-Ov8oY_tDAXP3kOAKwtw_iyXq6bmX";
const LIST = "designs";
const PAGE = 500;

type Known = { id: string; email: string };

/** What the studio's My designs panel is handed as `link` (`render/studio/designs/panel.js`). */
export type UnwellLink = {
  email?: string;
  lapsed?: string;
  earlier?: DesignKeeper;
  ask: (email: string) => Promise<void>;
  enter: (email: string, code: string) => Promise<void>;
  leave: () => Promise<void>;
};

/** One per person in a workspace, so nobody else who signs in here is connected by it. */
export function unwellClient(who: string): SupabaseClient {
  return createClient(UNWELL_URL, UNWELL_KEY, {
    auth: {
      storageKey: `unwell-account-${who}`,
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: false,
    },
  });
}

/** What went wrong, in words for a person. */
export function plainTrouble(message: string): string {
  if (/no account|saving new user|not authorized|signups? not allowed|not found/i.test(message))
    return "That address doesn't have an Unwell account.";
  if (/rate|seconds|too many/i.test(message))
    return "Too many tries. Wait a few minutes, then ask again.";
  if (/expired|invalid|token/i.test(message))
    return "That code isn't right, or it's too old. Ask for a new one.";
  return "That didn't work. Check your connection, then try again.";
}

function done<T>({ data, error }: { data: T; error: { message: string } | null }): T {
  if (error) throw new Error(error.message);
  return data;
}

/** A person's designs in their Unwell account, as its own site keeps them (`account/account.js`). */
export function unwellDesigns(sb: SupabaseClient, me: string): DesignKeeper {
  /*
   * Signed out, the account answers with an empty list rather than an error, and the studio takes
   * an empty list to mean they were all removed. So nothing counts unless this person is signed
   * in both before and after.
   */
  const still = async () => {
    const { data, error } = await sb.auth.getSession();
    if (error || data.session?.user.id !== me) throw new Error("signed out of Unwell");
  };
  const files = () => sb.storage.from("designs");
  return keepDesigns({
    who: me,
    rest: 5_000,
    read: async () => {
      const all: DesignDoc[] = [];
      for (let from = 0; ; from += PAGE) {
        await still();
        const rows = done(
          await sb
            .from("items")
            .select("id, data")
            .eq("user_id", me)
            .eq("list", LIST)
            .order("id")
            .range(from, from + PAGE - 1),
        ) as DesignDoc[];
        all.push(...rows.map((row) => ({ id: row.id, data: row.data })));
        if (rows.length < PAGE) break;
      }
      await still();
      return all;
    },
    write: async (id, body) => {
      await still();
      if (body) {
        done(
          await sb.from("items").upsert({
            user_id: me,
            list: LIST,
            id,
            // A plain copy: what the studio hands over belongs to its own window.
            data: JSON.parse(JSON.stringify(body)),
            updated_at: new Date().toISOString(),
          }),
        );
      } else {
        done(await sb.from("items").delete().eq("user_id", me).eq("list", LIST).eq("id", id));
      }
    },
    send: async (name, file) => {
      await still();
      const type = file.type || "image/jpeg";
      done(
        await files().upload(`${me}/${name}`, new Blob([file], { type }), {
          upsert: true,
          contentType: type,
          cacheControl: "31536000",
        }),
      );
    },
    get: async (name) => {
      await still();
      const file = done(await files().download(`${me}/${name}`));
      if (!file) throw new Error("no file");
      return file;
    },
    bin: async (names) => {
      await still();
      done(await files().remove(names.map((name) => `${me}/${name}`)));
    },
  });
}

/**
 * Whose designs the studio opens with, and what its panel can do about it. `own` is what this
 * workspace keeps for the person: used until they connect, and offered to their account after.
 * `reopen` opens the studio again, which is how it changes from one to the other.
 */
export async function openDesigns(
  who: string,
  own: DesignKeeper,
  reopen: () => void,
  sb: SupabaseClient = unwellClient(who),
): Promise<{ designs: DesignKeeper; account: UnwellLink; stop: () => void }> {
  const note = `unwell-link-${who}`;
  let known: Known | null = null;
  try {
    const kept = JSON.parse(localStorage.getItem(note) ?? "null") as Known | null;
    if (typeof kept?.id === "string" && typeof kept.email === "string") known = kept;
  } catch {
    // Not connected, as far as this browser remembers.
  }
  const go = async (asked: Promise<{ error: { message: string } | null }>) => {
    const { error } = await asked.catch(() => ({ error: { message: "" } }));
    if (error) throw new Error(plainTrouble(error.message));
  };
  const account: UnwellLink = {
    ask: (email) => go(sb.auth.signInWithOtp({ email, options: { shouldCreateUser: false } })),
    enter: async (email, token) => {
      await go(sb.auth.verifyOtp({ email, token, type: "email" }));
      const { data } = await sb.auth.getSession();
      if (!data.session) throw new Error(plainTrouble(""));
      const { id, email: address } = data.session.user;
      localStorage.setItem(note, JSON.stringify({ id, email: address ?? email }));
      reopen();
    },
    leave: async () => {
      await go(sb.auth.signOut({ scope: "local" }));
      localStorage.removeItem(note);
      reopen();
    },
  };
  let designs = own;
  if (known) {
    designs = unwellDesigns(sb, known.id);
    // Slow, or out of reach just now, is still connected; signed out needs them to sign in again.
    const found = await Promise.race([
      sb.auth.getSession(),
      new Promise<null>((slow) => setTimeout(() => slow(null), 4_000)),
    ]);
    if (
      !found ||
      found.data.session?.user.id === known.id ||
      (found.error && isAuthRetryableFetchError(found.error))
    ) {
      account.email = known.email;
      account.earlier = own;
    } else account.lapsed = known.email;
  }
  return {
    designs,
    account,
    stop: () => {
      own.stop();
      designs.stop();
      void sb.auth.stopAutoRefresh();
    },
  };
}
