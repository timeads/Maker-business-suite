-- Social: duplicate a post, as it is or at another size.
--
-- `social_posts.copy_of` points a draft at the post it was copied from.
-- `file_social_post_copies` is a person's press on any post they can see,
-- drafts and posts that went out years ago alike. It only ever makes new
-- drafts with no day on them: the post copied is read and never changed, and
-- nothing is scheduled or sent. The new shape's slides are laid out by rule
-- in the app (`src/lib/social/reshape.ts`); here the words, places, accounts,
-- project and topic are copied from the stored post, never from the caller.

alter table public.social_posts
  add column copy_of uuid references public.social_posts (id) on delete set null,
  -- The press that made it, so a second press finds the first one's drafts.
  add column copy_key text check (copy_key is null or char_length(copy_key) <= 100);
create index social_posts_copy_of on public.social_posts (copy_of) where copy_of is not null;
create unique index social_posts_copy_key on public.social_posts (tenant_id, copy_key)
  where copy_key is not null;

-- `p_place`: 'same' (as it is: its own slides, photos or video), 'feed'
-- (`p_designs` is one design of up to ten slides) or 'story' (one design of
-- one slide per Story, since a Story is one picture; with no designs, the
-- post's video as it is). Returns the drafts, in order.
create function public.file_social_post_copies(
  p_tenant_id uuid, p_post_id uuid, p_key text, p_place text, p_designs jsonb default '[]'::jsonb
)
returns uuid[]
language plpgsql security definer set search_path = ''
as $$
declare
  v_post public.social_posts;
  v_key text := btrim(coalesce(p_key, ''));
  v_designs jsonb := coalesce(p_designs, '[]'::jsonb);
  v_design jsonb;
  v_count int;
  v_all uuid[];
  v_own uuid[];
  v_assets uuid[];
  v_channels text[];
  v_accounts uuid[];
  v_video boolean;
  v_ids uuid[];
  v_id uuid;
begin
  perform private.require_member(p_tenant_id);
  perform private.require_tool(p_tenant_id, 'social');
  if char_length(v_key) not between 8 and 90 or p_place is null
     or p_place not in ('same', 'feed', 'story') or jsonb_typeof(v_designs) <> 'array' then
    raise exception 'copy_not_valid' using errcode = '22023';
  end if;
  select * into v_post from public.social_posts p
  where p.id = p_post_id and p.tenant_id = p_tenant_id
  for update;
  if not found then
    raise exception 'Post not found' using errcode = 'P0002';
  end if;

  v_ids := array(
    select p.id from public.social_posts p
    where p.tenant_id = p_tenant_id and p.copy_of = p_post_id
      and p.copy_key in (select v_key || ':' || n from generate_series(1, 10) n)
    order by split_part(p.copy_key, ':', -1)::int);
  if cardinality(v_ids) > 0 then
    return v_ids;
  end if;

  v_all := case when cardinality(v_post.asset_ids) > 0 then v_post.asset_ids
                when v_post.asset_id is not null then array[v_post.asset_id]
                else '{}'::uuid[] end;
  v_all := array(
    select x from unnest(v_all) with ordinality as u(x, n)
    where exists (select 1 from public.social_assets a
                  where a.id = x and a.tenant_id = p_tenant_id)
    order by n);
  v_own := case when v_post.slides is null then v_all else array(
    select x from unnest(v_all) with ordinality as u(x, n)
    where not (x = any (v_post.slide_asset_ids)) order by n) end;
  v_video := exists (
    select 1 from public.social_assets a where a.id = any (v_own) and a.mime_type like 'video/%');

  v_count := jsonb_array_length(v_designs);
  if p_place = 'same' and v_count <> 0
     or p_place = 'feed' and v_count <> 1
     or p_place = 'story' and v_count > 10
     or p_place = 'story' and v_count = 0 and not v_video then
    raise exception 'copy_not_valid' using errcode = '22023';
  end if;
  for v_design in select d from jsonb_array_elements(v_designs) d loop
    if jsonb_typeof(v_design) <> 'object' or not private.social_slides_ok(v_design)
       or (p_place = 'story' and (coalesce(v_design ->> 'format', '') <> '9:16'
                                  or jsonb_array_length(v_design -> 'slides') <> 1))
       or (p_place = 'feed' and coalesce(v_design ->> 'format', '') not in ('4:5', '1:1')) then
      raise exception 'slides_not_valid' using errcode = '22023';
    end if;
  end loop;

  if p_place = 'story' then
    v_channels := array['instagram_story'];
  elsif p_place = 'same' then
    v_channels := v_post.channels;
  else
    v_channels := array(select c from unnest(v_post.channels) c where c <> 'instagram_story');
    if cardinality(v_channels) = 0 then
      v_channels := private.social_draft_channels(p_tenant_id, v_post.brand_id, true);
    end if;
  end if;
  -- The same accounts, where they're still in use for these places.
  v_accounts := array(
    select x from unnest(v_post.account_ids) with ordinality as u(x, n)
    where exists (
      select 1 from public.social_accounts a
      where a.id = x and a.tenant_id = p_tenant_id and a.brand_id = v_post.brand_id and a.active
        and a.network in (select private.social_place_network(c) from unnest(v_channels) c))
    order by n);

  v_ids := '{}';
  for i in 1 .. greatest(v_count, 1) loop
    v_design := case when p_place = 'same' then v_post.slides else v_designs -> (i - 1) end;
    v_assets := case when p_place = 'same' then v_own
                     when v_design is null then v_own[1:1]
                     else '{}'::uuid[] end;
    insert into public.social_posts
      (tenant_id, brand_id, caption, captions, asset_id, asset_ids, channels, account_ids, status,
       project_id, topic, slides, created_by, copy_of, copy_key)
    values
      (p_tenant_id, v_post.brand_id,
       case when p_place = 'story' then '' else v_post.caption end,
       case when p_place = 'story' then '{}'::jsonb else coalesce(v_post.captions, '{}'::jsonb) end,
       v_assets[1], v_assets, v_channels, v_accounts, 'draft',
       v_post.project_id, v_post.topic, v_design, (select auth.uid()), p_post_id, v_key || ':' || i)
    returning id into v_id;
    v_ids := v_ids || v_id;
  end loop;
  return v_ids;
end;
$$;
revoke all on function public.file_social_post_copies(uuid, uuid, text, text, jsonb) from public, anon;
grant execute on function public.file_social_post_copies(uuid, uuid, text, text, jsonb) to authenticated;
