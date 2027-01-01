-- Social → Studio: a person's own designs (SVG files, photos, videos kept as
-- stills), in folders, for the studio's picture engines to draw from.
--
-- What each one is called and which folder it is in is a row of
-- `social_studio_kept`, like a scene: each person's own. The file itself is in
-- a private bucket, under <workspace>/<person>/, written and read only through
-- the app's own route, which asks who is there first.

alter table public.social_studio_kept drop constraint social_studio_kept_list_check;
alter table public.social_studio_kept add constraint social_studio_kept_list_check
  check (list in ('scenes', 'films', 'visuals', 'designs'));

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('studio-designs', 'studio-designs', false, 12582912,
        array['image/svg+xml', 'image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

-- No client ever reads or writes this bucket directly, whatever other policy
-- storage may carry now or later. The server uses the service role.
create policy "studio designs are served by the app only" on storage.objects
  as restrictive for all to anon, authenticated
  using (bucket_id <> 'studio-designs')
  with check (bucket_id <> 'studio-designs');

-- As before (20270417000100_social_studio_films.sql), and designs: up to 5,000
-- of them with their folders and what is in the Trash. Past that it says so; it never drops one to make
-- room, as it does the oldest scene.
create or replace function public.keep_social_studio_doc(
  p_tenant_id uuid, p_list text, p_doc text, p_body jsonb
)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_me uuid := (select auth.uid());
begin
  perform private.require_member(p_tenant_id);
  perform private.require_tool(p_tenant_id, 'social');
  if p_body is null then
    delete from public.social_studio_kept k
    where k.tenant_id = p_tenant_id and k.user_id = v_me and k.list = p_list and k.doc = p_doc;
    return;
  end if;
  if p_list = 'designs' then
    if pg_column_size(p_body) > 4000 then
      raise exception 'design_not_valid' using errcode = '22023';
    end if;
    if not exists (
      select 1 from public.social_studio_kept k
      where k.tenant_id = p_tenant_id and k.user_id = v_me and k.list = 'designs'
        and k.doc = p_doc
    ) and (
      select count(*) from public.social_studio_kept k
      where k.tenant_id = p_tenant_id and k.user_id = v_me and k.list = 'designs'
    ) >= 5000 then
      raise exception 'designs_full' using errcode = '54000';
    end if;
  end if;
  insert into public.social_studio_kept (tenant_id, user_id, list, doc, body)
  values (p_tenant_id, v_me, p_list, p_doc, p_body)
  on conflict (tenant_id, user_id, list, doc)
    do update set body = excluded.body, updated_at = now();
  if p_list <> 'designs' then
    delete from public.social_studio_kept k
    where k.tenant_id = p_tenant_id and k.user_id = v_me and k.list = p_list and k.doc in (
      select k2.doc from public.social_studio_kept k2
      where k2.tenant_id = p_tenant_id and k2.user_id = v_me and k2.list = p_list
      order by k2.updated_at desc, k2.doc
      offset 200);
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Files to take out of storage once their design is gone, however it went
-- (removed by the person, the person gone, the workspace gone). The worker
-- empties it.
-- ---------------------------------------------------------------------------

create table private.studio_design_removals (
  storage_path text primary key,
  queued_at timestamptz not null default now(),
  locked_at timestamptz
);
alter table private.studio_design_removals enable row level security;
revoke all on private.studio_design_removals from public, anon, authenticated, service_role;

create function private.queue_studio_design_removal()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if old.body ->> 'kind' is distinct from 'folder' then
    insert into private.studio_design_removals (storage_path)
    values (old.tenant_id::text || '/' || old.user_id::text || '/' || old.doc),
           (old.tenant_id::text || '/' || old.user_id::text || '/' || old.doc || '.t')
    on conflict (storage_path) do update set queued_at = now(), locked_at = null;
  end if;
  return old;
end;
$$;
revoke all on function private.queue_studio_design_removal() from public;
create trigger social_studio_designs_removed
  after delete on public.social_studio_kept
  for each row when (old.list = 'designs')
  execute function private.queue_studio_design_removal();

-- Ten minutes' grace, and a design that is back (Undo) keeps its files.
create function public.claim_studio_design_removals(p_limit int default 100)
returns setof text
language plpgsql security definer set search_path = ''
as $$
begin
  delete from private.studio_design_removals r
  where exists (
    select 1 from public.social_studio_kept k
    where k.tenant_id = split_part(r.storage_path, '/', 1)::uuid
      and k.user_id = split_part(r.storage_path, '/', 2)::uuid
      and k.list = 'designs'
      and k.doc = split_part(split_part(r.storage_path, '/', 3), '.', 1));
  return query
    update private.studio_design_removals r
    set locked_at = now()
    where r.storage_path in (
      select s.storage_path from private.studio_design_removals s
      where s.queued_at < now() - interval '10 minutes'
        and (s.locked_at is null or s.locked_at < now() - interval '15 minutes')
      order by s.queued_at
      limit greatest(1, least(coalesce(p_limit, 100), 500))
      for update skip locked)
    returning r.storage_path;
end;
$$;

create function public.finish_studio_design_removals(p_paths text[])
returns void
language sql security definer set search_path = ''
as $$
  delete from private.studio_design_removals r where r.storage_path = any (p_paths);
$$;
revoke all on function public.claim_studio_design_removals(int) from public, anon, authenticated;
revoke all on function public.finish_studio_design_removals(text[]) from public, anon, authenticated;
grant execute on function public.claim_studio_design_removals(int) to service_role;
grant execute on function public.finish_studio_design_removals(text[]) to service_role;
