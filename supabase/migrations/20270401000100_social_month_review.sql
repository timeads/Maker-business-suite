-- The month review screen (Social → Your month): a person goes through the
-- month's drafts one at a time and changes the words in place. This is the
-- one write it adds: a draft's words, and nothing else about it.
--
-- `p_seen` is the post's `updated_at` when the screen read it, so words typed
-- over a version someone else changed meanwhile are refused, not saved over
-- it. Only a post that can still be changed (`private.social_post_open`). The
-- edits trigger on `social_posts` notes the change against Claude's draft as
-- it does for the composer, so the month's edits feed the style notes too.
-- Returns the post's new `updated_at` for the next save.

create function public.set_social_post_caption(
  p_tenant_id uuid, p_post_id uuid, p_seen timestamptz, p_caption text
)
returns timestamptz
language plpgsql security definer set search_path = ''
as $$
declare
  v_post public.social_posts;
  v_caption text := btrim(coalesce(p_caption, ''));
  v_at timestamptz;
begin
  perform private.require_member(p_tenant_id);
  perform private.require_tool(p_tenant_id, 'social');
  select * into v_post from public.social_posts p
  where p.id = p_post_id and p.tenant_id = p_tenant_id
  for update;
  if not found then
    raise exception 'Post not found' using errcode = 'P0002';
  end if;
  if not private.social_post_open(v_post) then
    raise exception 'locked' using errcode = 'P0001';
  end if;
  if p_seen is distinct from v_post.updated_at then
    raise exception 'changed_meanwhile' using errcode = 'P0001';
  end if;
  if char_length(v_caption) > 2200 then
    raise exception 'caption_too_long' using errcode = 'P0001';
  end if;
  if v_caption = '' and v_post.asset_id is null and cardinality(v_post.asset_ids) = 0 then
    raise exception 'bad_caption' using errcode = '22023';
  end if;
  if v_caption = v_post.caption then
    return v_post.updated_at;
  end if;
  update public.social_posts p set caption = v_caption
  where p.id = p_post_id
  returning p.updated_at into v_at;
  return v_at;
end;
$$;

revoke all on function public.set_social_post_caption(uuid, uuid, timestamptz, text) from public;
grant execute on function public.set_social_post_caption(uuid, uuid, timestamptz, text)
  to authenticated;
