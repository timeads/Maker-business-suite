-- Platform admin: tools given to one workspace on top of its plan ("tool
-- extras"), the workspace's own pick of tools set from the admin area, and
-- where each tool comes from in the list of workspaces.
--
-- Same shape as plan_grants (20261226000100_platform_admin.sql): no client
-- can read or write the table; members learn their workspace's running
-- extras from workspace_tool_grants() (without the note); the worker and
-- public pages read it with the service role, by workspace; admins change it
-- only through admin_* functions that check private.is_platform_admin() and
-- leave a row in private.admin_audit.
--
-- What an extra opens is decided in the app, by the one resolver
-- (lib/entitlements.ts): a running extra counts like a tool the plan
-- includes, only while the workspace has a plan, and never makes a
-- read-only workspace writable.

-- ---------------------------------------------------------------------------
-- Tool extras
-- ---------------------------------------------------------------------------

create table public.tool_grants (
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  -- A tool (lib/modules.ts) or an optional feature (`Feature` in
  -- lib/entitlements.ts) that has its own key.
  tool text not null check (tool in (
    'messages', 'dashboard', 'helpdesk', 'bookings', 'social', 'stock', 'shipping',
    'mcp', 'michaels', 'texts', 'eventbrite')),
  -- Null: until someone ends it.
  ends_at timestamptz,
  note text not null check (char_length(btrim(note)) between 1 and 500),
  granted_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (tenant_id, tool)
);

alter table public.tool_grants enable row level security;
revoke all on public.tool_grants from public, anon, authenticated, service_role;
grant select on public.tool_grants to service_role;

create trigger tool_grants_touch_updated_at
  before update on public.tool_grants
  for each row execute function private.touch_updated_at();

-- What the entitlement resolver needs to know about a member's own
-- workspace: its running extras.
create function public.workspace_tool_grants(p_tenant_id uuid)
returns table (tool text, ends_at timestamptz)
language sql stable security definer set search_path = ''
as $$
  select g.tool, g.ends_at
  from public.tool_grants g
  where g.tenant_id = p_tenant_id
    and g.tenant_id in (select private.user_tenant_ids())
    and (g.ends_at is null or g.ends_at > now())
  order by g.tool;
$$;

-- A workspace with a running plan grant or a running extra is never purged:
-- someone here chose to keep giving it something, and deleting is for good.
create or replace function public.purge_expired_tenants()
returns int
language plpgsql security definer set search_path = ''
as $$
declare
  v_count int;
begin
  delete from public.tenants t
  using public.subscriptions s
  where s.tenant_id = t.id
    and s.status in ('canceled', 'incomplete_expired')
    and s.purge_after is not null
    and s.purge_after < now()
    and not exists (
      select 1 from public.plan_grants g
      where g.tenant_id = t.id and (g.ends_at is null or g.ends_at > now())
    )
    and not exists (
      select 1 from public.tool_grants x
      where x.tenant_id = t.id and (x.ends_at is null or x.ends_at > now())
    );
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- ---------------------------------------------------------------------------
-- The tools a workspace may pick, on plans with a choice (Starter)
-- ---------------------------------------------------------------------------

-- Every tool but the two Starter always has. Settings → Billing offers all
-- five (lib/modules.ts less the plan's includedModules); the earlier list
-- here left out Stock and Shipping, so picking either failed to save.
create function private.choosable_modules()
returns text[]
language sql immutable set search_path = ''
as $$
  select array['helpdesk', 'bookings', 'social', 'stock', 'shipping']::text[];
$$;
revoke all on function private.choosable_modules() from public;
grant execute on function private.choosable_modules() to authenticated;

create or replace function public.choose_modules(p_tenant_id uuid, p_modules text[])
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not private.has_tenant_role(p_tenant_id, array['owner', 'admin']::public.membership_role[]) then
    raise exception 'Only owners and admins can change this' using errcode = '42501';
  end if;
  if not coalesce(p_modules, '{}') <@ private.choosable_modules() then
    raise exception 'That tool is not one you can choose' using errcode = '22023';
  end if;
  update public.subscriptions s set selected_modules = coalesce(p_modules, '{}')
  where s.tenant_id = p_tenant_id;
  update public.plan_grants g set selected_modules = coalesce(p_modules, '{}')
  where g.tenant_id = p_tenant_id and (g.ends_at is null or g.ends_at > now());
  perform private.log_audit(p_tenant_id, 'plan.modules_chosen', 'subscription', p_tenant_id::text,
    jsonb_build_object('modules', p_modules));
end;
$$;

-- ---------------------------------------------------------------------------
-- Reads: the list and the workspace page learn of extras
-- ---------------------------------------------------------------------------

-- Same as before, plus `extras`: the tools on a running extra, so the list's
-- entitlements come from the same facts as the workspace's own.
drop function public.admin_list_workspaces();
create function public.admin_list_workspaces()
returns table (
  tenant_id uuid,
  name text,
  slug text,
  created_at timestamptz,
  owner_email text,
  member_count int,
  plan text,
  status text,
  trial_end timestamptz,
  current_period_end timestamptz,
  cancel_at_period_end boolean,
  grant_plan text,
  grant_ends_at timestamptz,
  extras text[],
  connections jsonb,
  last_synced_at timestamptz,
  failed_jobs_7d int,
  ai_tokens_month bigint
)
language plpgsql stable security definer set search_path = ''
as $$
#variable_conflict use_column
begin
  perform private.require_platform_admin();
  return query
  select
    t.id,
    t.name,
    t.slug,
    t.created_at,
    (select u.email::text
       from public.memberships m join auth.users u on u.id = m.user_id
      where m.tenant_id = t.id and m.role = 'owner'
      order by m.created_at, u.email
      limit 1),
    (select count(*)::int from public.memberships m where m.tenant_id = t.id),
    s.plan::text,
    s.status::text,
    s.trial_end,
    s.current_period_end,
    s.cancel_at_period_end,
    g.plan::text,
    g.ends_at,
    coalesce((
      select array_agg(x.tool order by x.tool)
        from public.tool_grants x
       where x.tenant_id = t.id and (x.ends_at is null or x.ends_at > now())
    ), '{}'::text[]),
    coalesce((
      select jsonb_agg(
               jsonb_build_object(
                 'provider', c.provider,
                 'health', private.connection_health(c.status, c.last_error))
               order by c.provider)
        from public.connections c
       where c.tenant_id = t.id and c.status <> 'disconnected'
    ), '[]'::jsonb),
    (select max(c.last_synced_at) from public.connections c where c.tenant_id = t.id),
    (select count(*)::int from public.sync_jobs j
      where j.tenant_id = t.id and j.status = 'failed'
        and j.finished_at > now() - interval '7 days'),
    (select coalesce(sum(e.quantity), 0)::bigint from public.usage_events e
      where e.tenant_id = t.id and e.type = 'ai_tokens'
        and e.occurred_at >= private.usage_month_start())
  from public.tenants t
  left join public.subscriptions s on s.tenant_id = t.id
  left join public.plan_grants g on g.tenant_id = t.id
  order by t.created_at desc;
end;
$$;

-- The workspace page's document, plus `extras`: every extra row, running or
-- past its end date, with who gave it and why.
create or replace function public.admin_workspace(p_tenant_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_tenant public.tenants;
begin
  perform private.require_platform_admin();
  select * into v_tenant from public.tenants t where t.id = p_tenant_id;
  if not found then
    return null;
  end if;

  return jsonb_build_object(
    'workspace', jsonb_build_object(
      'id', v_tenant.id, 'name', v_tenant.name, 'slug', v_tenant.slug,
      'timezone', v_tenant.timezone, 'currency', v_tenant.currency,
      'created_at', v_tenant.created_at),
    'members', coalesce((
      select jsonb_agg(
               jsonb_build_object('email', u.email::text, 'role', m.role, 'joined_at', m.created_at)
               order by m.created_at, u.email)
        from public.memberships m join auth.users u on u.id = m.user_id
       where m.tenant_id = p_tenant_id
    ), '[]'::jsonb),
    'subscription', (
      select jsonb_build_object(
               'plan', s.plan, 'status', s.status,
               'stripe_customer_id', s.stripe_customer_id,
               'stripe_subscription_id', s.stripe_subscription_id,
               'trial_end', s.trial_end, 'current_period_end', s.current_period_end,
               'cancel_at_period_end', s.cancel_at_period_end,
               'ended_at', s.ended_at, 'purge_after', s.purge_after,
               'selected_modules', s.selected_modules)
        from public.subscriptions s where s.tenant_id = p_tenant_id
    ),
    'grant', (
      select jsonb_build_object(
               'plan', g.plan, 'ends_at', g.ends_at, 'note', g.note,
               'selected_modules', g.selected_modules, 'granted_at', g.updated_at,
               'granted_by', (select u.email::text from auth.users u where u.id = g.granted_by))
        from public.plan_grants g where g.tenant_id = p_tenant_id
    ),
    'extras', coalesce((
      select jsonb_agg(
               jsonb_build_object(
                 'tool', x.tool, 'ends_at', x.ends_at, 'note', x.note,
                 'granted_at', x.updated_at,
                 'granted_by', (select u.email::text from auth.users u where u.id = x.granted_by))
               order by x.tool)
        from public.tool_grants x where x.tenant_id = p_tenant_id
    ), '[]'::jsonb),
    'connections', coalesce((
      select jsonb_agg(
               jsonb_build_object(
                 'id', c.id, 'provider', c.provider, 'status', c.status,
                 'health', private.connection_health(c.status, c.last_error),
                 'last_synced_at', c.last_synced_at, 'last_error', c.last_error,
                 'connected_at', c.created_at)
               order by c.provider)
        from public.connections c where c.tenant_id = p_tenant_id
    ), '[]'::jsonb),
    -- Never the payload or cursor: those can hold what a customer bought.
    'jobs', coalesce((
      select jsonb_agg(
               jsonb_build_object(
                 'id', j.id, 'provider', j.provider, 'type', j.type, 'topic', j.topic,
                 'status', j.status, 'attempts', j.attempts, 'error', j.error,
                 'created_at', j.created_at, 'finished_at', j.finished_at)
               order by j.created_at desc, j.id desc)
        from (
          select * from public.sync_jobs q
           where q.tenant_id = p_tenant_id
           order by q.created_at desc, q.id desc
           limit 30
        ) j
    ), '[]'::jsonb),
    'failed_jobs_7d', (
      select count(*)::int from public.sync_jobs j
       where j.tenant_id = p_tenant_id and j.status = 'failed'
         and j.finished_at > now() - interval '7 days'),
    'counts', jsonb_build_object(
      'orders', (select count(*) from public.orders x where x.tenant_id = p_tenant_id),
      'tickets', (select count(*) from public.tickets x where x.tenant_id = p_tenant_id),
      'bookings', (select count(*) from public.bookings x where x.tenant_id = p_tenant_id),
      'posts', (select count(*) from public.social_posts x where x.tenant_id = p_tenant_id),
      'stock_items', (select count(*) from public.stock_items x where x.tenant_id = p_tenant_id),
      'parcels', (select count(*) from public.shipments x where x.tenant_id = p_tenant_id)),
    'ai_tokens_month', (
      select coalesce(sum(e.quantity), 0)::bigint from public.usage_events e
       where e.tenant_id = p_tenant_id and e.type = 'ai_tokens'
         and e.occurred_at >= private.usage_month_start()),
    'audit', coalesce((
      select jsonb_agg(
               jsonb_build_object(
                 'id', a.id, 'admin_email', a.admin_email, 'action', a.action,
                 'details', a.details, 'note', a.note, 'created_at', a.created_at)
               order by a.created_at desc, a.id desc)
        from (
          select * from private.admin_audit q
           where q.tenant_id = p_tenant_id
           order by q.created_at desc, q.id desc
           limit 100
        ) a
    ), '[]'::jsonb)
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Writes: each one leaves an audit row
-- ---------------------------------------------------------------------------

-- Gives a workspace one tool on top of its plan, or changes the end date of
-- the one it has.
create function public.admin_set_tool_grant(
  p_tenant_id uuid,
  p_tool text,
  p_ends_at timestamptz,
  p_note text
)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_before jsonb;
begin
  perform private.require_platform_admin();
  if not exists (select 1 from public.tenants t where t.id = p_tenant_id) then
    raise exception 'No such workspace' using errcode = '22023';
  end if;
  if p_tool is null or p_tool not in (
    'messages', 'dashboard', 'helpdesk', 'bookings', 'social', 'stock', 'shipping',
    'mcp', 'michaels', 'texts', 'eventbrite') then
    raise exception 'Unknown tool' using errcode = '22023';
  end if;
  if coalesce(btrim(p_note), '') = '' then
    raise exception 'A note is needed' using errcode = '22023';
  end if;
  if char_length(btrim(p_note)) > 500 then
    raise exception 'The note is too long' using errcode = '22023';
  end if;
  if p_ends_at is not null and p_ends_at <= now() then
    raise exception 'The end date must be in the future' using errcode = '22023';
  end if;

  select jsonb_build_object('ends_at', x.ends_at) into v_before
  from public.tool_grants x where x.tenant_id = p_tenant_id and x.tool = p_tool;

  insert into public.tool_grants (tenant_id, tool, ends_at, note, granted_by)
  values (p_tenant_id, p_tool, p_ends_at, btrim(p_note), (select auth.uid()))
  on conflict (tenant_id, tool) do update
    set ends_at = excluded.ends_at, note = excluded.note, granted_by = excluded.granted_by;

  perform private.log_admin_action(
    p_tenant_id, 'tool_grant.set',
    jsonb_build_object('tool', p_tool, 'ends_at', p_ends_at, 'before', v_before),
    p_note);
end;
$$;

-- Ends one extra now. False when there was none to end.
create function public.admin_end_tool_grant(p_tenant_id uuid, p_tool text, p_note text)
returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v_before jsonb;
begin
  perform private.require_platform_admin();
  if coalesce(btrim(p_note), '') = '' then
    raise exception 'A note is needed' using errcode = '22023';
  end if;
  delete from public.tool_grants x where x.tenant_id = p_tenant_id and x.tool = p_tool
  returning jsonb_build_object('ends_at', x.ends_at) into v_before;
  if v_before is null then
    return false;
  end if;
  perform private.log_admin_action(
    p_tenant_id, 'tool_grant.ended',
    jsonb_build_object('tool', p_tool, 'before', v_before), p_note);
  return true;
end;
$$;

-- Sets the workspace's own pick of tools (Starter's choice), as Settings →
-- Billing does: on its subscription, and on its running plan grant if it has
-- one. How many it may pick is the plan's (lib/billing/plans.ts), checked by
-- the app as the billing page checks it; here, only which tools can be picked
-- at all. The workspace can still change it itself afterwards.
create function public.admin_set_chosen_modules(
  p_tenant_id uuid,
  p_modules text[],
  p_note text
)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_modules text[] := coalesce(p_modules, '{}');
  v_before text[];
  v_found boolean := false;
begin
  perform private.require_platform_admin();
  if not exists (select 1 from public.tenants t where t.id = p_tenant_id) then
    raise exception 'No such workspace' using errcode = '22023';
  end if;
  if not v_modules <@ private.choosable_modules() then
    raise exception 'That tool is not one a workspace can choose' using errcode = '22023';
  end if;
  if cardinality(v_modules) <> (select count(distinct m) from unnest(v_modules) m) then
    raise exception 'A tool is listed twice' using errcode = '22023';
  end if;
  if coalesce(btrim(p_note), '') = '' then
    raise exception 'A note is needed' using errcode = '22023';
  end if;
  if char_length(btrim(p_note)) > 500 then
    raise exception 'The note is too long' using errcode = '22023';
  end if;

  select g.selected_modules into v_before
  from public.plan_grants g
  where g.tenant_id = p_tenant_id and (g.ends_at is null or g.ends_at > now());
  if found then
    v_found := true;
  else
    select s.selected_modules into v_before
    from public.subscriptions s where s.tenant_id = p_tenant_id;
    v_found := found;
  end if;
  if not v_found then
    raise exception 'This workspace has no plan to pick tools for' using errcode = '22023';
  end if;

  update public.subscriptions s set selected_modules = v_modules
  where s.tenant_id = p_tenant_id;
  update public.plan_grants g set selected_modules = v_modules
  where g.tenant_id = p_tenant_id and (g.ends_at is null or g.ends_at > now());

  perform private.log_admin_action(
    p_tenant_id, 'chosen_modules.set',
    jsonb_build_object('modules', to_jsonb(v_modules), 'before', to_jsonb(v_before)),
    p_note);
end;
$$;

-- ---------------------------------------------------------------------------
-- Grants: signed-in people may call these; each checks the caller itself.
-- ---------------------------------------------------------------------------

do $$
declare
  fn text;
begin
  foreach fn in array array[
    'public.workspace_tool_grants(uuid)',
    'public.admin_list_workspaces()',
    'public.admin_set_tool_grant(uuid, text, timestamptz, text)',
    'public.admin_end_tool_grant(uuid, text, text)',
    'public.admin_set_chosen_modules(uuid, text[], text)'
  ]
  loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', fn);
    execute format('grant execute on function %s to authenticated', fn);
  end loop;
end;
$$;
