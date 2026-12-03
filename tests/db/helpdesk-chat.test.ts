import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { asAnon, asService, asUser, createTestDb, createUser } from "./harness";

/**
 * Website chat in the database:
 *   - a chat is a conversation in the inbox, with a person known by their email;
 *   - the page reaches it only with its secret; the team never reads the secret;
 *   - the worker files a step only if the shopper hasn't written since;
 *   - a person answers while the shopper is here; otherwise it goes by email;
 *   - moving to email queues the transcript once; a quiet chat ends;
 *   - nobody but the worker and the page's server runs the public steps, and
 *     no workspace sees another's chats.
 */
type User = { id: string; email: string };
let db: PGlite;
let alice: User;
let bob: User;
let amy: User; // a member (not an owner or admin) of A
let tenantA: string;
let tenantB: string;
const SECRET = "a".repeat(64);
const OTHER = "b".repeat(64);

const q = <T>(who: User, sql: string, params: unknown[] = []) =>
  asUser(db, who, async (tx) => (await tx.query<T>(sql, params)).rows);
const service = <T>(sql: string, params: unknown[] = []) =>
  asService(db, async (tx) => (await tx.query<T>(sql, params)).rows);
const fails = async (run: Promise<unknown>, pattern: RegExp) =>
  expect(run.then(() => "ok").catch((err: Error) => err.message)).resolves.toMatch(pattern);

type Line = { seq: number; from: string; name: string | null; text: string };
const start = async (tenant: string, text = "Hi, is the AK5 in stock?") =>
  (
    await service<{ r: { id: string; ticket_id: string; messages: Line[] } }>(
      "select public.chat_start($1, $2, $3, $4, $5, $6) as r",
      [tenant, SECRET, "Sam@Example.com ", "Sam Doe", text, "https://shop.example.com/x"],
    )
  )[0].r;
const says = (tenant: string, chat: string, text: string, secret = SECRET) =>
  service<{ r: { messages: Line[] } }>("select public.chat_shopper_says($1, $2, $3, $4, 0) as r", [
    tenant,
    chat,
    secret,
    text,
  ]);
const poll = async (tenant: string, chat: string, after = 0) =>
  (
    await service<{ r: { state: string; teamTyping: boolean; messages: Line[] } }>(
      "select public.chat_poll($1, $2, $3, $4) as r",
      [tenant, chat, SECRET, after],
    )
  )[0].r;
const claim = () =>
  service<{ id: string; through_line: number; state: string }>(
    "select * from public.claim_chat_steps(10)",
  );
const step = async (
  chat: string,
  through: number,
  kind: string,
  text: string | null,
  handoff = false,
) =>
  (
    await service<{ r: string }>("select public.file_chat_step($1, $2, $3, $4, $5, $6) as r", [
      chat,
      through,
      kind,
      text,
      handoff,
      "Thanks! Someone will be with you in a moment.",
    ])
  )[0].r;

beforeAll(async () => {
  db = await createTestDb();
  alice = { id: await createUser(db, "alice@a.test"), email: "alice@a.test" };
  bob = { id: await createUser(db, "bob@b.test"), email: "bob@b.test" };
  const tenantFor = async (owner: User, name: string) =>
    (
      await q<{ id: string }>(owner, "select id from public.create_tenant($1, 'UTC', 'USD')", [
        name,
      ])
    )[0].id;
  tenantA = await tenantFor(alice, "Chat A");
  tenantB = await tenantFor(bob, "Chat B");
  amy = { id: await createUser(db, "amy@a.test"), email: "amy@a.test" };
  await db.query(
    "insert into public.memberships (tenant_id, user_id, role) values ($1, $2, 'member')",
    [tenantA, amy.id],
  );
});

describe("website chat", () => {
  it("starts a conversation in the inbox with a person known by their email", async () => {
    const chat = await start(tenantA);
    expect(chat.messages).toEqual([
      expect.objectContaining({ from: "shopper", text: "Hi, is the AK5 in stock?" }),
    ]);
    const [ticket] = await q<{ channel: string; subject: string; known_email: string }>(
      alice,
      `select t.channel, t.subject, c.known_email from public.tickets t
       join public.contacts c on c.id = t.contact_id where t.id = $1`,
      [chat.ticket_id],
    );
    expect(ticket).toEqual({
      channel: "chat",
      subject: "Chat: Hi, is the AK5 in stock?",
      known_email: "sam@example.com",
    });
    const [message] = await q<{ direction: string; from_email: string }>(
      alice,
      "select direction, from_email from public.messages where ticket_id = $1",
      [chat.ticket_id],
    );
    expect(message).toEqual({ direction: "inbound", from_email: "sam@example.com" });
    // The team never reads the secret's hash.
    await fails(q(alice, "select secret_hash from public.chats"), /permission denied/);
    // Another workspace sees nothing of it.
    expect(await q(bob, "select 1 from public.chats")).toHaveLength(0);
    expect(await q(bob, "select 1 from public.chat_lines")).toHaveLength(0);
  });

  it("answers the page only with its secret", async () => {
    const chat = await start(tenantA);
    await fails(says(tenantA, chat.id, "Hello?", OTHER), /Chat not found/);
    await fails(says(tenantB, chat.id, "Hello?"), /Chat not found/);
    await fails(
      service("select public.chat_poll($1, $2, $3, 0)", [tenantA, chat.id, OTHER]),
      /Chat not found/,
    );
  });

  it("files the worker's step only if the shopper hasn't written since", async () => {
    const chat = await start(tenantA, "Do you ship to Canada?");
    const mine = (await claim()).filter((c) => c.id === chat.id);
    expect(mine).toHaveLength(1);
    // Claimed: not handed out again straight away.
    expect((await claim()).filter((c) => c.id === chat.id)).toHaveLength(0);

    await says(tenantA, chat.id, "And how long does it take?");
    expect(await step(chat.id, mine[0].through_line, "ai_answer", "Yes, we do!")).toBe("stale");

    const [again] = (await claim()).filter((c) => c.id === chat.id);
    expect(await step(chat.id, again.through_line, "ai_answer", "Yes, 5 to 8 days.")).toBe("filed");
    const page = await poll(tenantA, chat.id);
    expect(page.messages.map((m) => [m.from, m.text])).toEqual([
      ["shopper", "Do you ship to Canada?"],
      ["shopper", "And how long does it take?"],
      ["ai", "Yes, 5 to 8 days."],
    ]);
    const [ai] = await q<{ automatic: boolean; from_name: string }>(
      alice,
      "select automatic, from_name from public.messages where ticket_id = $1 and direction = 'outbound'",
      [chat.ticket_id],
    );
    expect(ai).toEqual({ automatic: true, from_name: "AI assistant" });
    // Nothing new to answer.
    expect((await claim()).filter((c) => c.id === chat.id)).toHaveLength(0);
  });

  it("keeps Claude's draft for the team and tells the shopper someone is coming", async () => {
    const chat = await start(tenantA, "My gun stopped cutting");
    const [mine] = (await claim()).filter((c) => c.id === chat.id);
    expect(await step(chat.id, mine.through_line, "ai_draft", "Try cleaning the scissors.")).toBe(
      "filed",
    );
    const [row] = await q<{ state: string; ai_draft: string }>(
      alice,
      "select state, ai_draft from public.chats where id = $1",
      [chat.id],
    );
    expect(row).toEqual({ state: "waiting", ai_draft: "Try cleaning the scissors." });
    const page = await poll(tenantA, chat.id);
    expect(page.messages.at(-1)).toMatchObject({ from: "system" });
    // Nothing the shopper didn't write and nobody sent reached the inbox.
    expect(
      await q(
        alice,
        "select 1 from public.messages where ticket_id = $1 and direction = 'outbound'",
        [chat.ticket_id],
      ),
    ).toHaveLength(0);
  });

  it("lets a person answer while the shopper is here, and says when they've gone", async () => {
    const chat = await start(tenantA, "Hello");
    expect(
      (
        await q<{ r: string }>(alice, "select public.post_chat_reply($1, $2, $3) as r", [
          chat.ticket_id,
          "Hi Sam, I'm here",
          "Alice Smith",
        ])
      )[0].r,
    ).toBe("sent");
    const page = await poll(tenantA, chat.id);
    expect(page.messages.at(-1)).toMatchObject({
      from: "team",
      name: "Alice",
      text: "Hi Sam, I'm here",
    });
    const [ticket] = await q<{ status: string; first_reply_at: string | null }>(
      alice,
      "select status, first_reply_at from public.tickets where id = $1",
      [chat.ticket_id],
    );
    expect(ticket.status).toBe("pending");
    expect(ticket.first_reply_at).not.toBeNull();

    await db.query(
      "update public.chats set visitor_seen_at = now() - interval '5 minutes' where id = $1",
      [chat.id],
    );
    expect(
      (
        await q<{ r: string }>(alice, "select public.post_chat_reply($1, $2, $3) as r", [
          chat.ticket_id,
          "Still there?",
          "Alice",
        ])
      )[0].r,
    ).toBe("gone");
    // Bob isn't on this workspace.
    await fails(
      q(bob, "select public.post_chat_reply($1, 'x', 'Bob')", [chat.ticket_id]),
      /not found/i,
    );
  });

  it("moves to email once, queueing the transcript, and the chat is over for the page", async () => {
    const chat = await start(tenantA, "Anyone?");
    const payload = { kind: "reply", to: ["sam@example.com"], doc: [] };
    const move = () =>
      service<{ r: boolean }>("select public.move_chat_to_email($1, $2, '{}', $3) as r", [
        chat.id,
        JSON.stringify(payload),
        "We've moved this to email.",
      ]);
    expect((await move())[0].r).toBe(true);
    expect((await move())[0].r).toBe(false);
    const queued = await db.query<{ automatic: boolean; author_id: string | null }>(
      "select automatic, author_id from private.outbound_queue q join public.chats c on c.ticket_id = q.ticket_id where c.id = $1",
      [chat.id],
    );
    expect(queued.rows).toEqual([{ automatic: true, author_id: null }]);
    expect((await poll(tenantA, chat.id)).state).toBe("email");
    await fails(says(tenantA, chat.id, "Hello?"), /ended/);
  });

  it("ends a quiet chat and closes one Claude answered", async () => {
    const chat = await start(tenantA, "Thanks!");
    expect(
      (
        await service<{ r: boolean }>("select public.end_chat($1, true, 'Chat ended.') as r", [
          chat.id,
        ])
      )[0].r,
    ).toBe(true);
    const [ticket] = await q<{ status: string }>(
      alice,
      "select status from public.tickets where id = $1",
      [chat.ticket_id],
    );
    expect(ticket.status).toBe("closed");
    const list = await service<{ id: string }>("select id from public.chat_sweep_list(100)");
    expect(list.map((c) => c.id)).not.toContain(chat.id);
  });

  it("refuses a bad email or an empty message", async () => {
    await fails(
      service("select public.chat_start($1, $2, 'not-an-email', null, 'hi', null)", [
        tenantA,
        SECRET,
      ]),
      /email address/,
    );
    await fails(
      service("select public.chat_start($1, $2, 'a@b.co', null, '  ', null)", [tenantA, SECRET]),
      /Write a message/,
    );
  });

  it("is run only by the app's server and the worker", async () => {
    await fails(
      q(alice, "select public.chat_start($1, $2, 'a@b.co', null, 'hi', null)", [tenantA, SECRET]),
      /permission denied/,
    );
    await fails(q(alice, "select * from public.claim_chat_steps(1)"), /permission denied/);
    await fails(
      asAnon(db, (tx) =>
        tx.query("select public.chat_start($1, $2, 'a@b.co', null, 'hi', null)", [tenantA, SECRET]),
      ),
      /permission denied/,
    );
    await fails(
      q(
        alice,
        "insert into public.chat_lines (tenant_id, chat_id, who, body) values ($1, gen_random_uuid(), 'team', 'x')",
        [tenantA],
      ),
      /permission denied/,
    );
  });

  describe("customers signed in on the shop", () => {
    const secretOf = async (who: User, tenant: string) =>
      (
        await q<{ secret: string; made_at: string }>(
          who,
          "select * from public.chat_identity_secret($1)",
          [tenant],
        )
      )[0] ?? null;
    const keyFor = async (tenant: string) =>
      (await service<{ k: string | null }>("select public.chat_identity_key($1) as k", [tenant]))[0]
        .k;
    const vouch = async (tenant: string, chat: string, email: string, secret = SECRET) =>
      (
        await service<{ r: boolean }>(
          "select public.note_chat_verified_email($1, $2, $3, $4) as r",
          [tenant, chat, secret, email],
        )
      )[0].r;

    it("keeps one secret per workspace in Vault, made and seen by owners and admins only", async () => {
      expect(await secretOf(alice, tenantA)).toBeNull();
      expect(await keyFor(tenantA)).toBeNull();
      await q(alice, "select public.rotate_chat_identity_secret($1)", [tenantA]);
      const first = await secretOf(alice, tenantA);
      expect(first?.secret).toMatch(/^[0-9a-f]{64}$/);
      expect(await keyFor(tenantA)).toBe(first?.secret);
      // A new one replaces it, and the old one is gone.
      await q(alice, "select public.rotate_chat_identity_secret($1)", [tenantA]);
      const second = await secretOf(alice, tenantA);
      expect(second?.secret).toMatch(/^[0-9a-f]{64}$/);
      expect(second?.secret).not.toBe(first?.secret);
      expect(await keyFor(tenantA)).toBe(second?.secret);
      const [{ n }] = (
        await db.query<{ n: number }>(
          "select count(*)::int as n from vault.secrets where name = 'chat_identity:' || $1",
          [tenantA],
        )
      ).rows;
      expect(n).toBe(1);

      // A member can neither see nor make it.
      await fails(secretOf(amy, tenantA), /owners and admins/);
      await fails(
        q(amy, "select public.rotate_chat_identity_secret($1)", [tenantA]),
        /owners and admins/,
      );
      // Another workspace's owner can't reach it, and has their own.
      await fails(secretOf(bob, tenantA), /owners and admins/);
      await fails(
        q(bob, "select public.rotate_chat_identity_secret($1)", [tenantA]),
        /owners and admins/,
      );
      expect(await keyFor(tenantB)).toBeNull();
      // Nobody signed in reads the key or the table behind it.
      await fails(q(alice, "select public.chat_identity_key($1)", [tenantA]), /permission denied/);
      await fails(
        asAnon(db, (tx) => tx.query("select public.chat_identity_secret($1)", [tenantA])),
        /permission denied/,
      );
      await fails(q(alice, "select * from private.chat_identity_keys"), /permission denied/);
      await fails(q(alice, "select * from vault.secrets"), /permission denied/);
    });

    it("writes down the vouched-for email only for the chat's own email and its secret", async () => {
      const chat = await start(tenantA, "Where is my order?");
      // Another email, another secret, another workspace: nothing.
      expect(await vouch(tenantA, chat.id, "pat@example.com")).toBe(false);
      await fails(vouch(tenantA, chat.id, "sam@example.com", OTHER), /Chat not found/);
      await fails(vouch(tenantB, chat.id, "sam@example.com"), /Chat not found/);
      const before = await q<{ verified_email: string | null }>(
        alice,
        "select verified_email from public.chats where id = $1",
        [chat.id],
      );
      expect(before).toEqual([{ verified_email: null }]);

      expect(await vouch(tenantA, chat.id, " Sam@Example.com")).toBe(true);
      const [row] = await q<{ verified_email: string; verified_at: string | null }>(
        alice,
        "select verified_email, verified_at from public.chats where id = $1",
        [chat.id],
      );
      expect(row.verified_email).toBe("sam@example.com");
      expect(row.verified_at).not.toBeNull();
      // Another workspace sees none of it.
      expect(await q(bob, "select verified_email from public.chats")).toHaveLength(0);
      // Only the app's server writes it.
      await fails(
        q(alice, "select public.note_chat_verified_email($1, $2, $3, 'sam@example.com')", [
          tenantA,
          chat.id,
          SECRET,
        ]),
        /permission denied/,
      );
      await fails(
        q(alice, "update public.chats set verified_email = 'x@y.co' where id = $1", [chat.id]),
        /permission denied/,
      );
    });
  });
});
