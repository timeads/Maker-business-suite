-- Website chat: a chat bubble on the business's own site (public/chat-widget.js).
--
-- Each chat is a conversation in the inbox (tickets.channel = 'chat') with a
-- person (contacts.channel = 'chat', known by the email they gave, kept as
-- `external_id` and as `known_email` so the shop's orders can be found).
-- What the shopper sees is `chat_lines`, a numbered list the page asks for
-- every few seconds; the inbox reads `messages` as for every channel.
--
-- The page holds the chat's id and a secret; only the secret's hash is kept
-- (`chats.secret_hash`, never readable by the team's browsers). Every public
-- step is a service-role function naming the workspace, called by the app's
-- server after it checked the workspace and its rate limit.
--
-- Who answers is the `helpdesk` / `chat` setting (`lib/helpdesk/chat`): the
-- worker claims each chat the shopper wrote in, and files what happens next
-- through `file_chat_step`: Claude's answer (only with "AI answers", an
-- exception the owner approved), Claude's draft for the team, or "a person is
-- coming". A chat nobody picks up, or one left with a question, moves to
-- email: the transcript goes through the outbox (`move_chat_to_email`), and
-- the shopper's replies come back into the same conversation by its reply key.

alter table public.tickets drop constraint tickets_channel_check;
alter table public.tickets add constraint tickets_channel_check
  check (channel in ('email', 'instagram', 'facebook', 'chat'));
alter table public.contacts drop constraint contacts_channel_check;
alter table public.contacts add constraint contacts_channel_check
  check (channel in ('email', 'instagram', 'facebook', 'chat'));

create table public.chats (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  ticket_id uuid not null unique references public.tickets (id) on delete cascade,
  secret_hash text not null check (secret_hash ~ '^[0-9a-f]{64}$'),
  state text not null default 'ai' check (state in ('ai', 'waiting', 'agent', 'email', 'ended')),
  email text not null check (char_length(email) between 3 and 254 and email = lower(email)),
  name text check (name is null or char_length(name) <= 80),
  page_url text check (page_url is null or char_length(page_url) <= 500),
  waiting_since timestamptz,
  visitor_seen_at timestamptz not null default now(),
  team_typing_at timestamptz,
  visitor_typing_at timestamptz,
  ai_replies int not null default 0 check (ai_replies >= 0),
  -- Claude's suggested reply for the team ("Claude drafts"); cleared once someone answers.
  ai_draft text check (ai_draft is null or char_length(ai_draft) <= 4000),
  -- The last shopper line the worker has dealt with.
  answered_line bigint not null default 0,
  claimed_at timestamptz,
  ended_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index chats_open_idx on public.chats (state, updated_at) where state in ('ai', 'waiting', 'agent');
create index chats_tenant_idx on public.chats (tenant_id, created_at desc);

create table public.chat_lines (
  id bigint generated always as identity primary key,
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  chat_id uuid not null references public.chats (id) on delete cascade,
  who text not null check (who in ('shopper', 'team', 'ai', 'notice')),
  name text check (name is null or char_length(name) <= 80),
  body text not null check (char_length(body) between 1 and 4000),
  created_at timestamptz not null default now()
);
create index chat_lines_chat_idx on public.chat_lines (chat_id, id);

alter table public.chats enable row level security;
alter table public.chat_lines enable row level security;
revoke all on public.chats from public, anon, authenticated, service_role;
revoke all on public.chat_lines from public, anon, authenticated, service_role;
-- Everything but the secret's hash.
grant select (id, tenant_id, ticket_id, state, email, name, page_url, waiting_since,
              visitor_seen_at, team_typing_at, visitor_typing_at, ai_replies, ai_draft,
              ended_at, created_at, updated_at)
  on public.chats to authenticated;
grant select on public.chats to service_role;
grant select on public.chat_lines to authenticated, service_role;

create policy "members read their chats" on public.chats for select to authenticated
  using (tenant_id in (select private.user_tenant_ids()));
create policy "only people with the tool read it" on public.chats as restrictive
  for select to authenticated
  using (tenant_id in (select private.tool_tenant_ids(array['helpdesk']::text[])));
create trigger tool_write_guard before insert or update or delete on public.chats
  for each row execute function private.tool_write_guard('helpdesk');

create policy "members read their chat_lines" on public.chat_lines for select to authenticated
  using (tenant_id in (select private.user_tenant_ids()));
create policy "only people with the tool read it" on public.chat_lines as restrictive
  for select to authenticated
  using (tenant_id in (select private.tool_tenant_ids(array['helpdesk']::text[])));
create trigger tool_write_guard before insert or update or delete on public.chat_lines
  for each row execute function private.tool_write_guard('helpdesk');

-- A line the shopper sees, and the message the inbox shows (notices are lines only).
create function private.chat_say(
  p_chat public.chats, p_who text, p_name text, p_body text, p_author uuid)
returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_line bigint;
  v_body text := left(btrim(p_body), 4000);
begin
  insert into public.chat_lines (tenant_id, chat_id, who, name, body)
  values (p_chat.tenant_id, p_chat.id, p_who, left(p_name, 80), v_body)
  returning id into v_line;
  if p_who <> 'notice' then
    insert into public.messages
      (tenant_id, ticket_id, direction, from_email, from_name, body, kind, sent_at, author_id, automatic)
    values (p_chat.tenant_id, p_chat.ticket_id,
            case when p_who = 'shopper' then 'inbound' else 'outbound' end,
            case when p_who = 'shopper' then p_chat.email end,
            case when p_who = 'shopper' then p_chat.name
                 when p_who = 'ai' then 'AI assistant' else left(p_name, 80) end,
            v_body, 'reply', now(),
            case when p_who = 'team' then p_author end,
            p_who = 'ai');
    update public.tickets t set last_message_at = now() where t.id = p_chat.ticket_id;
  end if;
  update public.chats c set updated_at = now() where c.id = p_chat.id;
  return v_line;
end;
$$;
revoke all on function private.chat_say(public.chats, text, text, text, uuid) from public;

-- The chat a page holds, checked against its secret.
create function private.chat_for_page(p_tenant_id uuid, p_chat_id uuid, p_secret_hash text)
returns public.chats
language plpgsql security definer set search_path = ''
as $$
declare
  v_chat public.chats;
begin
  select * into v_chat from public.chats c
  where c.id = p_chat_id and c.tenant_id = p_tenant_id and c.secret_hash = p_secret_hash
  for update;
  if not found then
    raise exception 'Chat not found' using errcode = 'P0002';
  end if;
  return v_chat;
end;
$$;
revoke all on function private.chat_for_page(uuid, uuid, text) from public;

create function private.chat_page_lines(p_chat_id uuid, p_after bigint)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'seq', l.id, 'from', case when l.who = 'notice' then 'system' else l.who end,
           'name', case when l.who = 'team' then split_part(coalesce(l.name, ''), ' ', 1) end,
           'text', l.body, 'at', l.created_at) order by l.id), '[]'::jsonb)
  from (select * from public.chat_lines x
        where x.chat_id = p_chat_id and x.id > coalesce(p_after, 0)
        order by x.id limit 200) l;
$$;
revoke all on function private.chat_page_lines(uuid, bigint) from public;

-- A new chat from the bubble: the person, the conversation, the first words.
create function public.chat_start(
  p_tenant_id uuid, p_secret_hash text, p_email text, p_name text, p_text text, p_page text)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_email text := lower(btrim(p_email));
  v_name text := nullif(left(btrim(coalesce(p_name, '')), 80), '');
  v_text text := btrim(coalesce(p_text, ''));
  v_first text;
  v_contact uuid;
  v_ticket uuid;
  v_chat public.chats;
begin
  if v_email !~ '^[^@\s<>]+@[^@\s<>]+\.[^@\s<>]{2,}$' or char_length(v_email) > 254 then
    raise exception 'Please give an email address we can reply to' using errcode = '22023';
  end if;
  if v_text = '' or char_length(v_text) > 4000 then
    raise exception 'Write a message first' using errcode = '22023';
  end if;
  if p_secret_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'Bad chat secret' using errcode = '22023';
  end if;
  perform 1 from public.tenants where id = p_tenant_id for update;

  insert into public.contacts (tenant_id, channel, external_id, known_email, name)
  values (p_tenant_id, 'chat', v_email, v_email, v_name)
  on conflict (tenant_id, channel, external_id) where external_id is not null
  do update set name = coalesce(excluded.name, public.contacts.name)
  returning id into v_contact;

  v_first := split_part(v_text, E'\n', 1);
  insert into public.tickets (tenant_id, number, contact_id, subject, reply_key, channel)
  values (p_tenant_id,
          coalesce((select max(t.number) from public.tickets t where t.tenant_id = p_tenant_id), 0) + 1,
          v_contact,
          'Chat: ' || case when char_length(v_first) > 70 then left(v_first, 67) || '…' else v_first end,
          replace(gen_random_uuid()::text, '-', ''),
          'chat')
  returning id into v_ticket;

  insert into public.chats (tenant_id, ticket_id, secret_hash, email, name, page_url)
  values (p_tenant_id, v_ticket, p_secret_hash, v_email, v_name, left(p_page, 500))
  returning * into v_chat;
  perform private.chat_say(v_chat, 'shopper', v_name, v_text, null);
  return jsonb_build_object('id', v_chat.id, 'ticket_id', v_ticket,
                            'messages', private.chat_page_lines(v_chat.id, 0));
end;
$$;

-- The shopper writes again. A chat that moved to email or ended is over: the
-- page starts a new one.
create function public.chat_shopper_says(
  p_tenant_id uuid, p_chat_id uuid, p_secret_hash text, p_text text, p_after bigint)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_chat public.chats := private.chat_for_page(p_tenant_id, p_chat_id, p_secret_hash);
  v_text text := btrim(coalesce(p_text, ''));
begin
  if v_text = '' or char_length(v_text) > 4000 then
    raise exception 'Write a message first' using errcode = '22023';
  end if;
  if v_chat.state in ('email', 'ended') then
    raise exception 'This chat has ended' using errcode = '55000';
  end if;
  if (select count(*) from public.chat_lines l
      where l.chat_id = v_chat.id and l.who = 'shopper' and l.created_at > now() - interval '1 minute') >= 15 then
    raise exception 'Slow down a little, please' using errcode = '54000';
  end if;
  update public.chats c set visitor_seen_at = now(), visitor_typing_at = null
  where c.id = v_chat.id;
  perform private.chat_say(v_chat, 'shopper', v_chat.name, v_text, null);
  -- A conversation closed or snoozed since is open again.
  update public.tickets t set status = 'open', snoozed_until = null, closed_at = null
  where t.id = v_chat.ticket_id and t.status <> 'open' and t.shelf is null;
  return jsonb_build_object('messages', private.chat_page_lines(v_chat.id, p_after));
end;
$$;

-- The page asking what's new. It also says the shopper is still here.
create function public.chat_poll(
  p_tenant_id uuid, p_chat_id uuid, p_secret_hash text, p_after bigint, p_typing boolean default false)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_chat public.chats := private.chat_for_page(p_tenant_id, p_chat_id, p_secret_hash);
begin
  update public.chats c
  set visitor_seen_at = now(),
      visitor_typing_at = case when p_typing then now() else c.visitor_typing_at end
  where c.id = v_chat.id;
  return jsonb_build_object(
    'state', v_chat.state,
    'teamTyping', coalesce(v_chat.team_typing_at > now() - interval '8 seconds', false),
    'messages', private.chat_page_lines(v_chat.id, p_after));
end;
$$;

-- The worker's turn: chats the shopper wrote in since it last looked.
create function public.claim_chat_steps(p_limit int)
returns table (id uuid, tenant_id uuid, ticket_id uuid, state text, through_line bigint,
               ai_replies int, email text, name text, page_url text)
language plpgsql security definer set search_path = ''
as $$
begin
  return query
  update public.chats c
  set claimed_at = now()
  from (
    select x.id, (select max(l.id) from public.chat_lines l
                  where l.chat_id = x.id and l.who = 'shopper') as through
    from public.chats x
    where x.state in ('ai', 'waiting')
      and (x.claimed_at is null or x.claimed_at < now() - interval '2 minutes')
      and exists (select 1 from public.chat_lines l
                  where l.chat_id = x.id and l.who = 'shopper' and l.id > x.answered_line)
    order by x.updated_at
    limit greatest(1, least(coalesce(p_limit, 5), 20))
    for update of x skip locked
  ) due
  where c.id = due.id
  returning c.id, c.tenant_id, c.ticket_id, c.state, due.through, c.ai_replies, c.email, c.name,
            c.page_url;
end;
$$;

-- What the worker decided, filed only if the shopper hasn't written again
-- since (then the next claim answers both). Steps:
--   ai_answer: Claude's words to the shopper (only with "AI answers");
--   ai_draft: Claude's suggestion for the team; the shopper is told a person is coming;
--   person: the shopper is told a person is coming.
-- p_handoff: after an answer, the chat waits for a person.
create function public.file_chat_step(
  p_chat_id uuid, p_through bigint, p_step text, p_text text, p_handoff boolean,
  p_notice text)
returns text
language plpgsql security definer set search_path = ''
as $$
declare
  v_chat public.chats;
  v_latest bigint;
begin
  if p_step not in ('ai_answer', 'ai_draft', 'person') then
    raise exception 'Unknown step' using errcode = '22023';
  end if;
  select * into v_chat from public.chats c where c.id = p_chat_id for update;
  if not found or v_chat.state not in ('ai', 'waiting') then
    return 'over';
  end if;
  select max(l.id) into v_latest from public.chat_lines l
  where l.chat_id = v_chat.id and l.who = 'shopper';
  if v_latest is distinct from p_through then
    update public.chats c set claimed_at = null where c.id = v_chat.id;
    return 'stale';
  end if;

  update public.chats c set answered_line = p_through, claimed_at = null where c.id = v_chat.id;
  if p_step = 'ai_answer' then
    if coalesce(btrim(p_text), '') = '' then
      raise exception 'Nothing to say' using errcode = '22023';
    end if;
    perform private.chat_say(v_chat, 'ai', null, p_text, null);
    update public.chats c set ai_replies = c.ai_replies + 1, ai_draft = null where c.id = v_chat.id;
  elsif p_step = 'ai_draft' then
    update public.chats c set ai_draft = left(nullif(btrim(p_text), ''), 4000) where c.id = v_chat.id;
  end if;

  if p_step <> 'ai_answer' or p_handoff then
    if v_chat.state <> 'waiting' then
      update public.chats c set state = 'waiting', waiting_since = now() where c.id = v_chat.id;
      if coalesce(btrim(p_notice), '') <> '' then
        perform private.chat_say(v_chat, 'notice', null, p_notice, null);
      end if;
    end if;
  end if;
  return 'filed';
end;
$$;

-- A chat moves to email: the transcript is queued in the outbox (sent by the
-- worker, from the workspace's support address, with the conversation's reply
-- key so replies come back here), the shopper is told, and the conversation
-- waits for the team. Once only.
create function public.move_chat_to_email(
  p_chat_id uuid, p_payload jsonb, p_summary jsonb, p_notice text)
returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v_chat public.chats;
begin
  select * into v_chat from public.chats c where c.id = p_chat_id for update;
  if not found or v_chat.state in ('email', 'ended') then
    return false;
  end if;
  if jsonb_typeof(p_payload) is distinct from 'object' or pg_column_size(p_payload) > 200000 then
    raise exception 'That email can''t be queued' using errcode = '22023';
  end if;
  insert into private.outbound_queue
    (tenant_id, ticket_id, author_id, automatic, payload, summary, send_at)
  values (v_chat.tenant_id, v_chat.ticket_id, null, true, p_payload - 'automatic',
          coalesce(p_summary, '{}'::jsonb), now());
  update public.chats c set state = 'email', waiting_since = null, ai_draft = c.ai_draft,
         claimed_at = null
  where c.id = v_chat.id;
  perform private.chat_say(v_chat, 'notice', null, p_notice, null);
  update public.tickets t set status = 'open', snoozed_until = null, closed_at = null
  where t.id = v_chat.ticket_id and t.shelf is null;
  return true;
end;
$$;

-- Chats still going, for the worker's tidy-up.
create function public.chat_sweep_list(p_limit int)
returns table (id uuid, tenant_id uuid, ticket_id uuid, state text, visitor_seen_at timestamptz,
               waiting_since timestamptz, last_word text, email text, name text)
language sql stable security definer set search_path = ''
as $$
  select c.id, c.tenant_id, c.ticket_id, c.state, c.visitor_seen_at, c.waiting_since,
         (select l.who from public.chat_lines l
          where l.chat_id = c.id and l.who <> 'notice' order by l.id desc limit 1),
         c.email, c.name
  from public.chats c
  where c.state in ('ai', 'waiting', 'agent')
  order by c.updated_at
  limit greatest(1, least(coalesce(p_limit, 50), 200));
$$;

-- A quiet chat ends; one Claude answered last is closed.
create function public.end_chat(p_chat_id uuid, p_close boolean, p_notice text)
returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v_chat public.chats;
begin
  select * into v_chat from public.chats c where c.id = p_chat_id for update;
  if not found or v_chat.state not in ('ai', 'waiting', 'agent') then
    return false;
  end if;
  update public.chats c set state = 'ended', ended_at = now(), claimed_at = null
  where c.id = v_chat.id;
  perform private.chat_say(v_chat, 'notice', null, p_notice, null);
  if p_close then
    update public.tickets t set status = 'closed', closed_at = now()
    where t.id = v_chat.ticket_id and t.status <> 'closed';
  end if;
  return true;
end;
$$;

-- A person on the team answers in the chat, while the shopper is still on the
-- page (otherwise the app moves the chat to email with their words on top).
-- Returns 'sent' or 'gone'.
create function public.post_chat_reply(p_ticket_id uuid, p_body text, p_name text)
returns text
language plpgsql security definer set search_path = ''
as $$
declare
  v_ticket public.tickets := private.member_ticket(p_ticket_id);
  v_chat public.chats;
begin
  perform private.require_tool(v_ticket.tenant_id, 'helpdesk');
  if coalesce(btrim(p_body), '') = '' or char_length(p_body) > 4000 then
    raise exception 'Write a reply first' using errcode = '22023';
  end if;
  select * into v_chat from public.chats c where c.ticket_id = v_ticket.id for update;
  if not found then
    raise exception 'This conversation isn''t a chat' using errcode = '22023';
  end if;
  if v_chat.state in ('email', 'ended') or v_chat.visitor_seen_at < now() - interval '90 seconds' then
    return 'gone';
  end if;
  perform private.chat_say(v_chat, 'team', coalesce(nullif(btrim(p_name), ''), 'The team'), p_body,
                           (select auth.uid()));
  update public.chats c
  set state = 'agent', ai_draft = null, team_typing_at = null, waiting_since = null,
      answered_line = coalesce((select max(l.id) from public.chat_lines l
                                where l.chat_id = c.id and l.who = 'shopper'), 0)
  where c.id = v_chat.id;
  update public.tickets t
  set first_reply_at = coalesce(t.first_reply_at, now()),
      assignee_id = coalesce(t.assignee_id, (select auth.uid())),
      status = case when t.status = 'open' then 'pending'::public.ticket_status else t.status end
  where t.id = v_ticket.id;
  return 'sent';
end;
$$;

create function public.chat_team_typing(p_ticket_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_ticket public.tickets := private.member_ticket(p_ticket_id);
begin
  perform private.require_tool(v_ticket.tenant_id, 'helpdesk');
  update public.chats c set team_typing_at = now()
  where c.ticket_id = v_ticket.id and c.state in ('ai', 'waiting', 'agent');
end;
$$;

-- A person's reply after the shopper left went by email (queued by the app
-- through `queue_outbound`): the chat says so and carries on there.
create function public.note_chat_moved_to_email(p_ticket_id uuid, p_notice text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_ticket public.tickets := private.member_ticket(p_ticket_id);
  v_chat public.chats;
begin
  perform private.require_tool(v_ticket.tenant_id, 'helpdesk');
  select * into v_chat from public.chats c where c.ticket_id = v_ticket.id for update;
  if not found or v_chat.state = 'email' then
    return;
  end if;
  update public.chats c set state = 'email', waiting_since = null, ai_draft = null,
         claimed_at = null
  where c.id = v_chat.id;
  perform private.chat_say(v_chat, 'notice', null, p_notice, null);
end;
$$;

do $$
declare
  fn text;
begin
  foreach fn in array array[
    'public.chat_start(uuid, text, text, text, text, text)',
    'public.chat_shopper_says(uuid, uuid, text, text, bigint)',
    'public.chat_poll(uuid, uuid, text, bigint, boolean)',
    'public.claim_chat_steps(int)',
    'public.file_chat_step(uuid, bigint, text, text, boolean, text)',
    'public.move_chat_to_email(uuid, jsonb, jsonb, text)',
    'public.chat_sweep_list(int)',
    'public.end_chat(uuid, boolean, text)'
  ]
  loop
    execute format('revoke all on function %s from public, anon, authenticated', fn);
    execute format('grant execute on function %s to service_role', fn);
  end loop;
  foreach fn in array array[
    'public.post_chat_reply(uuid, text, text)',
    'public.chat_team_typing(uuid)',
    'public.note_chat_moved_to_email(uuid, text)'
  ]
  loop
    execute format('revoke all on function %s from public, anon', fn);
    execute format('grant execute on function %s to authenticated', fn);
  end loop;
end;
$$;
