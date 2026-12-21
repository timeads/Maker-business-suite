-- One post, more formats (docs: CLAUDE.md, Social → "One project, many posts").
--
-- A Story beside a feed post. `social_posts.story_of` points a Story draft
-- at the post it goes with. It is made from that post: its cover slide laid
-- out again as a 9:16 Story, its first photo under its opening line in the
-- brand's kit, or its video. No model is asked. A person's "Add a Story" files
-- it through `file_social_story_draft`; the monthly run, where the content
-- plan says so, through `file_social_month_story`. Both share
-- `private.social_story_insert`. A post has at most one Story draft at a
-- time; asking again hands back the one there is. A Story is its own post:
-- reviewed, approved and scheduled like any other, a few hours after its post.
--
-- Posting a post that did well again. `social_posts.again_of` points a draft
-- at the published post it repeats with fresh words: the same pictures (the
-- drawn slides of a designed post included), a caption Claude wrote anew.
-- Filed only by `file_social_again_draft`, which checks that the post went
-- out and hands back an open draft already made from it rather than a second.
--
-- Nothing here schedules or posts.

alter table public.social_posts
  add column story_of uuid references public.social_posts (id) on delete set null,
  add column again_of uuid references public.social_posts (id) on delete set null;

create index social_posts_story_of on public.social_posts (story_of) where story_of is not null;
create index social_posts_again_of on public.social_posts (again_of) where again_of is not null;

-- ---------------------------------------------------------------------------
-- A Story beside a post
-- ---------------------------------------------------------------------------

-- Files the Story draft of a post, or hands back the one there is. The
-- draft is one 9:16 slide (`slides`, with the library photo it pictures in
-- `pictured_ids`) or one photo or video of the post's own (`asset_id`).
-- Returns null when the brand has no Instagram account in use, or the post
-- can't take one.
create function private.social_story_insert(
  p_tenant_id uuid, p_post_id uuid, p_draft jsonb, p_run_id uuid
)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_post public.social_posts;
  v_slides jsonb := case when jsonb_typeof(p_draft -> 'slides') = 'object'
                         then p_draft -> 'slides' end;
  v_asset uuid;
  v_pictured uuid[];
  v_at timestamptz;
  v_waiting boolean := false;
  v_id uuid;
begin
  select * into v_post from public.social_posts p
  where p.id = p_post_id and p.tenant_id = p_tenant_id
  for update;
  if not found then
    raise exception 'Post not found' using errcode = 'P0002';
  end if;
  -- A Story goes with a feed post that hasn't gone wrong, never with a Story.
  if v_post.story_of is not null or v_post.status = 'failed'
     or not (v_post.channels && array['facebook', 'instagram']) then
    raise exception 'not_a_feed_post' using errcode = 'P0001';
  end if;

  select s.id into v_id from public.social_posts s
  where s.tenant_id = p_tenant_id and s.story_of = p_post_id and s.status <> 'failed'
  order by s.created_at desc
  limit 1;
  if v_id is not null then
    return v_id;
  end if;

  if not exists (
    select 1 from public.social_accounts a
    where a.tenant_id = p_tenant_id and a.brand_id = v_post.brand_id
      and a.active and a.network = 'instagram'
  ) then
    return null;
  end if;

  if v_slides is not null then
    if not private.social_slides_ok(v_slides)
       or jsonb_array_length(v_slides -> 'slides') <> 1
       or coalesce(v_slides ->> 'format', '') <> '9:16' then
      raise exception 'slides_not_valid' using errcode = '22023';
    end if;
    if jsonb_typeof(coalesce(p_draft -> 'pictured_ids', '[]'::jsonb)) <> 'array'
       or jsonb_array_length(coalesce(p_draft -> 'pictured_ids', '[]'::jsonb)) > 10 then
      raise exception 'too_many_photos' using errcode = 'P0001';
    end if;
    v_pictured := array(
      select distinct x::uuid
      from jsonb_array_elements_text(coalesce(p_draft -> 'pictured_ids', '[]'::jsonb)) as a(x));
    if not private.social_pictured_ok(p_tenant_id, v_pictured, v_slides) then
      raise exception 'Photo not found' using errcode = 'P0002';
    end if;
  elsif coalesce(p_draft ->> 'asset_id', '') <> '' then
    v_asset := (p_draft ->> 'asset_id')::uuid;
    -- Only one of the post's own pictures or its video.
    if not (v_asset = any (v_post.asset_ids) or v_asset = v_post.asset_id)
       or not exists (
         select 1 from public.social_assets a
         where a.id = v_asset and a.tenant_id = p_tenant_id and not a.hidden
           and (a.mime_type like 'image/%' or a.mime_type like 'video/%')) then
      raise exception 'Photo not found' using errcode = 'P0002';
    end if;
  else
    raise exception 'no_photos' using errcode = 'P0001';
  end if;

  -- A few hours after its post, while that's still ahead; else a person picks.
  v_at := coalesce(v_post.scheduled_for, v_post.planned_for) + interval '3 hours';
  if v_at is null or v_at <= now() then
    v_at := null;
  end if;
  if p_run_id is not null then
    v_waiting := private.social_requires_approval(p_tenant_id);
  end if;

  insert into public.social_posts
    (tenant_id, brand_id, caption, asset_id, asset_ids, channels, status, planned_for,
     project_id, topic, month_run_id, review, submitted_at, slides, story_of)
  values
    (p_tenant_id, v_post.brand_id, '', v_asset,
     case when v_asset is null then '{}'::uuid[] else array[v_asset] end,
     array['instagram_story'], 'draft', v_at, v_post.project_id, v_post.topic, p_run_id,
     case when v_waiting then 'waiting' end, case when v_waiting then now() end,
     v_slides, p_post_id)
  returning id into v_id;
  return v_id;
end;
$$;
revoke all on function private.social_story_insert(uuid, uuid, jsonb, uuid) from public;

-- "Add a Story" on a post: any member of the workspace.
create function public.file_social_story_draft(p_tenant_id uuid, p_post_id uuid, p_draft jsonb)
returns uuid
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.require_member(p_tenant_id);
  perform private.require_tool(p_tenant_id, 'social');
  return private.social_story_insert(p_tenant_id, p_post_id, p_draft, null);
end;
$$;
revoke all on function public.file_social_story_draft(uuid, uuid, jsonb) from public;
grant execute on function public.file_social_story_draft(uuid, uuid, jsonb) to authenticated;

-- The monthly run's Story beside a draft it filed in the same run.
create function public.file_social_month_story(p_run_id uuid, p_post_id uuid, p_draft jsonb)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_run public.social_month_runs;
begin
  select * into v_run from public.social_month_runs r where r.id = p_run_id;
  if not found or v_run.status <> 'running' then
    raise exception 'run_not_running' using errcode = 'P0001';
  end if;
  if not exists (
    select 1 from public.social_posts p
    where p.id = p_post_id and p.tenant_id = v_run.tenant_id and p.month_run_id = p_run_id
  ) then
    raise exception 'Post not found' using errcode = 'P0002';
  end if;
  return private.social_story_insert(v_run.tenant_id, p_post_id, p_draft, p_run_id);
end;
$$;
revoke all on function public.file_social_month_story(uuid, uuid, jsonb) from public;
grant execute on function public.file_social_month_story(uuid, uuid, jsonb) to service_role;

-- ---------------------------------------------------------------------------
-- Posting a post again
-- ---------------------------------------------------------------------------

create function public.file_social_again_draft(p_tenant_id uuid, p_post_id uuid, p_draft jsonb)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_post public.social_posts;
  v_caption text := btrim(coalesce(p_draft ->> 'caption', ''));
  v_sees text := nullif(left(btrim(coalesce(p_draft ->> 'photos_show', '')), 400), '');
  v_assets uuid[];
  v_at timestamptz;
  v_id uuid;
begin
  perform private.require_member(p_tenant_id);
  perform private.require_tool(p_tenant_id, 'social');
  select * into v_post from public.social_posts p
  where p.id = p_post_id and p.tenant_id = p_tenant_id
  for update;
  if not found then
    raise exception 'Post not found' using errcode = 'P0002';
  end if;
  if v_post.status <> 'published' or v_post.story_of is not null then
    raise exception 'not_published' using errcode = 'P0001';
  end if;
  if v_caption = '' or char_length(v_caption) > 2200 then
    raise exception 'bad_caption' using errcode = '22023';
  end if;

  select a.id into v_id from public.social_posts a
  where a.tenant_id = p_tenant_id and a.again_of = p_post_id
    and a.status in ('draft', 'scheduled')
  order by a.created_at desc
  limit 1;
  if v_id is not null then
    return v_id;
  end if;

  -- The pictures it went out with, as long as they're still in the library.
  v_assets := array(
    select x from unnest(v_post.asset_ids) with ordinality as u(x, n)
    where exists (select 1 from public.social_assets a
                  where a.id = x and a.tenant_id = p_tenant_id and not a.hidden)
    order by n);
  if cardinality(v_assets) = 0 then
    raise exception 'no_photos' using errcode = 'P0001';
  end if;
  if coalesce(p_draft ->> 'planned_for', '') <> '' then
    v_at := (p_draft ->> 'planned_for')::timestamptz;
    if v_at <= now() then
      v_at := null;
    end if;
  end if;

  insert into public.social_posts
    (tenant_id, brand_id, caption, ai_draft, asset_id, asset_ids, channels, status,
     planned_for, project_id, topic, photos_show, again_of)
  values
    (p_tenant_id, v_post.brand_id, v_caption, v_caption, v_assets[1], v_assets,
     array(select c from unnest(v_post.channels) c where c in ('facebook', 'instagram')),
     'draft', v_at, v_post.project_id, v_post.topic, v_sees, p_post_id)
  returning id into v_id;
  return v_id;
end;
$$;
revoke all on function public.file_social_again_draft(uuid, uuid, jsonb) from public;
grant execute on function public.file_social_again_draft(uuid, uuid, jsonb) to authenticated;
