-- Learning what works (docs/social-autopilot.md, step 5).
--
--   * Each result keeps what it was at two days and at seven, so posts are
--     compared at the same age.
--   * TikTok's figures are filed beside Facebook's and Instagram's, for logins
--     that allowed it.
--   * A note a week per brand on the autopilot, once eight of its videos have
--     results. Written by code; this only keeps it from being sent twice.
--
-- Nothing here chooses, schedules, approves or posts.

alter table public.social_post_stats
  drop constraint social_post_stats_place_check,
  add constraint social_post_stats_place_check
    check (place in ('facebook', 'instagram', 'instagram_story', 'tiktok')),
  -- The figures as first read after two days, and after seven: {"views": 120, ...}
  add column day2 jsonb check (jsonb_typeof(day2) = 'object' and pg_column_size(day2) < 1000),
  add column day7 jsonb check (jsonb_typeof(day7) = 'object' and pg_column_size(day7) < 1000);

-- Whether a post passed its second or seventh day since it was last read.
create function private.social_stats_mark_passed(p_published timestamptz, p_read timestamptz)
returns boolean
language sql stable set search_path = ''
as $$
  select (now() >= p_published + interval '2 days' and p_read < p_published + interval '2 days')
      or (now() >= p_published + interval '7 days' and p_read < p_published + interval '7 days');
$$;
revoke all on function private.social_stats_mark_passed(timestamptz, timestamptz) from public;

-- As before (20270402000100), and also as soon as a post passes day two or seven.
create or replace function public.social_stats_due(p_limit integer default 40)
returns table (
  tenant_id uuid,
  post_id uuid,
  target text,
  place text,
  account_id uuid,
  media_id text,
  published_at timestamptz
)
language sql stable security definer set search_path = ''
as $$
  with targets as (
    select p.tenant_id, p.id as post_id, r.key as target,
      case when position(':' in r.key) > 0 then split_part(r.key, ':', 2) else r.key end as place,
      case
        when position(':' in r.key) > 0
          and split_part(r.key, ':', 1) ~ '^[0-9a-f-]{36}$'
        then split_part(r.key, ':', 1)::uuid
      end as account_id,
      r.value ->> 'id' as media_id,
      coalesce(p.published_at, p.updated_at) as published_at
    from public.social_posts p
    cross join lateral jsonb_each(coalesce(p.results, '{}'::jsonb)) r
    where coalesce(p.published_at, p.updated_at) > now() - interval '31 days'
      and jsonb_typeof(r.value) = 'object'
      and coalesce(r.value ->> 'id', '') <> ''
      and exists (
        select 1 from public.connections c
        where c.tenant_id = p.tenant_id and c.provider = 'meta'
      )
  )
  select t.tenant_id, t.post_id, t.target, t.place, t.account_id, t.media_id, t.published_at
  from targets t
  left join public.social_post_stats s on s.post_id = t.post_id and s.target = t.target
  where t.place in ('facebook', 'instagram', 'instagram_story')
    and (
      s.post_id is null
      or s.media_id <> t.media_id
      or (t.place = 'instagram_story'
        and t.published_at > now() - interval '1 day'
        and s.read_at < now() - interval '4 hours')
      or (t.place <> 'instagram_story' and (
        (t.published_at > now() - interval '2 days' and s.read_at < now() - interval '6 hours')
        or (t.published_at > now() - interval '8 days' and s.read_at < now() - interval '1 day')
        or s.read_at < now() - interval '3 days'
        or private.social_stats_mark_passed(t.published_at, s.read_at)
      ))
    )
  order by s.read_at nulls first, t.published_at desc
  limit greatest(1, least(coalesce(p_limit, 40), 200));
$$;

-- The TikTok videos due a read, on the same days. A list of its own, so the
-- reader of Facebook and Instagram never meets one. Only public videos (a
-- private one has no id of its own) of a login that allowed `video.list`.
create function public.social_tiktok_stats_due(p_limit integer default 60)
returns table (tenant_id uuid, post_id uuid, target text, login_id text, media_id text)
language sql stable security definer set search_path = ''
as $$
  select p.tenant_id, p.id, r.key, a.login_id, r.value ->> 'id'
  from public.social_posts p
  cross join lateral jsonb_each(coalesce(p.results, '{}'::jsonb)) r
  cross join lateral (select coalesce(p.published_at, p.updated_at) as at) w
  join public.social_accounts a on a.tenant_id = p.tenant_id and a.network = 'tiktok'
    and r.key = a.id::text || ':tiktok' and a.login_id is not null
  left join public.social_post_stats s on s.post_id = p.id and s.target = r.key
  where w.at > now() - interval '31 days'
    and jsonb_typeof(r.value) = 'object'
    and coalesce(r.value ->> 'id', '') ~ '^[0-9]{8,30}$'
    and exists (
      select 1 from public.connections c
      cross join lateral jsonb_array_elements(
        case when jsonb_typeof(c.metadata -> 'logins') = 'array' then c.metadata -> 'logins'
             else '[]'::jsonb end) l
      where c.tenant_id = p.tenant_id and c.provider = 'tiktok'
        and l ->> 'id' = a.login_id and l -> 'scopes' ? 'video.list')
    and (
      s.post_id is null
      or s.media_id <> r.value ->> 'id'
      or (w.at > now() - interval '2 days' and s.read_at < now() - interval '6 hours')
      or (w.at > now() - interval '8 days' and s.read_at < now() - interval '1 day')
      or s.read_at < now() - interval '3 days'
      or private.social_stats_mark_passed(w.at, s.read_at)
    )
  order by s.read_at nulls first, w.at desc
  limit greatest(1, least(coalesce(p_limit, 60), 200));
$$;
revoke all on function public.social_tiktok_stats_due(integer) from public, anon, authenticated;
grant execute on function public.social_tiktok_stats_due(integer) to service_role;

-- As before (20270402000100), with TikTok, and the figures at two and seven
-- days kept the first time a good read lands in the days just after.
create or replace function public.file_social_post_stats(p_tenant_id uuid, p_rows jsonb)
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  v_row jsonb;
  v_post public.social_posts;
  v_target text;
  v_place text;
  v_media text;
  v_account uuid;
  v_count integer := 0;
  v_fig jsonb;
  -- A figure as a whole number, or null when it isn't one we can keep.
  v_num text;
begin
  if jsonb_typeof(p_rows) <> 'array' then
    return 0;
  end if;
  for v_row in select value from jsonb_array_elements(p_rows) limit 500 loop
    v_target := v_row ->> 'target';
    v_media := v_row ->> 'media_id';
    if v_target is null or v_media is null or length(v_target) > 120 or length(v_media) > 200 then
      continue;
    end if;
    select * into v_post from public.social_posts p
    where p.id = (case when (v_row ->> 'post_id') ~ '^[0-9a-f-]{36}$' then (v_row ->> 'post_id')::uuid end)
      and p.tenant_id = p_tenant_id;
    if v_post.id is null or coalesce(v_post.results -> v_target ->> 'id', '') <> v_media then
      continue;
    end if;
    v_place := case when position(':' in v_target) > 0 then split_part(v_target, ':', 2) else v_target end;
    if v_place not in ('facebook', 'instagram', 'instagram_story', 'tiktok') then
      continue;
    end if;
    v_account := null;
    if position(':' in v_target) > 0 and split_part(v_target, ':', 1) ~ '^[0-9a-f-]{36}$' then
      select a.id into v_account from public.social_accounts a
      where a.id = split_part(v_target, ':', 1)::uuid and a.tenant_id = p_tenant_id;
    end if;
    -- Only whole, non-negative numbers under a billion are kept.
    v_fig := '{}'::jsonb;
    foreach v_num in array array['reach', 'views', 'likes', 'comments', 'shares', 'saves', 'clicks'] loop
      if (v_row ->> v_num) ~ '^[0-9]{1,9}$' then
        v_fig := v_fig || jsonb_build_object(v_num, (v_row ->> v_num)::integer);
      end if;
    end loop;

    insert into public.social_post_stats as s (
      tenant_id, post_id, target, place, account_id, media_id, published_at,
      reach, views, likes, comments, shares, saves, clicks, error, read_at, first_read_at
    ) values (
      p_tenant_id, v_post.id, v_target, v_place, v_account, v_media,
      coalesce(v_post.published_at, v_post.updated_at),
      (v_fig ->> 'reach')::integer, (v_fig ->> 'views')::integer, (v_fig ->> 'likes')::integer,
      (v_fig ->> 'comments')::integer, (v_fig ->> 'shares')::integer, (v_fig ->> 'saves')::integer,
      (v_fig ->> 'clicks')::integer,
      left(nullif(v_row ->> 'error', ''), 300), now(), now()
    )
    on conflict (post_id, target) do update set
      media_id = excluded.media_id,
      account_id = coalesce(excluded.account_id, s.account_id),
      published_at = excluded.published_at,
      reach = coalesce(excluded.reach, s.reach),
      views = coalesce(excluded.views, s.views),
      likes = coalesce(excluded.likes, s.likes),
      comments = coalesce(excluded.comments, s.comments),
      shares = coalesce(excluded.shares, s.shares),
      saves = coalesce(excluded.saves, s.saves),
      clicks = coalesce(excluded.clicks, s.clicks),
      error = excluded.error,
      read_at = now();

    if v_fig <> '{}'::jsonb and v_place <> 'instagram_story'
       and coalesce(v_row ->> 'error', '') = '' then
      update public.social_post_stats s
      set day2 = case when s.day2 is null
                       and now() >= s.published_at + interval '2 days'
                       and now() < s.published_at + interval '4 days'
                      then v_fig else s.day2 end,
          day7 = case when s.day7 is null
                       and now() >= s.published_at + interval '7 days'
                       and now() < s.published_at + interval '10 days'
                      then v_fig else s.day7 end
      where s.post_id = v_post.id and s.target = v_target;
    end if;
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;

-- ---------------------------------------------------------------------------
-- The weekly note
-- ---------------------------------------------------------------------------

create table public.social_learning_notes (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  brand_id uuid not null references public.brands (id) on delete cascade,
  -- The Monday it is for, on the workspace's calendar.
  week date not null,
  lines jsonb not null check (jsonb_typeof(lines) = 'array' and pg_column_size(lines) <= 8000),
  created_at timestamptz not null default now(),
  unique (brand_id, week)
);
create index social_learning_notes_tenant_idx on public.social_learning_notes (tenant_id, week desc);
alter table public.social_learning_notes enable row level security;
create policy "members read their learning notes" on public.social_learning_notes
  for select to authenticated using (tenant_id in (select private.user_tenant_ids()));
create policy "only people with the tool read it" on public.social_learning_notes as restrictive
  for select to authenticated
  using (tenant_id in (select private.tool_tenant_ids(array['social']::text[])));
create trigger tool_write_guard before insert or update or delete on public.social_learning_notes
  for each row execute function private.tool_write_guard('social');
revoke all on public.social_learning_notes from public, anon, authenticated, service_role;
grant select on public.social_learning_notes to authenticated, service_role;

-- Brands on the autopilot with no note yet this week, from Monday at 9 on
-- their own clock, once eight of their videos have results to compare.
create function public.social_learning_notes_due(p_limit integer default 5)
returns table (tenant_id uuid, brand_id uuid, week date)
language sql stable security definer set search_path = ''
as $$
  select a.tenant_id, a.brand_id, w.week
  from private.social_autopilot_rows() a
  cross join lateral (select date_trunc('week', now() at time zone a.tz)::date as week) w
  where (now() at time zone a.tz) >= w.week + interval '9 hours'
    and not exists (select 1 from public.social_learning_notes n
                    where n.brand_id = a.brand_id and n.week = w.week)
    and (select count(distinct r.post_id) from public.reel_renders r
         join public.social_posts p on p.id = r.post_id and p.tenant_id = a.tenant_id
         join public.social_post_stats s on s.post_id = r.post_id
         where r.tenant_id = a.tenant_id and p.brand_id = a.brand_id and r.source is not null
           and s.published_at > now() - interval '180 days'
           and (s.day2 is not null or s.day7 is not null)) >= 8
  limit greatest(1, least(coalesce(p_limit, 5), 20));
$$;
revoke all on function public.social_learning_notes_due(integer) from public, anon, authenticated;
grant execute on function public.social_learning_notes_due(integer) to service_role;

-- Keeps a week's note. True only for the first, which is the one to send.
create function public.file_social_learning_note(
  p_tenant_id uuid, p_brand_id uuid, p_week date, p_lines jsonb
)
returns boolean
language plpgsql security definer set search_path = ''
as $$
begin
  if not exists (select 1 from public.brands b
                 where b.id = p_brand_id and b.tenant_id = p_tenant_id) then
    return false;
  end if;
  insert into public.social_learning_notes (tenant_id, brand_id, week, lines)
  values (p_tenant_id, p_brand_id, p_week, p_lines)
  on conflict do nothing;
  return found;
end;
$$;
revoke all on function public.file_social_learning_note(uuid, uuid, date, jsonb)
  from public, anon, authenticated;
grant execute on function public.file_social_learning_note(uuid, uuid, date, jsonb) to service_role;
