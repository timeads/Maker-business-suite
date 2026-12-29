-- Social autopilot, "Automatic" (docs/social-autopilot.md, step 4 continued).
--
-- The owner's yes to the change of CLAUDE.md rule 6 (29 Dec 2026): for a brand
-- an owner switched to Automatic, a video that passed every check is
-- scheduled with nobody pressing, under these rules, all held here:
--
--   * Only when its latest look passed on exactly that file and those words.
--     Change either while it waits and it goes back to Review for a person.
--   * At least 12 hours before it goes, so there is time to see it and press
--     "Stop it" (`stop_social_autopilot_post`). Closer than that, it waits in
--     Review as before.
--   * Never while one of the brand's accounts needs connecting again, or
--     after its last two posts made this way both failed: then it waits in
--     Review with the reason, until an owner saves the setting again.
--   * Switching the brand back to "Ask me first" (or off) puts what it
--     scheduled and hasn't sent back into Review.
--   * The approval trigger takes one more kind of approval, "autopilot",
--     and only on those terms, whoever writes the row.
--
-- No model is on the posting path: the models wrote and looked earlier, and
-- their answers are stored data. Code here decides.

alter table public.social_posts
  add column approved_via text check (approved_via is null or approved_via = 'autopilot');

alter table public.social_autopilot_runs
  -- How a ready run left: scheduled to go by itself, or waiting in Review.
  add column went text check (went is null or went in ('scheduled', 'review'));

-- "automatic" or "ask" for a brand, as its setting reads now.
create function private.social_autopilot_mode(p_tenant_id uuid, p_brand_id uuid)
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
    limit 1), 'ask');
$$;
revoke all on function private.social_autopilot_mode(uuid, uuid) from public;

-- TikTok's choices for a post the autopilot schedules, from the brand's
-- setting (`tiktok_privacy`, `tiktok_brand`): who can see it ("Only you"
-- unless the owner picked otherwise) and whether it promotes the business's
-- own brand. Comments, duets and stitches stay off. Null when unreadable.
create function private.social_autopilot_tiktok_options(p_tenant_id uuid, p_brand_id uuid)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'privacy_level', case
      when e ->> 'tiktok_privacy' in ('PUBLIC_TO_EVERYONE', 'MUTUAL_FOLLOW_FRIENDS',
                                      'FOLLOWER_OF_CREATOR', 'SELF_ONLY')
        then e ->> 'tiktok_privacy' else 'SELF_ONLY' end,
    'allow_comment', false, 'allow_duet', false, 'allow_stitch', false,
    'brand_organic', coalesce(e -> 'tiktok_brand' = 'true'::jsonb, false),
    'brand_content', false)
  from public.configs c
  cross join lateral jsonb_array_elements(
    case when jsonb_typeof(c.body -> 'brands') = 'array' then c.body -> 'brands'
         else '[]'::jsonb end) e
  where c.tenant_id = p_tenant_id and c.module = 'social' and c.key = 'autopilot'
    and jsonb_typeof(e) = 'object' and e ->> 'brand_id' = p_brand_id::text
  limit 1;
$$;
revoke all on function private.social_autopilot_tiktok_options(uuid, uuid) from public;

-- Why the brand may not post by itself right now, in words; null when it may.
create function private.social_autopilot_hold_reason(p_tenant_id uuid, p_brand_id uuid)
returns text
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_saved timestamptz;
begin
  if exists (
    select 1 from public.social_accounts a
    where a.tenant_id = p_tenant_id and a.brand_id = p_brand_id and a.active
      and a.needs_login
  ) then
    return 'One of its accounts needs connecting again, so it waits for you in Review.';
  end if;
  select c.updated_at into v_saved from public.configs c
  where c.tenant_id = p_tenant_id and c.module = 'social' and c.key = 'autopilot';
  if (
    select count(*) = 2 and bool_and(x.status = 'failed') from (
      select p.status from public.social_posts p
      where p.tenant_id = p_tenant_id and p.brand_id = p_brand_id
        and p.approved_via = 'autopilot' and p.status in ('published', 'failed')
        and p.updated_at > coalesce(v_saved, '-infinity'::timestamptz)
      order by p.scheduled_for desc limit 2
    ) x
  ) then
    return 'Its last two posts made by itself didn''t go out, so it waits for you in Review until the setting is saved again.';
  end if;
  return null;
end;
$$;
revoke all on function private.social_autopilot_hold_reason(uuid, uuid) from public;

-- Whether this post, as it now reads, may be scheduled by the autopilot: an
-- autopilot run made it, the brand is on Automatic, and the latest look passed
-- on exactly these words and files (the same fingerprint as
-- `private.social_video_fingerprint`, worked out on the row being written).
create function private.social_autopilot_passes(p_post public.social_posts)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.social_autopilot_runs r
    where r.post_id = p_post.id and r.tenant_id = p_post.tenant_id
      and r.brand_id = p_post.brand_id
      and private.social_autopilot_mode(r.tenant_id, r.brand_id) = 'automatic'
  ) and coalesce((
    select v.status = 'passed'
       and v.fingerprint = md5(jsonb_build_array(
         p_post.caption, p_post.captions, p_post.asset_ids, p_post.asset_id)::text)
    from public.social_video_reviews v
    where v.post_id = p_post.id
    order by v.created_at desc limit 1), false);
$$;
revoke all on function private.social_autopilot_passes(public.social_posts) from public;

-- As before (20270125000100), plus the autopilot's approval. A person's
-- approval always clears it. A post the autopilot scheduled whose words or
-- files changed since its look (or whose brand left Automatic) goes back to
-- Review instead of out.
create or replace function private.social_post_approval_check()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.approved_by is not null then
    new.approved_via := null;
  end if;
  if new.approved_via = 'autopilot' and new.status = 'scheduled'
     and (tg_op = 'INSERT' or old.status <> 'publishing') then
    if private.social_autopilot_passes(new) then
      return new;
    end if;
    if tg_op = 'UPDATE' and old.status = 'scheduled' and old.approved_via = 'autopilot' then
      new.status := 'draft';
      new.planned_for := case when old.scheduled_for > now() then old.scheduled_for end;
      new.scheduled_for := null;
      new.review := 'waiting';
      new.submitted_at := now();
      new.approved_via := null;
      new.approved_at := null;
      return new;
    end if;
    raise exception 'needs_approval' using errcode = 'P0001';
  end if;
  if new.status = 'scheduled'
     and (tg_op = 'INSERT' or old.status <> 'publishing')
     and private.social_requires_approval(new.tenant_id)
     and (new.approved_by is null or not private.can_approve_social(new.tenant_id, new.approved_by))
  then
    raise exception 'needs_approval' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

-- A brand taken off Automatic: what it scheduled and hasn't sent goes back
-- to Review (the approval check does the moving).
create function private.social_autopilot_setting_saved()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  update public.social_posts p
  set updated_at = now()
  where p.tenant_id = new.tenant_id and p.approved_via = 'autopilot'
    and p.status = 'scheduled'
    and private.social_autopilot_mode(p.tenant_id, p.brand_id) <> 'automatic';
  return null;
end;
$$;
revoke all on function private.social_autopilot_setting_saved() from public;
create trigger configs_autopilot_saved
  after insert or update on public.configs
  for each row when (new.module = 'social' and new.key = 'autopilot')
  execute function private.social_autopilot_setting_saved();

-- "Stop it": a post the autopilot scheduled goes back to Review, before it
-- goes. Anyone who may approve posts can press it.
create function public.stop_social_autopilot_post(p_tenant_id uuid, p_post_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_post public.social_posts;
begin
  perform private.require_member(p_tenant_id);
  if not private.can_approve_social(p_tenant_id, auth.uid()) then
    raise exception 'not_approver' using errcode = '42501';
  end if;
  select * into v_post from public.social_posts p
  where p.id = p_post_id and p.tenant_id = p_tenant_id for update;
  if not found then
    raise exception 'Post not found' using errcode = 'P0002';
  end if;
  if v_post.status <> 'scheduled' or v_post.approved_via is distinct from 'autopilot' then
    raise exception 'not_waiting' using errcode = 'P0001';
  end if;
  update public.social_posts p
  set status = 'draft',
      planned_for = case when v_post.scheduled_for > now() then v_post.scheduled_for end,
      scheduled_for = null, review = 'waiting', submitted_at = now(),
      approved_via = null, approved_at = null
  where p.id = p_post_id;
end;
$$;
revoke all on function public.stop_social_autopilot_post(uuid, uuid) from public, anon;
grant execute on function public.stop_social_autopilot_post(uuid, uuid) to authenticated;

-- As before (20270408000100), except that a ready video of a brand on
-- Automatic is scheduled for its time when nothing holds it, at least 12
-- hours ahead; otherwise it waits in Review with the reason as the run's
-- problem. Returns whether to tell the team.
create or replace function public.finish_social_autopilot_run(
  p_run_id uuid, p_status text, p_problem text
)
returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v_run public.social_autopilot_runs%rowtype;
  v_post public.social_posts%rowtype;
  v_problem text := left(btrim(coalesce(p_problem, '')), 400);
  v_before text;
  v_went text;
  v_hold text;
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
    v_went := 'review';
    if private.social_autopilot_mode(v_run.tenant_id, v_run.brand_id) = 'automatic' then
      v_hold := private.social_autopilot_hold_reason(v_run.tenant_id, v_run.brand_id);
      if v_hold is null and v_run.slot_at < now() + interval '12 hours' then
        v_hold := 'It was ready less than 12 hours before its time, so it waits for you in Review.';
      end if;
      if v_hold is null then
        select * into v_post from public.social_posts p where p.id = v_run.post_id;
        begin
          perform private.check_social_schedule(
            v_post.channels, v_post.caption,
            v_post.asset_id is not null or cardinality(v_post.asset_ids) > 0, v_run.slot_at);
          update public.social_posts p
          set target_options = coalesce(p.target_options, '{}'::jsonb) || coalesce((
                select jsonb_object_agg(a.id::text,
                  private.social_autopilot_tiktok_options(v_run.tenant_id, v_run.brand_id))
                from public.social_accounts a
                where a.id = any (p.account_ids) and a.network = 'tiktok'
                  and not (coalesce(p.target_options, '{}'::jsonb) ? a.id::text)), '{}'::jsonb),
              status = 'scheduled', scheduled_for = v_run.slot_at, planned_for = null,
              review = null, review_note = null, submitted_at = now(),
              approved_by = null, approved_via = 'autopilot', approved_at = now(),
              error = null, attempts = 0, locked_at = null, results = '{}'::jsonb
          where p.id = v_run.post_id;
          v_went := 'scheduled';
        exception when others then
          v_hold := 'It couldn''t be scheduled (' || left(sqlerrm, 120) || '), so it waits for you in Review.';
        end;
      end if;
      v_problem := coalesce(v_hold, '');
    end if;
    if v_went = 'review' then
      update public.social_posts p
      set review = 'waiting', submitted_at = now(),
          planned_for = case when v_run.slot_at > now() then v_run.slot_at end
      where p.id = v_run.post_id;
    end if;
  end if;
  select r.problem into v_before from public.social_autopilot_runs r
  where r.brand_id = v_run.brand_id and r.finished_at is not null
  order by r.finished_at desc limit 1;
  update public.social_autopilot_runs r
  set status = p_status, problem = v_problem, went = v_went, locked_at = null,
      finished_at = now()
  where r.id = v_run.id;
  return p_status in ('ready', 'stuck')
    or (p_status = 'skipped' and v_problem is distinct from v_before);
end;
$$;
