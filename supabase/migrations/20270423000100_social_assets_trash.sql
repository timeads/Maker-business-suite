-- Assets gets a Trash. A file moved there leaves the library and every picker
-- at once, but stays in storage for 30 days, so it can be put back and a post
-- already scheduled with it still goes out. After that the worker deletes it
-- for good, unless something still shows it: a post, an email (whose readers
-- load the picture from here), or a setting such as a logo.

alter table public.social_assets
  add column trashed_at timestamptz,
  -- When the worker last found it due but still in use, so it isn't asked every hour.
  add column trash_checked_at timestamptz;
create index social_assets_trash_idx on public.social_assets (trashed_at) where trashed_at is not null;

-- Everything that picks photos already leaves hidden files out, so a file in
-- the Trash is always hidden too. Showing it again, whichever way, takes it out.
create function private.social_asset_out_of_trash()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.trashed_at is not null and not new.hidden then
    new.trashed_at := null;
    new.trash_checked_at := null;
  end if;
  return new;
end;
$$;
revoke all on function private.social_asset_out_of_trash() from public;
create trigger social_assets_out_of_trash
  before insert or update on public.social_assets
  for each row execute function private.social_asset_out_of_trash();

-- Where each of these files is shown. A file counts together with the copies
-- cropped from it. Posts, emails and settings name a file by its id or by its
-- place in storage, so both are looked for.
create function private.social_assets_used(p_tenant_id uuid, p_asset_ids uuid[])
returns table (asset_id uuid, posts int, emails int, settings int)
language sql stable security definer set search_path = ''
as $$
  with files as materialized (
    select coalesce(a.fitted_from, a.id) as asset_id, a.id, a.storage_path
    from public.social_assets a
    where a.tenant_id = p_tenant_id
      and (a.id = any (p_asset_ids) or a.fitted_from = any (p_asset_ids))
  ),
  needles as materialized (
    select f.asset_id, f.id::text as needle from files f
    union all
    select f.asset_id, f.storage_path from files f
  ),
  places as materialized (
    select 'post' as kind, p.id, to_jsonb(p)::text as body
    from public.social_posts p where p.tenant_id = p_tenant_id
    union all
    select 'email', e.id, to_jsonb(e)::text from public.emails e where e.tenant_id = p_tenant_id
    union all
    select 'email', c.id, c.html from public.email_campaigns c where c.tenant_id = p_tenant_id
    union all
    select 'setting', s.id, s.body::text from public.configs s where s.tenant_id = p_tenant_id
  ),
  hits as (
    select distinct n.asset_id, w.kind, w.id
    from needles n join places w on position(n.needle in w.body) > 0
  )
  select i.id,
         (count(*) filter (where h.kind = 'post'))::int,
         (count(*) filter (where h.kind = 'email'))::int,
         (count(*) filter (where h.kind = 'setting'))::int
  from unnest(p_asset_ids) as i(id)
  left join hits h on h.asset_id = i.id
  group by i.id;
$$;
revoke all on function private.social_assets_used(uuid, uuid[]) from public;

-- What a person is told before they remove files, and beside each one in the Trash.
create function public.social_asset_uses(p_tenant_id uuid, p_asset_ids uuid[])
returns table (asset_id uuid, posts int, emails int, settings int)
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform private.require_tool(p_tenant_id, 'social');
  if cardinality(coalesce(p_asset_ids, '{}')) > 400 then
    raise exception 'Too many files at once' using errcode = '22023';
  end if;
  return query select u.asset_id, u.posts, u.emails, u.settings
  from private.social_assets_used(p_tenant_id, coalesce(p_asset_ids, '{}')) u
  where exists (
    select 1 from public.social_assets a where a.id = u.asset_id and a.tenant_id = p_tenant_id
  );
end;
$$;

-- Into the Trash (the whole team, like putting a file away).
create function public.trash_social_assets(p_tenant_id uuid, p_asset_ids uuid[])
returns int
language plpgsql security definer set search_path = ''
as $$
declare
  v_count int;
begin
  perform private.require_tool(p_tenant_id, 'social');
  update public.social_assets a
  set hidden = true, trashed_at = now(), trash_checked_at = null
  where a.tenant_id = p_tenant_id and a.id = any (coalesce(p_asset_ids, '{}'))
    and a.trashed_at is null and a.fitted_from is null;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- And back into the library.
create function public.restore_social_assets(p_tenant_id uuid, p_asset_ids uuid[])
returns int
language plpgsql security definer set search_path = ''
as $$
declare
  v_count int;
begin
  perform private.require_tool(p_tenant_id, 'social');
  update public.social_assets a set hidden = false
  where a.tenant_id = p_tenant_id and a.id = any (coalesce(p_asset_ids, '{}'))
    and a.trashed_at is not null;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- Files whose rows are gone, for the worker to take out of storage.
create table private.social_file_removals (
  storage_path text primary key,
  queued_at timestamptz not null default now(),
  locked_at timestamptz
);
alter table private.social_file_removals enable row level security;
revoke all on private.social_file_removals from public, anon, authenticated, service_role;

-- The one place a file is deleted for good: only from the Trash, and never
-- while something still shows it. Its cropped copies go with it.
create function private.delete_trashed_social_assets(p_tenant_id uuid, p_asset_ids uuid[])
returns int
language plpgsql security definer set search_path = ''
as $$
declare
  v_ids uuid[];
  v_count int;
begin
  select coalesce(array_agg(t.id), '{}') into v_ids from (
    select a.id from public.social_assets a
    where a.tenant_id = p_tenant_id and a.id = any (p_asset_ids) and a.trashed_at is not null
    order by a.id
    for update
  ) t;
  select coalesce(array_agg(u.asset_id), '{}') into v_ids
  from private.social_assets_used(p_tenant_id, v_ids) u
  where u.posts + u.emails + u.settings = 0;
  insert into private.social_file_removals (storage_path)
  select a.storage_path from public.social_assets a
  where a.tenant_id = p_tenant_id and (a.id = any (v_ids) or a.fitted_from = any (v_ids))
  on conflict (storage_path) do nothing;
  delete from public.social_assets a where a.tenant_id = p_tenant_id and a.id = any (v_ids);
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
revoke all on function private.delete_trashed_social_assets(uuid, uuid[]) from public;

-- "Delete for good" in the Trash. Owners and admins only; what is still in use
-- stays, so the number that went can be smaller than the number asked for.
create function public.delete_social_assets(p_tenant_id uuid, p_asset_ids uuid[])
returns int
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.require_tool(p_tenant_id, 'social');
  perform private.require_manager(p_tenant_id);
  if cardinality(coalesce(p_asset_ids, '{}')) > 400 then
    raise exception 'Too many files at once' using errcode = '22023';
  end if;
  return private.delete_trashed_social_assets(p_tenant_id, coalesce(p_asset_ids, '{}'));
end;
$$;

do $$
declare
  fn text;
begin
  foreach fn in array array[
    'public.social_asset_uses(uuid, uuid[])',
    'public.trash_social_assets(uuid, uuid[])',
    'public.restore_social_assets(uuid, uuid[])',
    'public.delete_social_assets(uuid, uuid[])'
  ]
  loop
    execute format('revoke all on function %s from public, anon', fn);
    execute format('grant execute on function %s to authenticated', fn);
  end loop;
end;
$$;

-- The worker's hourly look: what has been in the Trash for 30 days goes. One
-- still in use is looked at again in a week. Returns how many went.
create function public.purge_social_trash(p_limit int default 200)
returns int
language plpgsql security definer set search_path = ''
as $$
declare
  v_tenant uuid;
  v_ids uuid[];
  v_total int := 0;
begin
  for v_tenant, v_ids in
    select d.tenant_id, array_agg(d.id) from (
      select a.tenant_id, a.id from public.social_assets a
      where a.trashed_at < now() - interval '30 days'
        and (a.trash_checked_at is null or a.trash_checked_at < now() - interval '7 days')
      order by a.trashed_at
      limit greatest(1, least(coalesce(p_limit, 200), 500))
    ) d group by d.tenant_id
  loop
    v_total := v_total + private.delete_trashed_social_assets(v_tenant, v_ids);
    update public.social_assets a set trash_checked_at = now()
    where a.tenant_id = v_tenant and a.id = any (v_ids) and a.trashed_at is not null;
  end loop;
  return v_total;
end;
$$;

create function public.claim_social_file_removals(p_limit int default 100)
returns setof text
language sql security definer set search_path = ''
as $$
  update private.social_file_removals r
  set locked_at = now()
  where r.storage_path in (
    select s.storage_path from private.social_file_removals s
    where s.locked_at is null or s.locked_at < now() - interval '10 minutes'
    order by s.queued_at
    limit greatest(1, least(coalesce(p_limit, 100), 500))
    for update skip locked
  )
  returning r.storage_path;
$$;

create function public.finish_social_file_removals(p_paths text[])
returns void
language sql security definer set search_path = ''
as $$
  delete from private.social_file_removals r where r.storage_path = any (p_paths);
$$;

do $$
declare
  fn text;
begin
  foreach fn in array array[
    'public.purge_social_trash(int)',
    'public.claim_social_file_removals(int)',
    'public.finish_social_file_removals(text[])'
  ]
  loop
    execute format('revoke all on function %s from public, anon, authenticated', fn);
    execute format('grant execute on function %s to service_role', fn);
  end loop;
end;
$$;
