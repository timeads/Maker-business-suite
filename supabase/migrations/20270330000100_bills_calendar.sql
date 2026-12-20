-- Stock → Balances: open supplier bills on the business's own Google Calendar
-- (docs/google-calendar.md, "Bills on your calendar").
--
-- It rides on the Google Calendar connection Bookings already uses (the
-- business's own service account): an owner or admin names a second
-- calendar for bills, shared with that service account, and the worker keeps
-- one all-day event per supplier per pay day on it, by the same rules as
-- TuftStock's morning calendar step (`lib/stock/balance/calendar-sync.ts`).
--
--   * `stock_bill_calendars`: one row per workspace: which calendar (null =
--     switched off), when the next run is due, how the last one went.
--   * `stock_bill_calendar_events`: which event we made for which supplier
--     and pay day, what it said (a fingerprint and its title), and whether it
--     has been retitled "✓ Paid" and left as history. No foreign key to
--     suppliers: an event must still be handled after its supplier goes.
--
-- Both are read only by owners and admins, like the balances themselves, and
-- written only by the functions below.

create table public.stock_bill_calendars (
  tenant_id uuid primary key references public.tenants (id) on delete cascade,
  calendar_id text check (
    calendar_id is null
    or calendar_id ~ '^[A-Za-z0-9._%+-]{1,200}@[A-Za-z0-9.-]{1,200}\.[A-Za-z]{2,}$'),
  set_by uuid references auth.users (id) on delete set null,
  set_at timestamptz not null default now(),
  due_at timestamptz not null default now(),
  claimed_at timestamptz,
  ran_at timestamptz,
  ok_at timestamptz,
  problem text not null default '' check (char_length(problem) <= 300),
  counts jsonb not null default '{}'::jsonb check (jsonb_typeof(counts) = 'object'),
  requested_at timestamptz,
  requested_by uuid references auth.users (id) on delete set null
);
create index stock_bill_calendars_due_idx on public.stock_bill_calendars (due_at)
  where calendar_id is not null;

create table public.stock_bill_calendar_events (
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  -- "<supplier id>:<pay day>", as `billEvents` keys it.
  event_key text not null check (char_length(event_key) between 3 and 120),
  supplier_id uuid not null,
  pay_day date not null,
  event_id text not null check (event_id ~ '^[a-v0-9]{5,255}$'),
  fingerprint text not null check (fingerprint ~ '^[0-9a-f]{64}$'),
  title text not null default '' check (char_length(title) <= 300),
  -- Retitled "✓ Paid" once its day had passed and nothing was owed: history,
  -- never touched again unless a bill for that day comes back.
  settled_at timestamptz,
  synced_at timestamptz not null default now(),
  primary key (tenant_id, event_key),
  unique (tenant_id, event_id)
);

do $$
declare
  t text;
begin
  foreach t in array array['stock_bill_calendars', 'stock_bill_calendar_events'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated, service_role', t);
    execute format('grant select on public.%I to authenticated, service_role', t);
    execute format(
      'create policy "owners and admins read it" on public.%I for select to authenticated '
      'using (private.has_tenant_role(tenant_id, array[''owner'', ''admin'']::public.membership_role[]))',
      t);
    execute format(
      'create policy "only people with the tool read it" on public.%I as restrictive '
      'for select to authenticated '
      'using (tenant_id in (select private.tool_tenant_ids(array[''stock'']::text[])))',
      t);
    execute format(
      'create trigger tool_write_guard before insert or update or delete on public.%I '
      'for each row execute function private.tool_write_guard(''stock'')',
      t);
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- Owners and admins
-- ---------------------------------------------------------------------------

-- Names the bills calendar, or switches it off (null or blank). A different
-- calendar forgets the events made on the earlier one (they stay there, as
-- the person left them). The first run is due straight away.
create function public.set_bills_calendar(p_tenant_id uuid, p_calendar_id text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_id text := nullif(btrim(coalesce(p_calendar_id, '')), '');
  v_old text;
begin
  perform private.require_manager(p_tenant_id);
  perform private.require_tool(p_tenant_id, 'stock');
  if v_id is not null
     and v_id !~ '^[A-Za-z0-9._%+-]{1,200}@[A-Za-z0-9.-]{1,200}\.[A-Za-z]{2,}$' then
    raise exception 'That doesn''t look like a calendar id' using errcode = '22023';
  end if;
  select c.calendar_id into v_old from public.stock_bill_calendars c
  where c.tenant_id = p_tenant_id for update;
  if v_old is not null and v_id is not null and v_old <> v_id then
    delete from public.stock_bill_calendar_events e where e.tenant_id = p_tenant_id;
  end if;
  insert into public.stock_bill_calendars (tenant_id, calendar_id, set_by, set_at, due_at)
  values (p_tenant_id, v_id, auth.uid(), now(), now())
  on conflict (tenant_id) do update
    set calendar_id = excluded.calendar_id, set_by = excluded.set_by, set_at = now(),
        due_at = now(), claimed_at = null,
        problem = case when public.stock_bill_calendars.calendar_id is distinct from excluded.calendar_id
                       then '' else public.stock_bill_calendars.problem end;
end;
$$;

-- "Bring it up to date now". Asking again within two minutes changes
-- nothing. False when no calendar is named or Google Calendar isn't connected.
create function public.request_bills_calendar_sync(p_tenant_id uuid)
returns boolean
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.require_manager(p_tenant_id);
  perform private.require_tool(p_tenant_id, 'stock');
  if not exists (select 1 from public.connections c
                 where c.tenant_id = p_tenant_id and c.provider = 'google_calendar'
                   and c.status = 'active') then
    return false;
  end if;
  update public.stock_bill_calendars r
  set due_at = least(r.due_at, now()), requested_at = now(), requested_by = auth.uid()
  where r.tenant_id = p_tenant_id and r.calendar_id is not null
    and (r.requested_at is null or r.requested_at < now() - interval '2 minutes');
  return exists (select 1 from public.stock_bill_calendars r
                 where r.tenant_id = p_tenant_id and r.calendar_id is not null);
end;
$$;

grant execute on function public.set_bills_calendar(uuid, text) to authenticated;
grant execute on function public.request_bills_calendar_sync(uuid) to authenticated;
revoke all on function public.set_bills_calendar(uuid, text) from public, anon;
revoke all on function public.request_bills_calendar_sync(uuid) from public, anon;

-- ---------------------------------------------------------------------------
-- The worker (service role, naming the workspace)
-- ---------------------------------------------------------------------------

-- Hands out workspaces whose bills calendar is due, with a calendar named and
-- Google Calendar connected. A run that never finished is handed out again
-- after ten minutes.
create function public.claim_bills_calendar_syncs(p_limit int default 5)
returns table (tenant_id uuid, slug text, timezone text, currency text, calendar_id text)
language plpgsql security definer set search_path = ''
as $$
begin
  return query
  with due as (
    select r.tenant_id from public.stock_bill_calendars r
    join public.connections c
      on c.tenant_id = r.tenant_id and c.provider = 'google_calendar' and c.status = 'active'
    where r.calendar_id is not null
      and r.due_at <= now()
      and (r.claimed_at is null or r.claimed_at < now() - interval '10 minutes')
    order by r.due_at
    limit greatest(1, least(coalesce(p_limit, 5), 50))
    for update of r skip locked
  ), claimed as (
    update public.stock_bill_calendars r set claimed_at = now()
    from due where r.tenant_id = due.tenant_id
    returning r.tenant_id, r.calendar_id
  )
  select t.id, t.slug, t.timezone, t.currency, claimed.calendar_id
  from claimed join public.tenants t on t.id = claimed.tenant_id;
end;
$$;

-- Writes down one run: events written (upserts), retitled "✓ Paid" and taken
-- off, and how it went. The next run is due in an hour. A run for a calendar
-- that was changed while it ran writes nothing about events.
create function public.finish_bills_calendar_sync(
  p_tenant_id uuid, p_calendar_id text, p_written jsonb, p_settled jsonb, p_removed text[],
  p_problem text, p_counts jsonb)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_problem text := left(coalesce(btrim(p_problem), ''), 300);
  v_current text;
begin
  select r.calendar_id into v_current from public.stock_bill_calendars r
  where r.tenant_id = p_tenant_id for update;
  if not found then
    return;
  end if;
  if v_current is not distinct from p_calendar_id then
    if p_written is not null and jsonb_typeof(p_written) = 'array' then
      insert into public.stock_bill_calendar_events
        (tenant_id, event_key, supplier_id, pay_day, event_id, fingerprint, title, settled_at, synced_at)
      select p_tenant_id, w ->> 'key', (w ->> 'supplier_id')::uuid, (w ->> 'pay_day')::date,
             w ->> 'event_id', w ->> 'fingerprint', left(coalesce(w ->> 'title', ''), 300), null, now()
      from jsonb_array_elements(p_written) as w
      on conflict (tenant_id, event_key) do update
        set supplier_id = excluded.supplier_id, pay_day = excluded.pay_day,
            event_id = excluded.event_id, fingerprint = excluded.fingerprint,
            title = excluded.title, settled_at = null, synced_at = now();
    end if;
    if p_settled is not null and jsonb_typeof(p_settled) = 'array' then
      update public.stock_bill_calendar_events e
      set settled_at = now(), synced_at = now(), title = left(coalesce(s ->> 'title', e.title), 300)
      from jsonb_array_elements(p_settled) as s
      where e.tenant_id = p_tenant_id and e.event_key = s ->> 'key';
    end if;
    delete from public.stock_bill_calendar_events e
    where e.tenant_id = p_tenant_id and e.event_key = any(coalesce(p_removed, '{}'));
  end if;
  update public.stock_bill_calendars r
  set claimed_at = null, ran_at = now(),
      ok_at = case when v_problem = '' then now() else r.ok_at end,
      problem = v_problem,
      counts = case when jsonb_typeof(p_counts) = 'object' then p_counts else '{}'::jsonb end,
      due_at = now() + interval '1 hour'
  where r.tenant_id = p_tenant_id;
end;
$$;

do $$
declare
  fn text;
begin
  foreach fn in array array[
    'public.claim_bills_calendar_syncs(int)',
    'public.finish_bills_calendar_sync(uuid, text, jsonb, jsonb, text[], text, jsonb)'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated', fn);
    execute format('grant execute on function %s to service_role', fn);
  end loop;
end;
$$;
