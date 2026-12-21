-- Post results: how each published post did on Facebook and Instagram.
-- One row per target of a post ("<account id>:<place>", or a bare place for
-- a post from before accounts), holding the latest numbers the platform gave
-- us. The worker reads them on a schedule that slows as a post ages
-- (`social_stats_due`) and files them through `file_social_post_stats`
-- (service role only); nothing else writes here. A figure the platform
-- didn't give this time keeps what was read before. Only figures: nothing
-- about who liked, commented or saw a post.

create table if not exists public.social_post_stats (
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  post_id uuid not null references public.social_posts (id) on delete cascade,
  target text not null check (length(target) between 1 and 120),
  place text not null check (place in ('facebook', 'instagram', 'instagram_story')),
  account_id uuid references public.social_accounts (id) on delete set null,
  media_id text not null check (length(media_id) between 1 and 200),
  published_at timestamptz,
  reach integer check (reach >= 0),
  views integer check (views >= 0),
  likes integer check (likes >= 0),
  comments integer check (comments >= 0),
  shares integer check (shares >= 0),
  saves integer check (saves >= 0),
  clicks integer check (clicks >= 0),
  -- Why the last read didn't work, in our words; empty once one does.
  error text check (length(error) <= 300),
  read_at timestamptz not null default now(),
  first_read_at timestamptz not null default now(),
  primary key (post_id, target)
);
create index if not exists social_post_stats_tenant on public.social_post_stats (tenant_id, published_at desc);

alter table public.social_post_stats enable row level security;
drop policy if exists "members read their post results" on public.social_post_stats;
create policy "members read their post results" on public.social_post_stats
  for select to authenticated
  using (tenant_id in (select private.user_tenant_ids()));
drop policy if exists "only people with the tool read it" on public.social_post_stats;
create policy "only people with the tool read it" on public.social_post_stats as restrictive
  for select to authenticated
  using (tenant_id in (select private.tool_tenant_ids(array['social']::text[])));
drop trigger if exists tool_write_guard on public.social_post_stats;
create trigger tool_write_guard before insert or update or delete on public.social_post_stats
  for each row execute function private.tool_write_guard('social');
revoke all on public.social_post_stats from public, anon, authenticated, service_role;
grant select on public.social_post_stats to authenticated, service_role;

-- The targets whose numbers are due a read: every Facebook and Instagram
-- target that went out in the last 31 days, never read, or last read longer
-- ago than its age calls for (every 6 hours for the first two days, daily to
-- a week, every three days to a month; a Story every 4 hours for its one
-- day, since Instagram keeps a Story's numbers only while it's up). Oldest
-- read first, so a busy workspace can't keep another waiting.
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
      ))
    )
  order by s.read_at nulls first, t.published_at desc
  limit greatest(1, least(coalesce(p_limit, 40), 200));
$$;
revoke all on function public.social_stats_due(integer) from public, anon, authenticated;
grant execute on function public.social_stats_due(integer) to service_role;

-- Files what the worker read for a workspace's targets. Each row must be a
-- target that really went out on that workspace's post, with the same
-- platform id; anything else is passed over. Figures not given keep their
-- earlier value; a row with an error keeps every figure and notes the error.
-- Returns how many rows were filed.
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
    if v_place not in ('facebook', 'instagram', 'instagram_story') then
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
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;
revoke all on function public.file_social_post_stats(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.file_social_post_stats(uuid, jsonb) to service_role;
