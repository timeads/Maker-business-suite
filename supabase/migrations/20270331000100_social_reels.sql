-- Reels from a project's photos and clips (docs/reels-plan.md, step 1).
--
--   * `reel_renders`: one row per "Make a reel" press. The worker claims it,
--     hands the render service short-lived links to the project's own files
--     and one upload link, checks the video that comes back, and files it as
--     an asset on the project with ONE draft post. Nothing is ever scheduled
--     or posted by itself.
--   * The plan's monthly allowance lives in code (lib/billing/plans.ts), so
--     asking is a service-role function the server action calls once it has
--     checked the person and the plan; the function checks the person again.
--   * A reel the service made is an asset with `source_ref` 'reel:<render>',
--     so it is never used as material for the next reel.

create table public.reel_renders (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  project_id uuid references public.social_projects (id) on delete set null,
  brand_id uuid references public.brands (id) on delete set null,
  length_s int not null check (length_s in (15, 30)),
  status text not null default 'queued'
    check (status in ('queued', 'working', 'done', 'failed')),
  -- Why it didn't work, in our words.
  problem text not null default '' check (char_length(problem) <= 400),
  asset_id uuid references public.social_assets (id) on delete set null,
  post_id uuid references public.social_posts (id) on delete set null,
  requested_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz
);
create index reel_renders_tenant_idx on public.reel_renders (tenant_id, created_at desc);
create index reel_renders_project_idx on public.reel_renders (project_id, created_at desc);
create index reel_renders_waiting_idx on public.reel_renders (created_at)
  where status in ('queued', 'working');
alter table public.reel_renders enable row level security;
create policy "members read their reels" on public.reel_renders
  for select to authenticated using (tenant_id in (select private.user_tenant_ids()));
create policy "only people with the tool read it" on public.reel_renders as restrictive
  for select to authenticated
  using (tenant_id in (select private.tool_tenant_ids(array['social']::text[])));
create trigger tool_write_guard before insert or update or delete on public.reel_renders
  for each row execute function private.tool_write_guard('social');
revoke all on public.reel_renders from public, anon, authenticated, service_role;
grant select on public.reel_renders to authenticated, service_role;

-- The photos and clips a project's reel can be made from: the project's own,
-- in sight, not artwork, and not a reel made earlier.
create function private.reel_material_count(p_tenant_id uuid, p_project_id uuid)
returns int
language sql stable security definer set search_path = ''
as $$
  select count(*)::int from public.social_assets a
  where a.tenant_id = p_tenant_id and a.project_id = p_project_id
    and not a.hidden and a.role is distinct from 'artwork'
    and (a.mime_type like 'image/%' or a.mime_type like 'video/%')
    and coalesce(a.source_ref, '') not like 'reel:%';
$$;
revoke all on function private.reel_material_count(uuid, uuid) from public;

-- Reels asked for this month, on the workspace's own calendar. One that
-- failed doesn't count: that was ours to get right.
create function private.reels_this_month(p_tenant_id uuid)
returns int
language sql stable security definer set search_path = ''
as $$
  select count(*)::int from public.reel_renders r
  join public.tenants t on t.id = r.tenant_id
  where r.tenant_id = p_tenant_id and r.status <> 'failed'
    and (r.created_at at time zone t.timezone)
        >= date_trunc('month', now() at time zone t.timezone);
$$;
revoke all on function private.reels_this_month(uuid) from public;

-- For the project page: how many reels this month so far.
create function public.reels_this_month(p_tenant_id uuid)
returns int
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform private.require_member(p_tenant_id);
  perform private.require_tool(p_tenant_id, 'social');
  return private.reels_this_month(p_tenant_id);
end;
$$;

-- Asks for a reel. Called by the server once it has checked the person and
-- the plan's allowance; checked again here, for the person named.
create function public.request_reel_render(
  p_tenant_id uuid, p_user_id uuid, p_project_id uuid, p_brand_id uuid, p_length int,
  p_monthly_limit int
)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_brand uuid;
  v_id uuid;
begin
  if not coalesce((
    select private.tool_allowed(m.role, t.tools_per_person, mt.tools, 'social')
    from public.memberships m
    join public.tenants t on t.id = m.tenant_id
    left join public.member_tools mt on mt.tenant_id = m.tenant_id and mt.user_id = m.user_id
    where m.tenant_id = p_tenant_id and m.user_id = p_user_id
  ), false) then
    raise exception 'That tool isn''t open to you in this workspace' using errcode = '42501';
  end if;
  if p_length is null or p_length not in (15, 30) then
    raise exception 'bad_length' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.social_projects p
    where p.id = p_project_id and p.tenant_id = p_tenant_id and p.archived_at is null
  ) then
    raise exception 'Project not found' using errcode = 'P0002';
  end if;
  select b.id into v_brand from public.brands b
  where b.tenant_id = p_tenant_id and b.archived_at is null
    and (b.id = p_brand_id or (p_brand_id is null and b.is_default))
  limit 1;
  if v_brand is null then
    raise exception 'Brand not found' using errcode = 'P0002';
  end if;
  if private.reel_material_count(p_tenant_id, p_project_id) < 2 then
    raise exception 'not_enough_material' using errcode = 'P0001';
  end if;
  -- One ask at a time per workspace, so two presses can't both slip under.
  perform 1 from public.tenants t where t.id = p_tenant_id for update;
  if (select count(*) from public.reel_renders r
      where r.tenant_id = p_tenant_id and r.status in ('queued', 'working')) >= 2 then
    raise exception 'too_many_waiting' using errcode = 'P0001';
  end if;
  if private.reels_this_month(p_tenant_id) >= greatest(coalesce(p_monthly_limit, 0), 0) then
    raise exception 'monthly_limit' using errcode = 'P0001';
  end if;
  insert into public.reel_renders (tenant_id, project_id, brand_id, length_s, requested_by)
  values (p_tenant_id, p_project_id, v_brand, p_length, p_user_id)
  returning id into v_id;
  return v_id;
end;
$$;

-- The worker's claim. A reel left working for thirty minutes was never
-- finished (the worker stopped): it is written down as failed and not made
-- again by itself. Then the oldest waiting reels are handed out once each.
create function public.claim_reel_renders(p_limit int default 1)
returns table (
  id uuid, tenant_id uuid, project_id uuid, brand_id uuid, length_s int, requested_by uuid
)
language plpgsql security definer set search_path = ''
as $$
begin
  update public.reel_renders r
  set status = 'failed', finished_at = now(),
      problem = 'This reel didn''t finish. Try making it again.'
  where r.status = 'working' and r.started_at < now() - interval '30 minutes';

  return query
  with due as (
    select r.id from public.reel_renders r
    where r.status = 'queued'
    order by r.created_at
    limit greatest(1, least(coalesce(p_limit, 1), 5))
    for update of r skip locked
  )
  update public.reel_renders r set status = 'working', started_at = now()
  from due where r.id = due.id
  returning r.id, r.tenant_id, r.project_id, r.brand_id, r.length_s, r.requested_by;
end;
$$;

-- Files the finished video: it goes on the project as a reel, with ONE draft
-- post carrying it alone. The worker checked the file before this. A second
-- call for the same reel finds the first one's post.
create function public.file_social_reel_draft(p_render_id uuid, p_asset_id uuid, p_caption text)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_render public.reel_renders%rowtype;
  v_brand uuid;
  v_caption text := left(btrim(coalesce(p_caption, '')), 2200);
  v_id uuid;
begin
  select * into v_render from public.reel_renders r where r.id = p_render_id for update;
  if not found then
    raise exception 'Reel not found' using errcode = 'P0002';
  end if;
  if v_render.post_id is not null then
    return v_render.post_id;
  end if;
  if v_render.status <> 'working' then
    raise exception 'reel_not_working' using errcode = 'P0001';
  end if;
  if v_render.project_id is null or not exists (
    select 1 from public.social_projects p
    where p.id = v_render.project_id and p.tenant_id = v_render.tenant_id
      and p.archived_at is null
  ) then
    raise exception 'Project not found' using errcode = 'P0002';
  end if;
  if not exists (
    select 1 from public.social_assets a
    where a.id = p_asset_id and a.tenant_id = v_render.tenant_id and not a.hidden
      and a.mime_type = 'video/mp4' and a.source_ref is null
  ) then
    raise exception 'Video not found' using errcode = 'P0002';
  end if;
  select b.id into v_brand from public.brands b
  where b.tenant_id = v_render.tenant_id and b.archived_at is null
    and (b.id = v_render.brand_id or b.is_default)
  order by (b.id is not distinct from v_render.brand_id) desc
  limit 1;
  if v_brand is null then
    select b.id into v_brand from public.brands b
    where b.tenant_id = v_render.tenant_id and b.is_default limit 1;
  end if;

  update public.social_assets a
  set project_id = v_render.project_id, title = 'Reel',
      source_ref = 'reel:' || v_render.id::text
  where a.id = p_asset_id;

  insert into public.social_posts
    (tenant_id, brand_id, caption, asset_id, asset_ids, channels, status, project_id,
     created_by)
  values
    (v_render.tenant_id, v_brand, v_caption, p_asset_id, array[p_asset_id],
     private.social_draft_channels(v_render.tenant_id, v_brand, true),
     'draft', v_render.project_id, v_render.requested_by)
  returning id into v_id;

  update public.reel_renders r set asset_id = p_asset_id, post_id = v_id
  where r.id = p_render_id;
  return v_id;
end;
$$;

-- How a claimed reel went. A finished one needs its draft filed first.
create function public.finish_reel_render(p_render_id uuid, p_ok boolean, p_problem text)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if p_ok and not exists (
    select 1 from public.reel_renders r where r.id = p_render_id and r.post_id is not null
  ) then
    raise exception 'A finished reel needs its draft' using errcode = '22023';
  end if;
  update public.reel_renders r
  set status = case when p_ok then 'done' else 'failed' end,
      problem = case when p_ok then '' else left(coalesce(nullif(btrim(p_problem), ''),
        'This reel couldn''t be made.'), 400) end,
      finished_at = now()
  where r.id = p_render_id and r.status = 'working';
end;
$$;

revoke all on function public.reels_this_month(uuid) from public, anon;
grant execute on function public.reels_this_month(uuid) to authenticated;
revoke all on function public.request_reel_render(uuid, uuid, uuid, uuid, int, int)
  from public, anon, authenticated;
grant execute on function public.request_reel_render(uuid, uuid, uuid, uuid, int, int)
  to service_role;
revoke all on function public.claim_reel_renders(int) from public, anon, authenticated;
grant execute on function public.claim_reel_renders(int) to service_role;
revoke all on function public.file_social_reel_draft(uuid, uuid, text)
  from public, anon, authenticated;
grant execute on function public.file_social_reel_draft(uuid, uuid, text) to service_role;
revoke all on function public.finish_reel_render(uuid, boolean, text)
  from public, anon, authenticated;
grant execute on function public.finish_reel_render(uuid, boolean, text) to service_role;
