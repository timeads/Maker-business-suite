-- Bookings: Eventbrite events made for new dates, and moved with them
-- (docs/eventbrite.md, "Events made for you"). The owner's choice: until
-- now every event was made on Eventbrite by hand and linked here; from now
-- on a new date of a workshop already sold on Eventbrite gets its own event
-- by itself, and a date moved here moves its event too.
--
--   * A new date is put on Eventbrite by COPYING the event the workshop's
--     latest linked date sells through (its words, photos, venue, tickets
--     and policies come along), then setting the copy's day and time,
--     publishing it and linking it, so places left and orders follow as for
--     any linked date. Before copying, the worker looks for an event of the
--     same name already at that very minute and links it instead, so a
--     date already made by hand is never doubled.
--   * The copy is the one step that can't be asked twice: it is claimed,
--     asked once and its new id written down at once. A copy we never heard
--     back about is "unsure" and waits for a person (who looks in
--     Eventbrite's drafts first). Setting the time, publishing and linking
--     can safely be asked again, so they are retried.
--   * Nothing is ever cancelled, unpublished or deleted on Eventbrite.
--   * Dates brought across by an import, private dates, closed dates and
--     dates already past are never put on by themselves.
--   * A linked date moved here (`move_session`, or any change of its start
--     or end) has its event's day and time changed to match. The time the
--     event was last set to is kept on the link (`event_starts_at` /
--     `event_ends_at`); a link made before this learns it from the move.

-- ---------------------------------------------------------------------------
-- The link learns the event's time, and can owe it a move
-- ---------------------------------------------------------------------------

alter table public.eventbrite_listings
  -- The day and time the event on Eventbrite was last set to, when we know.
  add column event_starts_at timestamptz,
  add column event_ends_at timestamptz,
  -- A move the worker owes Eventbrite: tries, when next, why it failed.
  add column move_tries int not null default 0 check (move_tries between 0 and 20),
  add column move_next_at timestamptz,
  add column move_claimed_at timestamptz,
  add column move_detail text not null default '' check (char_length(move_detail) <= 300);

-- A date's start or end changed: a link from before this learns the time the
-- event had (the date's old one), so the worker sees it owes a move.
create function private.eventbrite_session_moved()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.starts_at is not distinct from old.starts_at
     and new.ends_at is not distinct from old.ends_at then
    return null;
  end if;
  update public.eventbrite_listings l
  set event_starts_at = coalesce(l.event_starts_at, old.starts_at),
      event_ends_at = coalesce(l.event_ends_at, old.ends_at),
      move_tries = 0, move_next_at = null, move_detail = ''
  where l.session_id = new.id;
  return null;
end;
$$;
revoke all on function private.eventbrite_session_moved() from public;
create trigger sessions_eventbrite_moved
  after update of starts_at, ends_at on public.sessions
  for each row execute function private.eventbrite_session_moved();

-- Links whose event is due a move: claimed for ten minutes at most (setting
-- a time twice is harmless, so a claim nobody finished simply comes back).
create function public.claim_eventbrite_moves(p_limit int default 20)
returns table (
  id uuid, tenant_id uuid, session_id uuid, event_id text, event_name text,
  starts_at timestamptz, ends_at timestamptz, timezone text, move_tries int
)
language plpgsql security definer set search_path = ''
as $$
#variable_conflict use_column
begin
  return query
  with due as (
    select l.id from public.eventbrite_listings l
    join public.sessions s on s.id = l.session_id
    join public.services sv on sv.id = s.service_id
    where l.event_starts_at is not null
      and (l.event_starts_at <> s.starts_at
           or l.event_ends_at is distinct from s.ends_at)
      and sv.eventbrite_on and s.cancelled_at is null and s.starts_at > now()
      and private.eventbrite_connected(l.tenant_id)
      and l.move_tries < 3
      and (l.move_next_at is null or l.move_next_at <= now())
      and (l.move_claimed_at is null or l.move_claimed_at < now() - interval '10 minutes')
    order by s.starts_at, l.id
    limit greatest(1, least(coalesce(p_limit, 20), 100))
    for update of l skip locked
  ), taken as (
    update public.eventbrite_listings l
    set move_claimed_at = now(), move_tries = l.move_tries + 1
    from due where l.id = due.id
    returning l.id, l.tenant_id, l.session_id, l.event_id, l.event_name, l.move_tries
  )
  select t.id, t.tenant_id, t.session_id, t.event_id, t.event_name, s.starts_at, s.ends_at,
         tn.timezone, t.move_tries
  from taken t
  join public.sessions s on s.id = t.session_id
  join public.tenants tn on tn.id = t.tenant_id;
end;
$$;
revoke all on function public.claim_eventbrite_moves(int) from public, anon, authenticated;
grant execute on function public.claim_eventbrite_moves(int) to service_role;

-- How a move went. Done: the event now has the times we sent (if the date
-- moved again meanwhile, it's simply due again). Not done: written down and
-- tried again later, three times in all, then a manager's "Try again".
create function public.finish_eventbrite_move(
  p_id uuid,
  p_done boolean,
  p_starts_at timestamptz,
  p_ends_at timestamptz,
  p_detail text default null
)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  update public.eventbrite_listings l
  set event_starts_at = case when p_done then p_starts_at else l.event_starts_at end,
      event_ends_at = case when p_done then p_ends_at else l.event_ends_at end,
      move_tries = case when p_done then 0 else l.move_tries end,
      move_detail = case when p_done then ''
                         else left(coalesce(nullif(btrim(p_detail), ''),
                           'We couldn''t change the day and time on Eventbrite.'), 300) end,
      move_next_at = case when p_done then null
                          else now() + make_interval(mins => 5 * (2 ^ greatest(l.move_tries - 1, 0))::int)
                     end,
      move_claimed_at = null
  where l.id = p_id;
end;
$$;
revoke all on function public.finish_eventbrite_move(uuid, boolean, timestamptz, timestamptz, text)
  from public, anon, authenticated;
grant execute on function public.finish_eventbrite_move(uuid, boolean, timestamptz, timestamptz, text)
  to service_role;

-- A manager's "Try again" for a move that stopped.
create function public.retry_eventbrite_move(p_listing_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_listing public.eventbrite_listings;
begin
  select * into v_listing from public.eventbrite_listings l
  where l.id = p_listing_id and l.tenant_id in (select private.user_tenant_ids());
  if not found then
    raise exception 'Link not found' using errcode = 'P0002';
  end if;
  perform private.require_manager(v_listing.tenant_id);
  update public.eventbrite_listings l
  set move_tries = 0, move_next_at = null, move_detail = '', move_claimed_at = null
  where l.id = p_listing_id;
  perform private.log_audit(v_listing.tenant_id, 'session.eventbrite_move_retry', 'session',
    v_listing.session_id::text);
end;
$$;
revoke all on function public.retry_eventbrite_move(uuid) from public, anon;
grant execute on function public.retry_eventbrite_move(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Events made for new dates
-- ---------------------------------------------------------------------------

create table public.eventbrite_new_events (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  session_id uuid not null unique references public.sessions (id) on delete cascade,
  -- The event copied (the workshop's latest linked one when the worker took it).
  from_event_id text check (from_event_id is null or from_event_id ~ '^[0-9]{1,30}$'),
  -- The new event, written down the moment Eventbrite gave its id.
  event_id text check (event_id is null or event_id ~ '^[0-9]{1,30}$'),
  -- waiting: due. sending: the worker has it. done: linked. failed: a step
  -- didn't go (tried again a few times, then a manager's press). unsure: we
  -- asked for a copy and never heard back; never asked again by itself.
  status text not null default 'waiting'
    check (status in ('waiting', 'sending', 'done', 'failed', 'unsure')),
  -- How it ended up linked: made (copied), found (an event already there).
  outcome text check (outcome is null or outcome in ('made', 'found')),
  detail text not null default '' check (char_length(detail) <= 300),
  tries int not null default 0 check (tries between 0 and 20),
  next_try_at timestamptz,
  claimed_at timestamptz,
  done_at timestamptz,
  requested_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index eventbrite_new_events_due_idx on public.eventbrite_new_events (status, next_try_at);

alter table public.eventbrite_new_events enable row level security;
revoke all on public.eventbrite_new_events from public, anon, authenticated, service_role;
grant select on public.eventbrite_new_events to authenticated, service_role;
create policy "members read their new eventbrite events" on public.eventbrite_new_events
  for select to authenticated
  using (tenant_id in (select private.user_tenant_ids()));
create policy "only people with the tool read it" on public.eventbrite_new_events as restrictive
  for select to authenticated
  using (tenant_id in (select private.tool_tenant_ids(array['bookings']::text[])));
create trigger tool_write_guard before insert or update or delete on public.eventbrite_new_events
  for each row execute function private.tool_write_guard('bookings');
create trigger eventbrite_new_events_touch_updated_at
  before update on public.eventbrite_new_events
  for each row execute function private.touch_updated_at();

-- Can this date be put on Eventbrite by itself? A workshop switched on with
-- a date of its own already linked (the event to copy), a coming date that
-- is public, open, not called off and not linked, in a workspace connected.
create function private.eventbrite_new_event_fits(p_session_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.sessions s
    join public.services sv on sv.id = s.service_id
    where s.id = p_session_id
      and sv.kind = 'workshop' and sv.eventbrite_on
      and s.starts_at > now() and s.cancelled_at is null
      and not s.private and not s.bookings_closed
      and not exists (select 1 from public.eventbrite_listings l where l.session_id = s.id)
      and exists (
        select 1 from public.eventbrite_listings l
        join public.sessions s2 on s2.id = l.session_id
        where s2.service_id = s.service_id)
      and private.eventbrite_connected(s.tenant_id));
$$;
revoke all on function private.eventbrite_new_event_fits(uuid) from public;

-- A date added (by hand or repeated weekly; never one an import brought).
create function private.eventbrite_session_added()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.import_ref is not null then
    return null;
  end if;
  -- Most workspaces link nothing: one indexed look and out.
  if not exists (select 1 from public.eventbrite_listings l where l.tenant_id = new.tenant_id) then
    return null;
  end if;
  if private.eventbrite_new_event_fits(new.id) then
    insert into public.eventbrite_new_events (tenant_id, session_id, requested_by)
    values (new.tenant_id, new.id, (select auth.uid()))
    on conflict (session_id) do nothing;
  end if;
  return null;
end;
$$;
revoke all on function private.eventbrite_session_added() from public;
create trigger sessions_eventbrite_added
  after insert on public.sessions
  for each row execute function private.eventbrite_session_added();

-- "Put the coming dates on Eventbrite": every date that fits and has no
-- event yet. Returns how many were queued. Owners and admins.
create function public.queue_eventbrite_new_events(p_tenant_id uuid)
returns int
language plpgsql security definer set search_path = ''
as $$
declare
  v_count int;
begin
  perform private.require_manager(p_tenant_id);
  if not private.eventbrite_connected(p_tenant_id) then
    raise exception 'Eventbrite isn''t connected' using errcode = 'P0001';
  end if;
  with fits as (
    select s.id from public.sessions s
    where s.tenant_id = p_tenant_id and s.starts_at > now()
      and private.eventbrite_new_event_fits(s.id)
  ), queued as (
    insert into public.eventbrite_new_events (tenant_id, session_id, requested_by)
    select p_tenant_id, f.id, (select auth.uid()) from fits f
    on conflict (session_id) do update
      set status = 'waiting', detail = '', tries = 0, next_try_at = null
      where public.eventbrite_new_events.status = 'failed'
    returning 1
  )
  select count(*) into v_count from queued;
  perform private.log_audit(p_tenant_id, 'bookings.eventbrite_new_events', 'tenant',
    p_tenant_id::text, jsonb_build_object('count', v_count));
  return v_count;
end;
$$;
revoke all on function public.queue_eventbrite_new_events(uuid) from public, anon;
grant execute on function public.queue_eventbrite_new_events(uuid) to authenticated;

-- A manager's "Try again": a failed one, or an unsure copy once they've
-- looked in Eventbrite's drafts (the worker looks again for an event at that
-- minute before copying, so a draft whose time was set is found, not doubled).
create function public.retry_eventbrite_new_event(p_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_row public.eventbrite_new_events;
begin
  select * into v_row from public.eventbrite_new_events e
  where e.id = p_id and e.tenant_id in (select private.user_tenant_ids());
  if not found then
    raise exception 'Not found' using errcode = 'P0002';
  end if;
  perform private.require_manager(v_row.tenant_id);
  update public.eventbrite_new_events e
  set status = 'waiting', detail = '', tries = 0, next_try_at = null, claimed_at = null
  where e.id = p_id and e.status in ('failed', 'unsure');
  if not found then
    raise exception 'There is nothing to try again' using errcode = 'P0001';
  end if;
  perform private.log_audit(v_row.tenant_id, 'session.eventbrite_new_event_retry', 'session',
    v_row.session_id::text);
end;
$$;
revoke all on function public.retry_eventbrite_new_event(uuid) from public, anon;
grant execute on function public.retry_eventbrite_new_event(uuid) to authenticated;

-- The worker's claim. A claim nobody finished in 15 minutes: if the copy's
-- id was never written down the copy may have been made, so it is unsure;
-- otherwise the steps left are safe to ask again, so it waits once more. A
-- date that no longer fits (linked by hand meanwhile, gone private, called
-- off, past) is finished without asking Eventbrite anything.
create function public.claim_eventbrite_new_events(p_limit int default 10)
returns table (
  id uuid, tenant_id uuid, session_id uuid, event_id text, from_event_id text,
  from_ticket_class_id text, from_event_name text, starts_at timestamptz,
  ends_at timestamptz, timezone text, tries int
)
language plpgsql security definer set search_path = ''
as $$
#variable_conflict use_column
begin
  update public.eventbrite_new_events e
  set status = case when e.event_id is null then 'unsure' else 'waiting' end,
      claimed_at = null,
      detail = case when e.event_id is null
        then 'We lost touch while asking Eventbrite for a copy, so there may be a draft copy there. Look in your Eventbrite drafts, delete it or leave it, then press Try again.'
        else e.detail end
  where e.status = 'sending' and e.claimed_at < now() - interval '15 minutes';

  update public.eventbrite_new_events e
  set status = 'done', done_at = now(),
      detail = 'This date is already linked to an event.'
  where e.status in ('waiting', 'failed')
    and exists (select 1 from public.eventbrite_listings l where l.session_id = e.session_id);

  return query
  with due as (
    select e.id from public.eventbrite_new_events e
    join public.sessions s on s.id = e.session_id
    join public.services sv on sv.id = s.service_id
    where ((e.status = 'waiting')
           or (e.status = 'failed' and e.tries < 3 and e.next_try_at <= now()))
      and s.starts_at > now() and s.cancelled_at is null and sv.eventbrite_on
      and private.eventbrite_connected(e.tenant_id)
    order by s.starts_at, e.id
    limit greatest(1, least(coalesce(p_limit, 10), 50))
    for update of e skip locked
  ), taken as (
    update public.eventbrite_new_events e
    set status = 'sending', claimed_at = now(), tries = e.tries + 1
    from due where e.id = due.id
    returning e.id, e.tenant_id, e.session_id, e.event_id, e.tries
  )
  select t.id, t.tenant_id, t.session_id, t.event_id,
         src.event_id, src.ticket_class_id, src.event_name,
         s.starts_at, s.ends_at, tn.timezone, t.tries
  from taken t
  join public.sessions s on s.id = t.session_id
  join public.tenants tn on tn.id = t.tenant_id
  left join lateral (
    -- The workshop's latest linked date: its event is the one copied.
    select l.event_id, l.ticket_class_id, l.event_name
    from public.eventbrite_listings l
    join public.sessions s2 on s2.id = l.session_id
    where s2.service_id = s.service_id
    order by s2.starts_at desc, l.created_at desc
    limit 1
  ) src on true;
end;
$$;
revoke all on function public.claim_eventbrite_new_events(int) from public, anon, authenticated;
grant execute on function public.claim_eventbrite_new_events(int) to service_role;

-- The copy's id, written down the moment Eventbrite gave it (before anything
-- else is asked), and which event it was copied from.
create function public.note_eventbrite_new_event(p_id uuid, p_event_id text, p_from_event_id text)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if coalesce(p_event_id, '') !~ '^[0-9]{1,30}$' then
    raise exception 'That isn''t an Eventbrite event' using errcode = '22023';
  end if;
  update public.eventbrite_new_events e
  set event_id = p_event_id,
      from_event_id = case when p_from_event_id ~ '^[0-9]{1,30}$' then p_from_event_id
                           else e.from_event_id end
  where e.id = p_id and e.status = 'sending' and e.event_id is null;
end;
$$;
revoke all on function public.note_eventbrite_new_event(uuid, text, text) from public, anon, authenticated;
grant execute on function public.note_eventbrite_new_event(uuid, text, text) to service_role;

-- How it went:
--   done     the event is on Eventbrite (made or found): the date is linked
--            to it, with the time it was set to, and its places follow.
--   refused  a step didn't go, nothing more was made: tried again later.
--   unsure   we asked for a copy and never heard back: waits for a person.
create function public.finish_eventbrite_new_event(
  p_id uuid,
  p_outcome text,
  p_detail text default null,
  p_event_id text default null,
  p_ticket_class_id text default null,
  p_event_name text default null,
  p_found boolean default false
)
returns text
language plpgsql security definer set search_path = ''
as $$
declare
  v_row public.eventbrite_new_events;
  v_session public.sessions;
  v_event text := nullif(btrim(coalesce(p_event_id, '')), '');
  v_class text := nullif(btrim(coalesce(p_ticket_class_id, '')), '');
begin
  if p_outcome is null or p_outcome not in ('done', 'refused', 'unsure') then
    raise exception 'Unknown outcome' using errcode = '22023';
  end if;
  select * into v_row from public.eventbrite_new_events e
  where e.id = p_id and e.status = 'sending' for update;
  if not found then
    return null;
  end if;
  if p_outcome = 'done' then
    if coalesce(v_event, '') !~ '^[0-9]{1,30}$'
       or (v_class is not null and v_class !~ '^[0-9]{1,30}$') then
      raise exception 'That isn''t an Eventbrite event' using errcode = '22023';
    end if;
    select * into v_session from public.sessions s where s.id = v_row.session_id;
    -- An event sells one date: if another date already has it, nothing is linked.
    if exists (select 1 from public.eventbrite_listings l
               where l.tenant_id = v_row.tenant_id and l.event_id = v_event
                 and l.session_id <> v_row.session_id) then
      update public.eventbrite_new_events e
      set status = 'failed', tries = 3, claimed_at = null,
          detail = 'That Eventbrite event is already linked to another date.'
      where e.id = p_id;
      return 'failed';
    end if;
    insert into public.eventbrite_listings
      (tenant_id, session_id, event_id, ticket_class_id, event_name, linked_by,
       event_starts_at, event_ends_at)
    values
      (v_row.tenant_id, v_row.session_id, v_event, v_class,
       left(btrim(coalesce(p_event_name, '')), 200), v_row.requested_by,
       v_session.starts_at, v_session.ends_at)
    on conflict (session_id) do nothing;
    update public.eventbrite_new_events e
    set status = 'done', done_at = now(), claimed_at = null, event_id = v_event,
        outcome = case when p_found then 'found' else 'made' end, detail = ''
    where e.id = p_id;
    perform private.log_audit(v_row.tenant_id, 'session.eventbrite_linked', 'session',
      v_row.session_id::text, jsonb_build_object('event_id', v_event, 'by', 'worker'));
    return 'done';
  end if;
  update public.eventbrite_new_events e
  set status = case p_outcome when 'refused' then 'failed' else 'unsure' end,
      detail = left(coalesce(nullif(btrim(p_detail), ''),
        case when p_outcome = 'refused' then 'Eventbrite said no.'
             else 'We didn''t hear back from Eventbrite.' end), 300),
      next_try_at = case when p_outcome = 'refused'
                         then now() + make_interval(mins => 5 * (2 ^ greatest(e.tries - 1, 0))::int)
                    end,
      claimed_at = null
  where e.id = p_id;
  return case p_outcome when 'refused' then 'failed' else 'unsure' end;
end;
$$;
revoke all on function public.finish_eventbrite_new_event(uuid, text, text, text, text, text, boolean)
  from public, anon, authenticated;
grant execute on function public.finish_eventbrite_new_event(uuid, text, text, text, text, text, boolean)
  to service_role;
