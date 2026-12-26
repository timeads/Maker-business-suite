-- Videos from a video source (docs/social-autopilot.md, step 1).
--
--   * A video source is a reviewed folder in render/sources that makes its own
--     pictures and sound. A video from one is a `reel_renders` row with a
--     `source` and the `recipe` it was made from, and no project. It shares
--     the reels' monthly allowance, queue and draft-only rule.
--   * Which sources a workspace uses is a config (`social` /
--     `video_sources`), read by the database itself when one is asked for.
--   * `checks` is what the render service measured on the finished file, kept
--     whether it passed or not. One that failed never becomes a draft.
--   * The project reels' claim leaves these rows alone, so a worker from
--     before this never picks one up.

alter table public.reel_renders
  add column source text check (source ~ '^[a-z0-9-]{1,40}$'),
  add column recipe jsonb,
  add column checks jsonb,
  add constraint reel_renders_source_has_recipe check (
    (source is null and recipe is null)
    or (source is not null and jsonb_typeof(recipe) = 'object' and project_id is null)
  ),
  add constraint reel_renders_checks_small check (
    checks is null or (jsonb_typeof(checks) = 'object' and pg_column_size(checks) <= 4000)
  );

-- Whether a workspace has switched a source on.
create function private.video_source_on(p_tenant_id uuid, p_source text)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.configs c
    where c.tenant_id = p_tenant_id and c.module = 'social' and c.key = 'video_sources'
      and jsonb_typeof(c.body -> 'sources') = 'array' and (c.body -> 'sources') ? p_source
  );
$$;
revoke all on function private.video_source_on(uuid, text) from public;

-- Asks for a video. Called by the server once it has checked the person, the
-- plan and that the source offers these choices; checked again here.
create function public.request_video_render(
  p_tenant_id uuid, p_user_id uuid, p_brand_id uuid, p_source text, p_preset text,
  p_scene text, p_length int, p_seed int, p_monthly_limit int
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
  if coalesce(p_preset, '') !~ '^[a-z0-9-]{1,40}$' or coalesce(p_scene, '') !~ '^[a-z0-9-]{1,40}$'
     or p_seed is null or p_seed < 1 or p_seed > 2147483646 then
    raise exception 'bad_recipe' using errcode = '22023';
  end if;
  if p_source is null or not private.video_source_on(p_tenant_id, p_source) then
    raise exception 'source_off' using errcode = 'P0001';
  end if;
  select b.id into v_brand from public.brands b
  where b.tenant_id = p_tenant_id and b.archived_at is null
    and (b.id = p_brand_id or (p_brand_id is null and b.is_default))
  limit 1;
  if v_brand is null then
    raise exception 'Brand not found' using errcode = 'P0002';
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
  insert into public.reel_renders (tenant_id, brand_id, length_s, requested_by, source, recipe)
  values (p_tenant_id, v_brand, p_length, p_user_id, p_source,
    jsonb_build_object('preset', p_preset, 'scene', p_scene, 'seed', p_seed))
  returning id into v_id;
  return v_id;
end;
$$;

-- As before (20270331000100_social_reels.sql), for project reels only.
create or replace function public.claim_reel_renders(p_limit int default 1)
returns table (
  id uuid, tenant_id uuid, project_id uuid, brand_id uuid, length_s int, requested_by uuid
)
language plpgsql security definer set search_path = ''
as $$
begin
  update public.reel_renders r
  set status = 'failed', finished_at = now(),
      problem = case when r.source is null
        then 'This reel didn''t finish. Try making it again.'
        else 'This video didn''t finish. Try making it again.' end
  where r.status = 'working' and r.started_at < now() - interval '30 minutes';

  return query
  with due as (
    select r.id from public.reel_renders r
    where r.status = 'queued' and r.source is null
    order by r.created_at
    limit greatest(1, least(coalesce(p_limit, 1), 5))
    for update of r skip locked
  )
  update public.reel_renders r set status = 'working', started_at = now()
  from due where r.id = due.id
  returning r.id, r.tenant_id, r.project_id, r.brand_id, r.length_s, r.requested_by;
end;
$$;

-- The same for videos from a source: each handed out once.
create function public.claim_video_renders(p_limit int default 1)
returns table (
  id uuid, tenant_id uuid, brand_id uuid, length_s int, requested_by uuid, source text,
  recipe jsonb
)
language plpgsql security definer set search_path = ''
as $$
begin
  return query
  with due as (
    select r.id from public.reel_renders r
    where r.status = 'queued' and r.source is not null
    order by r.created_at
    limit greatest(1, least(coalesce(p_limit, 1), 5))
    for update of r skip locked
  )
  update public.reel_renders r set status = 'working', started_at = now()
  from due where r.id = due.id
  returning r.id, r.tenant_id, r.brand_id, r.length_s, r.requested_by, r.source, r.recipe;
end;
$$;

-- What the render service measured on a video being made.
create function public.note_video_checks(p_render_id uuid, p_checks jsonb)
returns void
language sql security definer set search_path = ''
as $$
  update public.reel_renders r set checks = p_checks
  where r.id = p_render_id and r.status = 'working' and r.source is not null;
$$;

-- Files a finished video as ONE draft post carrying it alone. Only one whose
-- checks were written down with nothing wrong. A second call for the same
-- video finds the first one's post.
create function public.file_social_video_draft(
  p_render_id uuid, p_asset_id uuid, p_title text, p_caption text
)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_render public.reel_renders%rowtype;
  v_brand uuid;
  v_id uuid;
begin
  select * into v_render from public.reel_renders r
  where r.id = p_render_id and r.source is not null for update;
  if not found then
    raise exception 'Video not found' using errcode = 'P0002';
  end if;
  if v_render.post_id is not null then
    return v_render.post_id;
  end if;
  if v_render.status <> 'working' then
    raise exception 'video_not_working' using errcode = 'P0001';
  end if;
  if coalesce(v_render.checks -> 'problems', 'null'::jsonb) <> '[]'::jsonb then
    raise exception 'video_not_checked' using errcode = 'P0001';
  end if;
  if not exists (
    select 1 from public.social_assets a
    where a.id = p_asset_id and a.tenant_id = v_render.tenant_id and not a.hidden
      and a.mime_type = 'video/mp4' and a.source_ref is null
  ) then
    raise exception 'Video not found' using errcode = 'P0002';
  end if;
  select b.id into v_brand from public.brands b
  where b.tenant_id = v_render.tenant_id
    and (b.is_default or (b.id = v_render.brand_id and b.archived_at is null))
  order by (b.id is not distinct from v_render.brand_id) desc
  limit 1;

  -- 'reel:' keeps it out of every project reel's material, like a reel.
  update public.social_assets a
  set title = left(btrim(coalesce(p_title, '')), 120),
      source_ref = 'reel:' || v_render.id::text
  where a.id = p_asset_id;

  insert into public.social_posts
    (tenant_id, brand_id, caption, asset_id, asset_ids, channels, status, created_by)
  values
    (v_render.tenant_id, v_brand, left(btrim(coalesce(p_caption, '')), 2200), p_asset_id,
     array[p_asset_id],
     private.social_draft_channels(v_render.tenant_id, v_brand, true)
       || case when exists (
            select 1 from public.social_accounts a
            where a.tenant_id = v_render.tenant_id and a.brand_id = v_brand
              and a.active and a.network = 'tiktok'
          ) then array['tiktok'] else '{}'::text[] end,
     'draft', v_render.requested_by)
  returning id into v_id;

  update public.reel_renders r set asset_id = p_asset_id, post_id = v_id
  where r.id = p_render_id;
  return v_id;
end;
$$;

revoke all on function public.request_video_render(uuid, uuid, uuid, text, text, text, int, int, int)
  from public, anon, authenticated;
grant execute on function
  public.request_video_render(uuid, uuid, uuid, text, text, text, int, int, int) to service_role;
revoke all on function public.claim_video_renders(int) from public, anon, authenticated;
grant execute on function public.claim_video_renders(int) to service_role;
revoke all on function public.note_video_checks(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.note_video_checks(uuid, jsonb) to service_role;
revoke all on function public.file_social_video_draft(uuid, uuid, text, text)
  from public, anon, authenticated;
grant execute on function public.file_social_video_draft(uuid, uuid, text, text) to service_role;
