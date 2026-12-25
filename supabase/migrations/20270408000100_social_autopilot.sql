-- Social autopilot, "Ask me first" (docs/social-autopilot.md, step 4).
--
--   * The config `social` / `autopilot` says, per brand, on which weekdays and
--     at what time a video should be ready, from which apps. Off by default.
--     Only an owner can save it, and the assistant can't propose it: both are
--     held here, whatever the caller.
--   * `social_autopilot_runs`: one row per brand and day, made once, two days
--     ahead. The worker takes it a step at a time: choose what to film, write
--     the words, wait for the checks. At most three tries.
--   * What passes every check waits in Review for a person. What doesn't stays
--     a plain draft with the reason. NOTHING here schedules or posts, and
--     approving is still a person's press (CLAUDE.md rule 6).
--   * A run only ever changes a draft it wrote and nobody has touched since.
--   * Two in a row that didn't work out pause that brand until an owner saves
--     the settings again.

create table public.social_autopilot_runs (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  brand_id uuid not null references public.brands (id) on delete cascade,
  -- The day on the workspace's calendar, and the moment, the post is meant for.
  slot_day date not null,
  slot_at timestamptz not null,
  -- waiting, filming, checking: under way. The rest are ends.
  --   ready: passed, and waiting in Review.  stuck: needs a person, see reasons.
  --   skipped: not made (switched off, no allowance).  handed: a person took it over.
  status text not null default 'waiting' check (status in
    ('waiting', 'filming', 'checking', 'ready', 'stuck', 'skipped', 'handed')),
  tries int not null default 0 check (tries between 0 and 3),
  render_id uuid references public.reel_renders (id) on delete set null,
  post_id uuid references public.social_posts (id) on delete set null,
  -- The kind of opening line suggested for its words.
  opening text not null default '' check (char_length(opening) <= 40),
  -- The post's files and words as the autopilot last left them.
  fingerprint text,
  -- Why each try before this one wasn't good enough: ["...", "..."]
  reasons jsonb not null default '[]'::jsonb
    check (jsonb_typeof(reasons) = 'array' and pg_column_size(reasons) <= 8000),
  problem text not null default '' check (char_length(problem) <= 400),
  created_at timestamptz not null default now(),
  -- Set while a worker is on a step.
  locked_at timestamptz,
  finished_at timestamptz,
  unique (tenant_id, brand_id, slot_day)
);
create index social_autopilot_runs_tenant_idx
  on public.social_autopilot_runs (tenant_id, slot_at desc);
create index social_autopilot_runs_brand_idx on public.social_autopilot_runs (brand_id);
create index social_autopilot_runs_post_idx on public.social_autopilot_runs (post_id);
create index social_autopilot_runs_render_idx on public.social_autopilot_runs (render_id);
create index social_autopilot_runs_open_idx on public.social_autopilot_runs (created_at)
  where status in ('waiting', 'filming', 'checking');
alter table public.social_autopilot_runs enable row level security;
create policy "members read their autopilot runs" on public.social_autopilot_runs
  for select to authenticated using (tenant_id in (select private.user_tenant_ids()));
create policy "only people with the tool read it" on public.social_autopilot_runs as restrictive
  for select to authenticated
  using (tenant_id in (select private.tool_tenant_ids(array['social']::text[])));
create trigger tool_write_guard before insert or update or delete on public.social_autopilot_runs
  for each row execute function private.tool_write_guard('social');
revoke all on public.social_autopilot_runs from public, anon, authenticated, service_role;
grant select on public.social_autopilot_runs to authenticated, service_role;

alter table public.reel_renders
  add column autopilot_run_id uuid references public.social_autopilot_runs (id) on delete set null;
create index reel_renders_autopilot_idx on public.reel_renders (autopilot_run_id)
  where autopilot_run_id is not null;

-- ---------------------------------------------------------------------------
-- The setting: an owner's alone
-- ---------------------------------------------------------------------------

create function private.social_autopilot_owner_only()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if tg_table_name = 'config_proposals' then
    raise exception 'owner_only' using errcode = '42501';
  end if;
  if (select auth.uid()) is not null and not exists (
    select 1 from public.memberships m
    where m.tenant_id = new.tenant_id and m.user_id = (select auth.uid()) and m.role = 'owner'
  ) then
    raise exception 'owner_only' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function private.social_autopilot_owner_only() from public;
create trigger configs_autopilot_owner_only
  before insert or update on public.configs
  for each row when (new.module = 'social' and new.key = 'autopilot')
  execute function private.social_autopilot_owner_only();
create trigger config_proposals_no_autopilot
  before insert or update on public.config_proposals
  for each row when (new.module = 'social' and new.key = 'autopilot')
  execute function private.social_autopilot_owner_only();

-- Every brand switched on, as its setting reads. Anything malformed is left
-- out, never guessed.
create function private.social_autopilot_rows()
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
    and b.id::text = e ->> 'brand_id'
  where c.module = 'social' and c.key = 'autopilot'
    and jsonb_typeof(e) = 'object' and e -> 'on' = 'true'::jsonb
    and jsonb_typeof(e -> 'days') = 'array' and jsonb_typeof(e -> 'sources') = 'array'
    and coalesce(e ->> 'time', '') ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$';
$$;
revoke all on function private.social_autopilot_rows() from public;

-- Two in a row that needed a person, since the settings were last saved.
create function private.social_autopilot_paused(
  p_tenant_id uuid, p_brand_id uuid, p_saved_at timestamptz)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select count(*) = 2 and bool_and(x.status = 'stuck') from (
    select r.status from public.social_autopilot_runs r
    where r.tenant_id = p_tenant_id and r.brand_id = p_brand_id
      and r.finished_at > p_saved_at and r.status in ('ready', 'stuck')
    order by r.finished_at desc limit 2
  ) x;
$$;
revoke all on function private.social_autopilot_paused(uuid, uuid, timestamptz) from public;

-- ---------------------------------------------------------------------------
-- What the autopilot may touch
-- ---------------------------------------------------------------------------

-- Whether a run's draft is still exactly as the run left it.
create function private.social_autopilot_holds(p_run public.social_autopilot_runs)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.social_posts p
    where p.id = p_run.post_id and p.tenant_id = p_run.tenant_id and p.status = 'draft'
      and p.review is null and p.planned_for is null and p.scheduled_for is null
      and private.social_video_fingerprint(p.id) = p_run.fingerprint
  );
$$;
revoke all on function private.social_autopilot_holds(public.social_autopilot_runs) from public;

-- A run a worker is on, held for the rest of the step.
create function private.social_autopilot_held_run(p_run_id uuid)
returns public.social_autopilot_runs
language plpgsql security definer set search_path = ''
as $$
declare
  v_run public.social_autopilot_runs%rowtype;
begin
  select * into v_run from public.social_autopilot_runs r where r.id = p_run_id for update;
  if not found or v_run.locked_at is null
     or v_run.status not in ('waiting', 'filming', 'checking') then
    raise exception 'run_closed' using errcode = 'P0001';
  end if;
  if v_run.post_id is not null then
    perform 1 from public.social_posts p where p.id = v_run.post_id for update;
  end if;
  return v_run;
end;
$$;
revoke all on function private.social_autopilot_held_run(uuid) from public;

create function private.social_autopilot_reasons(p_reasons jsonb, p_reason text)
returns jsonb
language sql immutable set search_path = ''
as $$
  select case when btrim(coalesce(p_reason, '')) = '' then p_reasons
              else p_reasons || to_jsonb(left(btrim(p_reason), 600)) end;
$$;
revoke all on function private.social_autopilot_reasons(jsonb, text) from public;

-- As before (20270407000100), except a video the autopilot asked for: its
-- words aren't written yet, so its check is asked for once they are.
create or replace function private.queue_social_video_review()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.autopilot_run_id is not null then
    update public.social_autopilot_runs r
    set post_id = new.post_id, fingerprint = private.social_video_fingerprint(new.post_id)
    where r.id = new.autopilot_run_id and r.render_id = new.id;
    return null;
  end if;
  insert into public.social_video_reviews (tenant_id, post_id, requested_by)
  values (new.tenant_id, new.post_id, new.requested_by)
  on conflict do nothing;
  return null;
end;
$$;

-- ---------------------------------------------------------------------------
-- The worker's steps
-- ---------------------------------------------------------------------------

-- Queues what is due (once per brand and day), then hands out runs with
-- something to do, each to one worker:
--   pick: choose what to film.  retry: the film didn't work out.
--   words: it's filmed.  judge: its check has been settled.
create function public.claim_social_autopilot_steps(p_limit int default 1)
returns table (
  id uuid, tenant_id uuid, brand_id uuid, slot_at timestamptz, step text, tries int,
  render_id uuid, post_id uuid, sources text[], length_s int, turn int
)
language plpgsql security definer set search_path = ''
as $$
begin
  -- A step that never came back is left for a person, not run again.
  update public.social_autopilot_runs r
  set status = 'stuck', locked_at = null, finished_at = now(), problem = 'It didn''t finish.'
  where r.status in ('waiting', 'filming', 'checking')
    and r.locked_at < now() - interval '20 minutes';

  update public.social_autopilot_runs r
  set status = 'skipped', locked_at = null, finished_at = now(),
      problem = 'The autopilot was switched off.'
  where r.status in ('waiting', 'filming', 'checking') and not exists (
    select 1 from private.social_autopilot_rows() a
    where a.tenant_id = r.tenant_id and a.brand_id = r.brand_id);

  update public.social_autopilot_runs r
  set status = 'skipped', finished_at = now(), problem = 'Its time passed before it was started.'
  where r.status = 'waiting' and r.locked_at is null and r.slot_at < now();

  insert into public.social_autopilot_runs (tenant_id, brand_id, slot_day, slot_at)
  select a.tenant_id, a.brand_id, d.day, s.at
  from private.social_autopilot_rows() a
  cross join generate_series(0, 2) n
  cross join lateral (select (now() at time zone a.tz)::date + n as day) d
  cross join lateral (select (d.day + a.at_time) at time zone a.tz as at) s
  where extract(dow from d.day)::int = any (a.days)
    and cardinality(a.sources) > 0
    -- Time to make it, try again twice, and still ask a person.
    and s.at > now() + interval '3 hours'
    and exists (select 1 from public.social_accounts sa
                where sa.tenant_id = a.tenant_id and sa.brand_id = a.brand_id and sa.active
                  and sa.network in ('instagram', 'facebook', 'tiktok'))
    and not private.social_autopilot_paused(a.tenant_id, a.brand_id, a.saved_at)
  on conflict do nothing;

  return query
  with due as (
    select r.id as run_id, x.step as run_step
    from public.social_autopilot_runs r
    left join public.reel_renders f on f.id = r.render_id
    cross join lateral (
      select case
        when r.status = 'waiting' then 'pick'
        when r.status = 'filming' and f.id is null then 'retry'
        when r.status = 'filming' and f.status = 'failed' then 'retry'
        when r.status = 'filming' and f.status = 'done' then 'words'
        when r.status = 'checking' and not exists (
          select 1 from public.social_video_reviews v
          where v.post_id = r.post_id and v.status in ('queued', 'working')) then 'judge'
      end as step
    ) x
    where r.status in ('waiting', 'filming', 'checking') and r.locked_at is null
      and x.step is not null
    order by r.slot_at, r.created_at
    limit greatest(1, least(coalesce(p_limit, 1), 5))
    for update of r skip locked
  )
  update public.social_autopilot_runs r set locked_at = now()
  from due, private.social_autopilot_rows() a
  where r.id = due.run_id and a.tenant_id = r.tenant_id and a.brand_id = r.brand_id
  returning r.id, r.tenant_id, r.brand_id, r.slot_at, due.run_step, r.tries, r.render_id,
    r.post_id, a.sources, a.length_s,
    (select count(*)::int from public.social_autopilot_runs o where o.brand_id = r.brand_id)
      + r.tries;
end;
$$;

-- Puts a step back, for when the video maker was busy.
create function public.release_social_autopilot_step(p_run_id uuid)
returns void
language sql security definer set search_path = ''
as $$
  update public.social_autopilot_runs r set locked_at = null
  where r.id = p_run_id and r.status in ('waiting', 'filming', 'checking');
$$;

-- Asks for a video for this run: its first, or a new one in place of one that
-- wasn't good enough. The draft it replaces is the run's own, untouched.
create function public.start_social_autopilot_video(
  p_run_id uuid, p_source text, p_preset text, p_scene text, p_length int, p_seed int,
  p_opening text, p_monthly_limit int, p_reason text
)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_run public.social_autopilot_runs%rowtype;
  v_id uuid;
begin
  v_run := private.social_autopilot_held_run(p_run_id);
  if v_run.tries >= 3 then
    raise exception 'no_more_tries' using errcode = 'P0001';
  end if;
  if (v_run.status = 'checking' or v_run.post_id is not null)
     and not private.social_autopilot_holds(v_run) then
    raise exception 'taken_over' using errcode = 'P0001';
  end if;
  if p_length is null or p_length not in (15, 30)
     or coalesce(p_preset, '') !~ '^[a-z0-9-]{1,40}$' or coalesce(p_scene, '') !~ '^[a-z0-9-]{1,40}$'
     or p_seed is null or p_seed < 1 or p_seed > 2147483646 then
    raise exception 'bad_recipe' using errcode = '22023';
  end if;
  if p_source is null or not private.video_source_on(v_run.tenant_id, p_source) then
    raise exception 'source_off' using errcode = 'P0001';
  end if;
  perform 1 from public.tenants t where t.id = v_run.tenant_id for update;
  if private.reels_this_month(v_run.tenant_id) >= greatest(coalesce(p_monthly_limit, 0), 0) then
    raise exception 'monthly_limit' using errcode = 'P0001';
  end if;

  if v_run.post_id is not null then
    update public.social_assets a set hidden = true
    from public.social_posts p
    where p.id = v_run.post_id and a.id = any (p.asset_ids) and a.tenant_id = v_run.tenant_id
      and a.source_ref = 'reel:' || v_run.render_id::text;
    delete from public.social_posts p where p.id = v_run.post_id;
  end if;

  insert into public.reel_renders
    (tenant_id, brand_id, length_s, source, recipe, autopilot_run_id)
  values (v_run.tenant_id, v_run.brand_id, p_length, p_source,
    jsonb_build_object('preset', p_preset, 'scene', p_scene, 'seed', p_seed), v_run.id)
  returning id into v_id;
  update public.social_autopilot_runs r
  set status = 'filming', tries = r.tries + 1, render_id = v_id, post_id = null,
      fingerprint = null, opening = left(coalesce(p_opening, ''), 40), locked_at = null,
      reasons = private.social_autopilot_reasons(r.reasons, p_reason)
  where r.id = v_run.id;
  return v_id;
end;
$$;

-- Puts words on the run's draft and asks for its check. The first words
-- belong to the try that filmed it; any after that are a try of their own.
create function public.file_social_autopilot_words(
  p_run_id uuid, p_caption text, p_captions jsonb, p_reason text
)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_run public.social_autopilot_runs%rowtype;
  v_caption text := left(btrim(coalesce(p_caption, '')), 2200);
  v_print text;
begin
  v_run := private.social_autopilot_held_run(p_run_id);
  if v_run.status not in ('filming', 'checking') or not private.social_autopilot_holds(v_run) then
    raise exception 'taken_over' using errcode = 'P0001';
  end if;
  if v_run.status = 'checking' and v_run.tries >= 3 then
    raise exception 'no_more_tries' using errcode = 'P0001';
  end if;
  if v_caption = '' then
    raise exception 'empty' using errcode = 'P0001';
  end if;
  update public.social_posts p
  set caption = v_caption, ai_draft = v_caption,
      -- Words of its own only for a place this post goes to.
      captions = coalesce((
        select jsonb_object_agg(c.key, left(btrim(c.value), 2200))
        from jsonb_each_text(coalesce(p_captions, '{}'::jsonb)) c
        where c.key = any (p.channels) and btrim(c.value) <> ''), '{}'::jsonb)
  where p.id = v_run.post_id;
  v_print := private.social_video_fingerprint(v_run.post_id);
  if exists (select 1 from public.social_video_reviews v
             where v.post_id = v_run.post_id and v.fingerprint = v_print
               and v.status in ('passed', 'failed')) then
    raise exception 'already_reviewed' using errcode = 'P0001';
  end if;
  insert into public.social_video_reviews (tenant_id, post_id)
  values (v_run.tenant_id, v_run.post_id)
  on conflict do nothing;
  update public.social_autopilot_runs r
  set status = 'checking', fingerprint = v_print, locked_at = null,
      tries = r.tries + case when v_run.status = 'checking' then 1 else 0 end,
      reasons = private.social_autopilot_reasons(r.reasons, p_reason)
  where r.id = v_run.id;
end;
$$;

-- The end of a run. 'ready' is this function's own decision too: the draft
-- must be untouched and its latest look a pass on exactly this file and these
-- words. It then waits in Review; it is never scheduled here. Returns whether
-- to tell the team (not the same skipped reason twice in a row).
create function public.finish_social_autopilot_run(
  p_run_id uuid, p_status text, p_problem text
)
returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v_run public.social_autopilot_runs%rowtype;
  v_problem text := left(btrim(coalesce(p_problem, '')), 400);
  v_before text;
begin
  if p_status is null or p_status not in ('ready', 'stuck', 'skipped', 'handed') then
    raise exception 'bad_status' using errcode = '22023';
  end if;
  v_run := private.social_autopilot_held_run(p_run_id);
  if p_status = 'ready' then
    if v_run.status <> 'checking' or not private.social_autopilot_holds(v_run) then
      raise exception 'taken_over' using errcode = 'P0001';
    end if;
    if not coalesce((
      select v.status = 'passed' and v.fingerprint = v_run.fingerprint
      from public.social_video_reviews v
      where v.post_id = v_run.post_id
      order by v.created_at desc limit 1), false) then
      raise exception 'not_passed' using errcode = 'P0001';
    end if;
    update public.social_posts p
    set review = 'waiting', submitted_at = now(),
        planned_for = case when v_run.slot_at > now() then v_run.slot_at end
    where p.id = v_run.post_id;
  end if;
  select r.problem into v_before from public.social_autopilot_runs r
  where r.brand_id = v_run.brand_id and r.finished_at is not null
  order by r.finished_at desc limit 1;
  update public.social_autopilot_runs r
  set status = p_status, problem = v_problem, locked_at = null, finished_at = now()
  where r.id = v_run.id;
  return p_status in ('ready', 'stuck')
    or (p_status = 'skipped' and v_problem is distinct from v_before);
end;
$$;

-- ---------------------------------------------------------------------------
-- Turning one down teaches the reviewer
-- ---------------------------------------------------------------------------

-- A video sent back with a note after its check passed: the note is kept on
-- that check, as if the person had pressed "It missed something".
create function private.note_sent_back_video()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  update public.social_video_reviews v
  set missed = left(btrim(new.review_note), 500), missed_by = new.reviewed_by
  where v.id = (select l.id from public.social_video_reviews l
                where l.post_id = new.id order by l.created_at desc limit 1)
    and v.status = 'passed' and v.missed is null
    and v.fingerprint = private.social_video_fingerprint(new.id);
  return null;
end;
$$;
revoke all on function private.note_sent_back_video() from public;
create trigger social_posts_sent_back_video
  after update of review on public.social_posts
  for each row when (new.review = 'sent_back' and old.review is distinct from 'sent_back'
                     and btrim(coalesce(new.review_note, '')) <> '')
  execute function private.note_sent_back_video();

do $$
declare
  fn text;
begin
  foreach fn in array array[
    'public.claim_social_autopilot_steps(int)',
    'public.release_social_autopilot_step(uuid)',
    'public.start_social_autopilot_video(uuid, text, text, text, int, int, text, int, text)',
    'public.file_social_autopilot_words(uuid, text, jsonb, text)',
    'public.finish_social_autopilot_run(uuid, text, text)'
  ]
  loop
    execute format('revoke all on function %s from public, anon, authenticated', fn);
    execute format('grant execute on function %s to service_role', fn);
  end loop;
end;
$$;
