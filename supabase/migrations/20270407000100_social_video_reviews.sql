-- The reviewer (docs/social-autopilot.md, step 2): a second look at every
-- video made from a video source.
--
--   * `social_video_reviews`: one row per look. The worker claims it, shows a
--     model stills from the very file that would be posted and the post's
--     words, and writes down what it found. Code, not the model, decides
--     whether that is a pass.
--   * A look belongs to a fingerprint of the post's files and words, taken
--     when it is claimed. Change either and it no longer counts; a person can
--     ask again. The same file and words are never looked at twice for a
--     better answer.
--   * It never schedules, posts, changes or deletes anything. A look that
--     breaks is `broken`, never `passed`.
--   * `missed`: what a person says a passed video had wrong with it. Kept, and
--     shown to the reviewer from then on.

create table public.social_video_reviews (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  post_id uuid not null references public.social_posts (id) on delete cascade,
  fingerprint text,
  status text not null default 'queued'
    check (status in ('queued', 'working', 'passed', 'failed', 'broken')),
  -- [{"kind": "...", "where": "...", "what": "..."}]
  findings jsonb not null default '[]'::jsonb
    check (jsonb_typeof(findings) = 'array' and pg_column_size(findings) <= 8000),
  -- Why it couldn't be looked at, in our words.
  problem text not null default '' check (char_length(problem) <= 400),
  missed text check (char_length(missed) between 1 and 500),
  missed_by uuid references auth.users (id) on delete set null,
  requested_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz,
  constraint social_video_reviews_pass_is_clean
    check ((status <> 'passed' or findings = '[]'::jsonb)
      and (status <> 'failed' or findings <> '[]'::jsonb))
);
create index social_video_reviews_post_idx
  on public.social_video_reviews (post_id, created_at desc);
create index social_video_reviews_tenant_idx
  on public.social_video_reviews (tenant_id, created_at desc);
create unique index social_video_reviews_one_open
  on public.social_video_reviews (post_id) where status in ('queued', 'working');
alter table public.social_video_reviews enable row level security;
create policy "members read their video reviews" on public.social_video_reviews
  for select to authenticated using (tenant_id in (select private.user_tenant_ids()));
create policy "only people with the tool read it" on public.social_video_reviews as restrictive
  for select to authenticated
  using (tenant_id in (select private.tool_tenant_ids(array['social']::text[])));
create trigger tool_write_guard before insert or update or delete on public.social_video_reviews
  for each row execute function private.tool_write_guard('social');
revoke all on public.social_video_reviews from public, anon, authenticated, service_role;
grant select on public.social_video_reviews to authenticated, service_role;

-- What a look belongs to: the post's files and every word on it.
create function private.social_video_fingerprint(p_post_id uuid)
returns text
language sql stable security definer set search_path = ''
as $$
  select md5(jsonb_build_array(p.caption, p.captions, p.asset_ids, p.asset_id)::text)
  from public.social_posts p where p.id = p_post_id;
$$;
revoke all on function private.social_video_fingerprint(uuid) from public;

-- Every video filed as a draft waits for a look, in the same step.
create function private.queue_social_video_review()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.social_video_reviews (tenant_id, post_id, requested_by)
  values (new.tenant_id, new.post_id, new.requested_by)
  on conflict do nothing;
  return null;
end;
$$;
revoke all on function private.queue_social_video_review() from public;
create trigger reel_renders_queue_review
  after update of post_id on public.reel_renders
  for each row when (new.source is not null and new.post_id is not null and old.post_id is null)
  execute function private.queue_social_video_review();

-- "Check again": after the words or the video changed, or when a look broke.
create function public.request_social_video_review(p_tenant_id uuid, p_post_id uuid)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_post public.social_posts%rowtype;
  v_id uuid;
begin
  perform private.require_member(p_tenant_id);
  perform private.require_tool(p_tenant_id, 'social');
  select * into v_post from public.social_posts p
  where p.id = p_post_id and p.tenant_id = p_tenant_id for update;
  if not found or not exists (
    select 1 from public.reel_renders r
    where r.post_id = p_post_id and r.tenant_id = p_tenant_id and r.source is not null
  ) then
    raise exception 'Video not found' using errcode = 'P0002';
  end if;
  if v_post.status not in ('draft', 'scheduled') then
    raise exception 'already_out' using errcode = 'P0001';
  end if;
  if exists (
    select 1 from public.social_video_reviews v
    where v.post_id = p_post_id and v.status in ('queued', 'working')
  ) then
    raise exception 'review_waiting' using errcode = 'P0001';
  end if;
  if exists (
    select 1 from public.social_video_reviews v
    where v.post_id = p_post_id and v.status in ('passed', 'failed')
      and v.fingerprint = private.social_video_fingerprint(p_post_id)
  ) then
    raise exception 'already_reviewed' using errcode = 'P0001';
  end if;
  if (select count(*) from public.social_video_reviews v
      where v.post_id = p_post_id and v.created_at > now() - interval '1 day') >= 10 then
    raise exception 'too_many_reviews' using errcode = 'P0001';
  end if;
  insert into public.social_video_reviews (tenant_id, post_id, requested_by)
  values (p_tenant_id, p_post_id, (select auth.uid()))
  returning id into v_id;
  return v_id;
end;
$$;

-- Hands each waiting look out once, with the words exactly as fingerprinted.
-- A post with no video on it any more is written down as broken here.
create function public.claim_social_video_reviews(p_limit int default 1)
returns table (
  id uuid, tenant_id uuid, post_id uuid, brand_id uuid, caption text, captions jsonb,
  storage_path text, source text, recipe jsonb, length_s int, checks jsonb
)
language plpgsql security definer set search_path = ''
as $$
declare
  v_id uuid;
  v_post uuid;
begin
  update public.social_video_reviews v
  set status = 'broken', finished_at = now(), problem = 'The check didn''t finish.'
  where v.status = 'working' and v.started_at < now() - interval '15 minutes';

  for v_id, v_post in
    select v.id, v.post_id from public.social_video_reviews v
    where v.status = 'queued'
    order by v.created_at
    limit greatest(1, least(coalesce(p_limit, 1), 5))
    for update of v skip locked
  loop
    -- Held, so the words handed out are the words fingerprinted.
    perform 1 from public.social_posts p where p.id = v_post for share;
    update public.social_video_reviews v
    set status = 'working', started_at = now(),
        fingerprint = private.social_video_fingerprint(v_post)
    where v.id = v_id;
    return query
      select v_id, p.tenant_id, p.id, p.brand_id, p.caption, p.captions, a.storage_path,
        r.source, r.recipe, r.length_s, r.checks
      from public.social_posts p
      join public.social_assets a on a.id = p.asset_ids[1] and a.tenant_id = p.tenant_id
        and a.mime_type like 'video/%'
      join public.reel_renders r on r.post_id = p.id and r.source is not null
      where p.id = v_post
      order by r.created_at desc
      limit 1;
    if not found then
      update public.social_video_reviews v
      set status = 'broken', finished_at = now(),
          problem = 'This post has no video on it any more.'
      where v.id = v_id;
    end if;
  end loop;
end;
$$;

-- What came of a look. 'queued' puts it back, for when the video maker was busy.
create function public.finish_social_video_review(
  p_review_id uuid, p_status text, p_findings jsonb, p_problem text
)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if p_status is null or p_status not in ('queued', 'passed', 'failed', 'broken') then
    raise exception 'bad_status' using errcode = '22023';
  end if;
  update public.social_video_reviews v
  set status = p_status,
      findings = coalesce(p_findings, '[]'::jsonb),
      problem = left(coalesce(p_problem, ''), 400),
      started_at = case when p_status = 'queued' then null else v.started_at end,
      finished_at = case when p_status = 'queued' then null else now() end
  where v.id = p_review_id and v.status = 'working';
end;
$$;

-- "It missed something": a person's own words, on a look that passed.
create function public.note_social_video_miss(p_tenant_id uuid, p_review_id uuid, p_missed text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_missed text := left(btrim(coalesce(p_missed, '')), 500);
begin
  perform private.require_member(p_tenant_id);
  perform private.require_tool(p_tenant_id, 'social');
  if v_missed = '' then
    raise exception 'needs_words' using errcode = 'P0001';
  end if;
  update public.social_video_reviews v
  set missed = v_missed, missed_by = (select auth.uid())
  where v.id = p_review_id and v.tenant_id = p_tenant_id and v.status = 'passed';
  if not found then
    raise exception 'Review not found' using errcode = 'P0002';
  end if;
end;
$$;

-- The latest look at each of these posts, and whether it is still about the
-- file and words the post has now.
create function public.social_video_reviews_for(p_tenant_id uuid, p_post_ids uuid[])
returns table (
  id uuid, post_id uuid, status text, findings jsonb, problem text, missed text,
  current boolean, finished_at timestamptz
)
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform private.require_member(p_tenant_id);
  perform private.require_tool(p_tenant_id, 'social');
  return query
    select distinct on (v.post_id) v.id, v.post_id, v.status, v.findings, v.problem, v.missed,
      coalesce(v.fingerprint = private.social_video_fingerprint(v.post_id), true), v.finished_at
    from public.social_video_reviews v
    where v.tenant_id = p_tenant_id and v.post_id = any (p_post_ids)
    order by v.post_id, v.created_at desc;
end;
$$;

revoke all on function public.request_social_video_review(uuid, uuid) from public, anon;
grant execute on function public.request_social_video_review(uuid, uuid) to authenticated;
revoke all on function public.note_social_video_miss(uuid, uuid, text) from public, anon;
grant execute on function public.note_social_video_miss(uuid, uuid, text) to authenticated;
revoke all on function public.social_video_reviews_for(uuid, uuid[]) from public, anon;
grant execute on function public.social_video_reviews_for(uuid, uuid[]) to authenticated;
revoke all on function public.claim_social_video_reviews(int) from public, anon, authenticated;
grant execute on function public.claim_social_video_reviews(int) to service_role;
revoke all on function public.finish_social_video_review(uuid, text, jsonb, text)
  from public, anon, authenticated;
grant execute on function public.finish_social_video_review(uuid, text, jsonb, text)
  to service_role;
