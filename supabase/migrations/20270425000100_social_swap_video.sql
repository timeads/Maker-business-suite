-- Swapping one video for another in a draft was refused: a save writes the post's first picture
-- (asset_id) a moment before its list (asset_ids), and for that moment the rule counted the old
-- video and the new one together. What a post carries is its list; the single column only
-- speaks for a post that has no list.
create or replace function private.social_post_photos_only()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_assets uuid[] := array(
    select distinct x
    from unnest(
      case when cardinality(coalesce(new.asset_ids, '{}')) > 0 then new.asset_ids
           else array[new.asset_id] end) as x
    where x is not null);
begin
  if cardinality(v_assets) > 1 and exists (
    select 1 from public.social_assets a
    where a.id = any (v_assets) and a.mime_type like 'video/%'
  ) then
    raise exception 'video_alone' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
