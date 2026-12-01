-- Social: bringing a photo and video library across from another app
-- (Settings → Social & emails → Bring your library across; docs/social-import.md).
-- Owners and admins only.
--
-- The person's browser reads a list of files (a CSV), fetches each file from
-- its address and uploads it through the same checked path as any other
-- upload (`startUpload`, then the server reads back what arrived). The
-- server never fetches anything the list names. What this migration adds:
--
--  * `social_assets.source_ref` (already used for shop product photos, as
--    `shopify:product:…`) now also holds `library:<the old app's id>`, made
--    only in here, so the two can't collide and a file is never brought in
--    twice in one workspace.
--  * `social_assets.import_pending`: a file that has arrived but whose tags,
--    folder and project haven't been filed yet. A run that stops between the
--    two steps leaves it pending, and the next run files it without
--    uploading it again.
--  * `social_projects.source_ref`: `library:<the old project's id>`, so a
--    project is made once however many runs and files name it.
--  * `social_library_imports`: one row per filed batch, under the batch's
--    request key, so a second press of the same batch does nothing twice.

alter table public.social_assets
  add column import_pending boolean not null default false;

alter table public.social_projects
  add column source_ref text check (source_ref is null or char_length(source_ref) between 1 and 120);
create unique index social_projects_source_ref_idx
  on public.social_projects (tenant_id, source_ref) where source_ref is not null;

create table public.social_library_imports (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  request_key uuid not null,
  counts jsonb not null check (jsonb_typeof(counts) = 'object'),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  unique (tenant_id, request_key)
);
create index social_library_imports_tenant_idx
  on public.social_library_imports (tenant_id, created_at desc);
alter table public.social_library_imports enable row level security;
create policy "managers read their library imports" on public.social_library_imports
  for select to authenticated
  using (private.has_tenant_role(tenant_id, array['owner', 'admin']::public.membership_role[]));
create policy "only people with the tool read it" on public.social_library_imports as restrictive
  for select to authenticated
  using (tenant_id in (select private.tool_tenant_ids(array['social']::text[])));
create trigger tool_write_guard before insert or update or delete on public.social_library_imports
  for each row execute function private.tool_write_guard('social');
revoke all on public.social_library_imports from public, anon, authenticated, service_role;
grant select on public.social_library_imports to authenticated, service_role;

-- The reference a file or project from another app is kept under. The old
-- app's id is text of its own (a uuid, a number, a path): up to 100 characters.
create function private.social_library_ref(p_source_id text)
returns text
language plpgsql immutable set search_path = ''
as $$
declare
  v_id text := btrim(coalesce(p_source_id, ''));
begin
  if v_id = '' or char_length(v_id) > 100 then
    return null;
  end if;
  return 'library:' || v_id;
end;
$$;
revoke all on function private.social_library_ref(text) from public;

-- ---------------------------------------------------------------------------
-- The server, once it has checked what arrived (service role)
-- ---------------------------------------------------------------------------

-- Records a file brought across from another app, waiting to be filed.
-- Returns its id, the same id again for a path already recorded (a repeated
-- press), or null when a file with that old id is already in the library: the
-- caller then removes the copy it just stored.
create function public.register_imported_social_asset(
  p_tenant_id uuid, p_storage_path text, p_mime_type text, p_bytes int, p_created_by uuid,
  p_title text, p_source_id text
)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_ref text := private.social_library_ref(p_source_id);
  v_id uuid;
begin
  if p_storage_path not like p_tenant_id::text || '/%' then
    raise exception 'Bad path' using errcode = '22023';
  end if;
  if v_ref is null then
    raise exception 'A source is needed' using errcode = '22023';
  end if;
  select a.id into v_id from public.social_assets a
  where a.tenant_id = p_tenant_id and a.storage_path = p_storage_path and a.source_ref = v_ref;
  if v_id is not null then
    return v_id;
  end if;
  insert into public.social_assets
    (tenant_id, storage_path, mime_type, bytes, created_by, title, source_ref, import_pending)
  values (p_tenant_id, p_storage_path, p_mime_type, p_bytes, p_created_by,
          left(btrim(coalesce(p_title, '')), 120), v_ref, true)
  on conflict (tenant_id, source_ref) where source_ref is not null do nothing
  returning id into v_id;
  return v_id;
end;
$$;
revoke all on function public.register_imported_social_asset(uuid, text, text, int, uuid, text, text)
  from public, anon, authenticated;
grant execute on function public.register_imported_social_asset(uuid, text, text, int, uuid, text, text)
  to service_role;

-- ---------------------------------------------------------------------------
-- Owners and admins
-- ---------------------------------------------------------------------------

-- Which of these old ids are already in the library, and which of those
-- arrived but still wait to be filed.
create function public.social_library_here(p_tenant_id uuid, p_source_ids text[])
returns table (source_id text, pending boolean)
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform private.require_manager(p_tenant_id);
  perform private.require_tool(p_tenant_id, 'social');
  if cardinality(coalesce(p_source_ids, '{}')) > 20000 then
    raise exception 'too_many' using errcode = '22023';
  end if;
  return query
    select substr(a.source_ref, 9), a.import_pending
    from public.social_assets a
    where a.tenant_id = p_tenant_id
      and a.source_ref = any (
        array(select private.social_library_ref(x) from unnest(coalesce(p_source_ids, '{}')) as x));
end;
$$;

-- Files a batch of files that arrived: tags (added to what's there), a
-- folder (made by name when there isn't one; folders are one level), a
-- project (found by the old project's id, else by name, else made), what
-- each photo is (process, finished, artwork; a video can only be a process
-- shot) and, only where the photo's own bytes said nothing, when it was
-- taken as the list says. Only files still waiting are touched, so a
-- person's later changes are never undone by another run.
--
-- p_files: [{"source_id", "tags": [..], "folder", "role", "taken_at",
--            "project": {"source_id", "name", "note", "topic", "archived"}}]
-- Returns {"filed", "missing", "folders_made", "projects_made",
--          "taken_from_photo", "taken_from_list", "results": [{"source_id", "taken"}],
--          "repeated"}.
create function public.file_social_library(
  p_tenant_id uuid, p_request_key uuid, p_files jsonb
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_file jsonb;
  v_ref text;
  v_asset record;
  v_folder_name text;
  v_folder uuid;
  v_project jsonb;
  v_project_ref text;
  v_project_name text;
  v_project_id uuid;
  v_role text;
  v_taken timestamptz;
  v_taken_from text;
  v_filed int := 0;
  v_missing int := 0;
  v_folders int := 0;
  v_projects int := 0;
  v_from_photo int := 0;
  v_from_list int := 0;
  v_results jsonb := '[]'::jsonb;
  v_counts jsonb;
begin
  perform private.require_manager(p_tenant_id);
  perform private.require_tool(p_tenant_id, 'social');
  if p_request_key is null then
    raise exception 'A request key is needed' using errcode = '22023';
  end if;
  if jsonb_typeof(coalesce(p_files, 'null'::jsonb)) <> 'array' or jsonb_array_length(p_files) > 50 then
    raise exception 'too_many' using errcode = '22023';
  end if;
  -- Waits for an earlier press to finish, then sees what it wrote.
  perform 1 from public.tenants t where t.id = p_tenant_id for update;
  select i.counts || jsonb_build_object('repeated', true) into v_counts
  from public.social_library_imports i
  where i.tenant_id = p_tenant_id and i.request_key = p_request_key;
  if v_counts is not null then
    return v_counts;
  end if;

  for v_file in select * from jsonb_array_elements(p_files)
  loop
    v_ref := private.social_library_ref(v_file ->> 'source_id');
    select a.id, a.mime_type, a.taken_at into v_asset
    from public.social_assets a
    where a.tenant_id = p_tenant_id and a.source_ref = v_ref and a.import_pending
    for update;
    if v_ref is null or v_asset.id is null then
      v_missing := v_missing + 1;
      continue;
    end if;

    -- The folder, by name (capitals and outer spaces don't matter).
    v_folder := null;
    v_folder_name := left(btrim(coalesce(v_file ->> 'folder', '')), 60);
    if v_folder_name <> '' then
      select f.id into v_folder from public.social_folders f
      where f.tenant_id = p_tenant_id and lower(btrim(f.name)) = lower(v_folder_name)
      order by f.created_at limit 1;
      if v_folder is null
         and (select count(*) from public.social_folders f where f.tenant_id = p_tenant_id) < 200 then
        insert into public.social_folders (tenant_id, name, created_by)
        values (p_tenant_id, v_folder_name, auth.uid())
        returning id into v_folder;
        v_folders := v_folders + 1;
      end if;
    end if;

    -- The project: by the old project's id, else by name, else a new one.
    v_project_id := null;
    v_project := v_file -> 'project';
    if jsonb_typeof(v_project) = 'object' then
      v_project_ref := private.social_library_ref(v_project ->> 'source_id');
      v_project_name := left(btrim(coalesce(v_project ->> 'name', '')), 80);
      if v_project_ref is not null then
        select p.id into v_project_id from public.social_projects p
        where p.tenant_id = p_tenant_id and p.source_ref = v_project_ref;
      end if;
      if v_project_id is null and v_project_name <> '' then
        select p.id into v_project_id from public.social_projects p
        where p.tenant_id = p_tenant_id and lower(btrim(p.name)) = lower(v_project_name)
          and (v_project_ref is null or p.source_ref is null)
        order by p.archived_at nulls first, p.created_at limit 1;
        if v_project_id is not null and v_project_ref is not null then
          update public.social_projects p set source_ref = v_project_ref where p.id = v_project_id;
        end if;
      end if;
      if v_project_id is null and v_project_name <> '' then
        insert into public.social_projects
          (tenant_id, name, note, topic, archived_at, source_ref, created_by)
        values (p_tenant_id, v_project_name,
                left(btrim(coalesce(v_project ->> 'note', '')), 2000),
                nullif(left(btrim(coalesce(v_project ->> 'topic', '')), 40), ''),
                case when coalesce((v_project ->> 'archived')::boolean, false) then now() end,
                v_project_ref, auth.uid())
        returning id into v_project_id;
        v_projects := v_projects + 1;
      end if;
    end if;

    v_role := v_file ->> 'role';
    if v_role is not null and (v_role not in ('process', 'finished', 'artwork')
       or (v_role <> 'process' and v_asset.mime_type not like 'image/%')) then
      v_role := null;
    end if;

    -- When it was taken: the photo's own word first (kept as it arrived),
    -- then the list's, if it is a time that could be true.
    v_taken := null;
    if v_asset.taken_at is not null then
      v_taken_from := 'photo';
      v_from_photo := v_from_photo + 1;
    else
      begin
        v_taken := (v_file ->> 'taken_at')::timestamptz;
      exception when others then
        v_taken := null;
      end;
      if v_taken is not null
         and (v_taken < '2000-01-01'::timestamptz or v_taken > now() + interval '1 day') then
        v_taken := null;
      end if;
      v_taken_from := case when v_taken is null then 'none' else 'list' end;
      if v_taken is not null then
        v_from_list := v_from_list + 1;
      end if;
    end if;

    update public.social_assets a
    set tags = private.tidy_tags(a.tags || array(
          select jsonb_array_elements_text(
            case when jsonb_typeof(v_file -> 'tags') = 'array' then v_file -> 'tags' else '[]'::jsonb end))),
        folder_id = coalesce(v_folder, a.folder_id),
        project_id = coalesce(v_project_id, a.project_id),
        role = coalesce(v_role, a.role),
        taken_at = coalesce(a.taken_at, v_taken),
        import_pending = false
    where a.id = v_asset.id;
    v_filed := v_filed + 1;
    v_results := v_results || jsonb_build_object(
      'source_id', substr(v_ref, 9), 'taken', v_taken_from);
  end loop;

  v_counts := jsonb_build_object(
    'filed', v_filed, 'missing', v_missing, 'folders_made', v_folders,
    'projects_made', v_projects, 'taken_from_photo', v_from_photo,
    'taken_from_list', v_from_list, 'results', v_results);
  insert into public.social_library_imports (tenant_id, request_key, counts, created_by)
  values (p_tenant_id, p_request_key, v_counts, auth.uid());
  return v_counts || jsonb_build_object('repeated', false);
end;
$$;

do $$
declare
  fn text;
begin
  foreach fn in array array[
    'public.social_library_here(uuid, text[])',
    'public.file_social_library(uuid, uuid, jsonb)'
  ]
  loop
    execute format('revoke all on function %s from public, anon', fn);
    execute format('grant execute on function %s to authenticated', fn);
  end loop;
end;
$$;
