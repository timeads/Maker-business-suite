-- Bookings: the business's own Google Calendar, kept in step with its dates
-- (docs/google-calendar.md).
--
--   * Provider `google_calendar`: a workspace pastes its own Google service
--     account's key and names a calendar it has shared with that account
--     ("Make changes to events"). The key lives in Vault like every token.
--   * `booking_calendar_events`: which Google event we made for which date,
--     and what it said when we last wrote it (a fingerprint), so the worker
--     writes only what changed and only ever touches events it made. No
--     foreign key to `sessions`: a date removed here must still be removed
--     from the calendar, so the row outlives its date until the worker has
--     done that.
--   * `booking_calendar_runs`: one row per workspace, when the next run is
--     due, when the last one finished and what went wrong, for the settings
--     page and for "Sync now".
--
-- Everything here is written by service-role functions that name the
-- workspace; a manager can only ask for a run sooner.

alter table public.connections drop constraint connections_provider_check;
alter table public.connections add constraint connections_provider_check
  check (provider in ('shopify', 'quickbooks', 'meta', 'google', 'stripe', 'easypost', 'ups',
                      'redo', 'google_mail', 'michaels', 'twilio', 'eventbrite',
                      'tiktok', 'linkedin', 'google_calendar'));

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table public.booking_calendar_events (
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  session_id uuid not null,
  -- Google's event id (base32hex, which a uuid's hex digits are).
  event_id text not null check (event_id ~ '^[a-v0-9]{5,255}$'),
  -- A hash of what the event said when we last wrote it.
  fingerprint text not null check (fingerprint ~ '^[0-9a-f]{64}$'),
  synced_at timestamptz not null default now(),
  primary key (tenant_id, session_id),
  unique (tenant_id, event_id)
);

alter table public.booking_calendar_events enable row level security;
revoke all on public.booking_calendar_events from public, anon, authenticated, service_role;
grant select on public.booking_calendar_events to authenticated, service_role;
create policy "members read their calendar events" on public.booking_calendar_events
  for select to authenticated
  using (tenant_id in (select private.user_tenant_ids()));
create policy "only people with the tool read it" on public.booking_calendar_events as restrictive
  for select to authenticated
  using (tenant_id in (select private.tool_tenant_ids(array['bookings']::text[])));
create trigger tool_write_guard before insert or update or delete on public.booking_calendar_events
  for each row execute function private.tool_write_guard('bookings');

create table public.booking_calendar_runs (
  tenant_id uuid primary key references public.tenants (id) on delete cascade,
  due_at timestamptz not null default now(),
  claimed_at timestamptz,
  ran_at timestamptz,
  -- The last run that wrote everything it meant to.
  ok_at timestamptz,
  -- Our words for what went wrong last time; empty when nothing did.
  problem text not null default '' check (char_length(problem) <= 300),
  -- What the last run did: created, updated, removed, unchanged, failed.
  counts jsonb not null default '{}'::jsonb check (jsonb_typeof(counts) = 'object'),
  requested_at timestamptz,
  requested_by uuid references auth.users (id) on delete set null
);
create index booking_calendar_runs_due_idx on public.booking_calendar_runs (due_at);

alter table public.booking_calendar_runs enable row level security;
revoke all on public.booking_calendar_runs from public, anon, authenticated, service_role;
grant select on public.booking_calendar_runs to authenticated, service_role;
create policy "members read their calendar runs" on public.booking_calendar_runs
  for select to authenticated
  using (tenant_id in (select private.user_tenant_ids()));
create policy "only people with the tool read it" on public.booking_calendar_runs as restrictive
  for select to authenticated
  using (tenant_id in (select private.tool_tenant_ids(array['bookings']::text[])));
create trigger tool_write_guard before insert or update or delete on public.booking_calendar_runs
  for each row execute function private.tool_write_guard('bookings');

-- ---------------------------------------------------------------------------
-- A manager's "Sync now"
-- ---------------------------------------------------------------------------

-- Makes the workspace's next run due now. Asking again within two minutes
-- changes nothing. Returns false when the calendar isn't connected.
create function public.request_calendar_sync(p_tenant_id uuid)
returns boolean
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.require_manager(p_tenant_id);
  if not exists (select 1 from public.connections c
                 where c.tenant_id = p_tenant_id and c.provider = 'google_calendar'
                   and c.status = 'active') then
    return false;
  end if;
  insert into public.booking_calendar_runs (tenant_id, due_at, requested_at, requested_by)
  values (p_tenant_id, now(), now(), auth.uid())
  on conflict (tenant_id) do update
    set due_at = least(public.booking_calendar_runs.due_at, now()),
        requested_at = now(), requested_by = auth.uid()
    where public.booking_calendar_runs.requested_at is null
       or public.booking_calendar_runs.requested_at < now() - interval '2 minutes';
  return true;
end;
$$;
revoke all on function public.request_calendar_sync(uuid) from public, anon;
grant execute on function public.request_calendar_sync(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- The worker (service role, naming the workspace)
-- ---------------------------------------------------------------------------

-- Hands out the workspaces whose calendar is due: every workspace with an
-- active Google Calendar connection gets a run row the first time. A run
-- that never finished is handed out again after ten minutes.
create function public.claim_calendar_syncs(p_limit int default 5)
returns table (tenant_id uuid, slug text, timezone text)
language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.booking_calendar_runs (tenant_id)
  select c.tenant_id from public.connections c
  where c.provider = 'google_calendar' and c.status = 'active'
  on conflict do nothing;

  return query
  with due as (
    select r.tenant_id from public.booking_calendar_runs r
    join public.connections c
      on c.tenant_id = r.tenant_id and c.provider = 'google_calendar' and c.status = 'active'
    where r.due_at <= now()
      and (r.claimed_at is null or r.claimed_at < now() - interval '10 minutes')
    order by r.due_at
    limit greatest(1, least(coalesce(p_limit, 5), 50))
    for update of r skip locked
  ), claimed as (
    update public.booking_calendar_runs r set claimed_at = now()
    from due where r.tenant_id = due.tenant_id
    returning r.tenant_id
  )
  select t.id, t.slug, t.timezone from claimed join public.tenants t on t.id = claimed.tenant_id;
end;
$$;

-- What the calendar should show for one workspace: its dates in the window
-- (cancelled ones too, so their events go), each with its workshop, its
-- places worked out by the same rules as every other page, and the event we
-- made for it if any. Then, as extra rows with `gone` set, events we made
-- for dates that no longer exist.
create function public.calendar_sessions(p_tenant_id uuid, p_from timestamptz, p_to timestamptz)
returns table (
  session_id uuid, starts_at timestamptz, ends_at timestamptz, cancelled boolean,
  private boolean, bookings_closed boolean, workshop text, location text,
  duration_minutes int, taken int, capacity int, shared_capacity int, shared_taken int,
  seats_left int, event_id text, fingerprint text, synced_at timestamptz, gone boolean
)
language sql stable security definer set search_path = ''
as $$
  select s.id, s.starts_at, s.ends_at, s.cancelled_at is not null, s.private, s.bookings_closed,
         sv.name, sv.location, sv.duration_minutes,
         private.seats_taken(s.id), s.capacity, g.capacity,
         case when g.id is not null then private.shared_seats_taken(g.id) end,
         private.seats_left(s.id),
         e.event_id, e.fingerprint, e.synced_at, false
  from public.sessions s
  join public.services sv on sv.id = s.service_id
  left join public.session_seat_groups g on g.id = s.seat_group_id
  left join public.booking_calendar_events e
    on e.tenant_id = s.tenant_id and e.session_id = s.id
  where s.tenant_id = p_tenant_id
    and ((s.starts_at >= p_from and s.starts_at < p_to) or e.event_id is not null)
  union all
  select e.session_id, null, null, true, false, false, null, null, null,
         null, null, null, null, null, e.event_id, e.fingerprint, e.synced_at, true
  from public.booking_calendar_events e
  where e.tenant_id = p_tenant_id
    and not exists (select 1 from public.sessions s where s.id = e.session_id);
$$;

-- Writes down one run: the events written (upserts) and removed, and how it
-- went. The next run is due in fifteen minutes.
create function public.finish_calendar_sync(
  p_tenant_id uuid, p_written jsonb, p_removed uuid[], p_problem text, p_counts jsonb)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_problem text := left(coalesce(btrim(p_problem), ''), 300);
begin
  if p_written is not null and jsonb_typeof(p_written) = 'array' then
    insert into public.booking_calendar_events (tenant_id, session_id, event_id, fingerprint, synced_at)
    select p_tenant_id, (w ->> 'session_id')::uuid, w ->> 'event_id', w ->> 'fingerprint', now()
    from jsonb_array_elements(p_written) as w
    on conflict (tenant_id, session_id) do update
      set event_id = excluded.event_id, fingerprint = excluded.fingerprint, synced_at = now();
  end if;
  delete from public.booking_calendar_events e
  where e.tenant_id = p_tenant_id and e.session_id = any(coalesce(p_removed, '{}'));
  insert into public.booking_calendar_runs (tenant_id) values (p_tenant_id)
  on conflict do nothing;
  update public.booking_calendar_runs r
  set claimed_at = null, ran_at = now(),
      ok_at = case when v_problem = '' then now() else r.ok_at end,
      problem = v_problem,
      counts = case when jsonb_typeof(p_counts) = 'object' then p_counts else '{}'::jsonb end,
      due_at = now() + interval '15 minutes'
  where r.tenant_id = p_tenant_id;
end;
$$;

do $$
declare
  fn text;
begin
  foreach fn in array array[
    'public.claim_calendar_syncs(int)',
    'public.calendar_sessions(uuid, timestamptz, timestamptz)',
    'public.finish_calendar_sync(uuid, jsonb, uuid[], text, jsonb)'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated', fn);
    execute format('grant execute on function %s to service_role', fn);
  end loop;
end;
$$;
