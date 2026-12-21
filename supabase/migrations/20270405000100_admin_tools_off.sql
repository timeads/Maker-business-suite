-- Platform admin: tools switched off for one workspace, whatever its plan
-- (and any extra) would give it. For a client who only needs some of the
-- suite: their menu, pages and the worker leave the other tools alone.
--
-- Same shape as tool_grants (20270310000100_admin_tool_extras.sql): no
-- client can read or write the table; members learn their own workspace's
-- list from workspace_tools_off(); the worker and public pages read it with
-- the service role, by workspace; admins change it only through
-- admin_set_tools_off(), which checks private.is_platform_admin() and leaves
-- a row in private.admin_audit.
--
-- What a switch does is decided in the app, by the one resolver
-- (lib/entitlements.ts): a tool switched off is off for everyone in the
-- workspace, and the features that come with it (Bookings: texts and
-- Eventbrite; Stock: Michaels) go with it. Home and Messages can't be
-- switched off. Nothing in the workspace is deleted: switching a tool back
-- on brings back everything as it was.

create table public.tools_off (
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  tool text not null check (tool in (
    'dashboard', 'helpdesk', 'bookings', 'social', 'stock', 'shipping', 'website')),
  note text not null check (char_length(btrim(note)) between 1 and 500),
  set_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (tenant_id, tool)
);

alter table public.tools_off enable row level security;
revoke all on public.tools_off from public, anon, authenticated, service_role;
grant select on public.tools_off to service_role;

-- What the entitlement resolver needs to know about a member's own
-- workspace: the tools switched off (never the note).
create function public.workspace_tools_off(p_tenant_id uuid)
returns table (tool text)
language sql stable security definer set search_path = ''
as $$
  select o.tool
  from public.tools_off o
  where o.tenant_id = p_tenant_id
    and o.tenant_id in (select private.user_tenant_ids())
  order by o.tool;
$$;

-- The admin pages: one workspace's switches, with who set them and why.
create function public.admin_tools_off(p_tenant_id uuid)
returns table (tool text, note text, set_at timestamptz, set_by text)
language plpgsql stable security definer set search_path = ''
as $$
#variable_conflict use_column
begin
  perform private.require_platform_admin();
  return query
  select o.tool, o.note, o.created_at,
         (select u.email::text from auth.users u where u.id = o.set_by)
  from public.tools_off o
  where o.tenant_id = p_tenant_id
  order by o.tool;
end;
$$;

-- The admin list: every workspace's switched-off tools.
create function public.admin_all_tools_off()
returns table (tenant_id uuid, tools text[])
language plpgsql stable security definer set search_path = ''
as $$
#variable_conflict use_column
begin
  perform private.require_platform_admin();
  return query
  select o.tenant_id, array_agg(o.tool order by o.tool)
  from public.tools_off o
  group by o.tenant_id;
end;
$$;

-- Sets the whole list of tools switched off for a workspace: tools not named
-- come back on. One audit row with the list before and after.
create function public.admin_set_tools_off(p_tenant_id uuid, p_tools text[], p_note text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_tools text[] := coalesce(p_tools, '{}');
  v_before text[];
begin
  perform private.require_platform_admin();
  if not exists (select 1 from public.tenants t where t.id = p_tenant_id) then
    raise exception 'No such workspace' using errcode = '22023';
  end if;
  if not v_tools <@ array['dashboard', 'helpdesk', 'bookings', 'social', 'stock', 'shipping', 'website'] then
    raise exception 'That tool can''t be switched off' using errcode = '22023';
  end if;
  if cardinality(v_tools) <> (select count(distinct m) from unnest(v_tools) m) then
    raise exception 'A tool is listed twice' using errcode = '22023';
  end if;
  if coalesce(btrim(p_note), '') = '' then
    raise exception 'A note is needed' using errcode = '22023';
  end if;
  if char_length(btrim(p_note)) > 500 then
    raise exception 'The note is too long' using errcode = '22023';
  end if;

  select coalesce(array_agg(o.tool order by o.tool), '{}') into v_before
  from public.tools_off o where o.tenant_id = p_tenant_id;

  delete from public.tools_off o
  where o.tenant_id = p_tenant_id and not (o.tool = any (v_tools));
  insert into public.tools_off (tenant_id, tool, note, set_by)
  select p_tenant_id, t, btrim(p_note), (select auth.uid())
  from unnest(v_tools) t
  on conflict (tenant_id, tool) do nothing;

  perform private.log_admin_action(
    p_tenant_id, 'tools_off.set',
    jsonb_build_object(
      'tools', to_jsonb(array(select t from unnest(v_tools) t order by t)),
      'before', to_jsonb(v_before)),
    p_note);
end;
$$;

do $$
declare
  fn text;
begin
  foreach fn in array array[
    'public.workspace_tools_off(uuid)',
    'public.admin_tools_off(uuid)',
    'public.admin_all_tools_off()',
    'public.admin_set_tools_off(uuid, text[], text)'
  ]
  loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', fn);
    execute format('grant execute on function %s to authenticated', fn);
  end loop;
end;
$$;
