-- Videos from apps for some of a workspace's brands only.
--
-- The config `social` / `video_sources` can name the brands its apps are for
-- (`brands`: ids). None named means every brand, as before. The database
-- holds it: a video asked for, the autopilot, and the studio's drafts, which
-- until now always went to the main brand.

create function private.video_brand_on(p_tenant_id uuid, p_brand_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select not exists (
    select 1 from public.configs c
    where c.tenant_id = p_tenant_id and c.module = 'social' and c.key = 'video_sources'
      and jsonb_typeof(c.body -> 'brands') = 'array' and c.body -> 'brands' <> '[]'::jsonb
      and not (c.body -> 'brands') ? p_brand_id::text
  );
$$;
revoke all on function private.video_brand_on(uuid, uuid) from public;

-- The brand a video is for when nobody named one: the main brand if the apps
-- are for it, else the first they are for, by name (twin of `videoBrand`).
create function private.video_brand(p_tenant_id uuid)
returns uuid
language sql stable security definer set search_path = ''
as $$
  select b.id from public.brands b
  where b.tenant_id = p_tenant_id and b.archived_at is null
    and private.video_brand_on(p_tenant_id, b.id)
  order by b.is_default desc, lower(b.name), b.id
  limit 1;
$$;
revoke all on function private.video_brand(uuid) from public;

-- As before (20270406000100_social_video_sources.sql), for the apps' brands only.
create or replace function public.request_video_render(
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
  where b.tenant_id = p_tenant_id and b.archived_at is null and b.id = p_brand_id;
  if p_brand_id is not null and v_brand is null then
    raise exception 'Brand not found' using errcode = 'P0002';
  end if;
  if p_brand_id is not null and not private.video_brand_on(p_tenant_id, p_brand_id) then
    raise exception 'brand_off' using errcode = 'P0001';
  end if;
  v_brand := coalesce(v_brand, private.video_brand(p_tenant_id));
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

-- As before (20270408000100_social_autopilot.sql), leaving out a brand the apps aren't for.
create or replace function private.social_autopilot_rows()
returns table (
  tenant_id uuid, brand_id uuid, days int[], at_time time, sources text[], length_s int,
  tz text, saved_at timestamptz
)
language sql stable security definer set search_path = ''
as $$
  select c.tenant_id, b.id,
    array(select d::int from jsonb_array_elements_text(e -> 'days') d where d ~ '^[0-6]$'),
    (e ->> 'time')::time,
    array(select s from jsonb_array_elements_text(e -> 'sources') s
          where private.video_source_on(c.tenant_id, s)),
    case when e ->> 'length' = '30' then 30 else 15 end,
    t.timezone, c.updated_at
  from public.configs c
  join public.tenants t on t.id = c.tenant_id
  cross join lateral jsonb_array_elements(
    case when jsonb_typeof(c.body -> 'brands') = 'array' then c.body -> 'brands'
         else '[]'::jsonb end) e
  join public.brands b on b.tenant_id = c.tenant_id and b.archived_at is null
    and b.id::text = e ->> 'brand_id' and private.video_brand_on(c.tenant_id, b.id)
  where c.module = 'social' and c.key = 'autopilot'
    and jsonb_typeof(e) = 'object' and e -> 'on' = 'true'::jsonb
    and jsonb_typeof(e -> 'days') = 'array' and jsonb_typeof(e -> 'sources') = 'array'
    and coalesce(e ->> 'time', '') ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$';
$$;

-- As before (20270417000100_social_studio_films.sql), filed under the brand the apps are for.
create or replace function public.file_social_studio_draft(
  p_tenant_id uuid, p_asset_id uuid, p_caption text, p_cover_ms integer default null
)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_brand uuid;
  v_id uuid;
begin
  perform private.require_member(p_tenant_id);
  perform private.require_tool(p_tenant_id, 'social');
  if p_cover_ms is not null and p_cover_ms not between 0 and 3600000 then
    raise exception 'cover_not_valid' using errcode = '22023';
  end if;
  -- The row's lock makes a second press wait, then find the first one's draft.
  perform 1 from public.social_assets a
  where a.id = p_asset_id and a.tenant_id = p_tenant_id and not a.hidden
    and a.mime_type like 'video/%'
  for update;
  if not found then
    raise exception 'Video not found' using errcode = 'P0002';
  end if;
  select p.id into v_id from public.social_posts p
  where p.tenant_id = p_tenant_id and p.asset_ids = array[p_asset_id]
  order by p.created_at limit 1;
  if v_id is not null then
    return v_id;
  end if;
  v_brand := coalesce(private.video_brand(p_tenant_id), (
    select b.id from public.brands b where b.tenant_id = p_tenant_id and b.is_default));

  update public.social_assets a set cover_ms = p_cover_ms where a.id = p_asset_id;
  insert into public.social_posts
    (tenant_id, brand_id, caption, asset_id, asset_ids, channels, status, created_by)
  values
    (p_tenant_id, v_brand, left(btrim(coalesce(p_caption, '')), 2200), p_asset_id,
     array[p_asset_id],
     private.social_draft_channels(p_tenant_id, v_brand, true)
       || case when exists (
            select 1 from public.social_accounts a
            where a.tenant_id = p_tenant_id and a.brand_id = v_brand
              and a.active and a.network = 'tiktok'
          ) then array['tiktok'] else '{}'::text[] end,
     'draft', (select auth.uid()))
  returning id into v_id;
  return v_id;
end;
$$;

-- As before (20270420000100_social_autopilot_automatic.sql), never "automatic" for a brand the
-- apps aren't for.
create or replace function private.social_autopilot_mode(p_tenant_id uuid, p_brand_id uuid)
returns text
language sql stable security definer set search_path = ''
as $$
  select coalesce((
    select 'automatic'
    from public.configs c
    cross join lateral jsonb_array_elements(
      case when jsonb_typeof(c.body -> 'brands') = 'array' then c.body -> 'brands'
           else '[]'::jsonb end) e
    where c.tenant_id = p_tenant_id and c.module = 'social' and c.key = 'autopilot'
      and jsonb_typeof(e) = 'object' and e ->> 'brand_id' = p_brand_id::text
      and e -> 'on' = 'true'::jsonb and e ->> 'mode' = 'automatic'
      and private.video_brand_on(p_tenant_id, p_brand_id)
    limit 1), 'ask');
$$;

-- Taking the apps away from a brand is like taking it off Automatic: what the
-- autopilot scheduled for it and hasn't sent goes back to Review.
create trigger configs_video_brands_saved
  after insert or update on public.configs
  for each row when (new.module = 'social' and new.key = 'video_sources')
  execute function private.social_autopilot_setting_saved();
