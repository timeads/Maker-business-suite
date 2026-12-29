-- Social → Studio: a film straight to a draft, with the cover a person picked,
-- and what a person keeps in the studio (scenes, films, pictures) following
-- them between devices.
--
-- `file_social_studio_draft` is a person's press ("Send to Social as a
-- draft"). It only ever makes a draft with no day on it; nothing is scheduled
-- or sent. `social_studio_kept` is each person's own: recipes as text, never
-- a recording. Nobody else on the team reads them.

alter table public.social_assets
  -- For a video: the moment (in thousandths of a second) its cover is taken from.
  add column cover_ms integer check (cover_ms between 0 and 3600000);

create function public.file_social_studio_draft(
  p_tenant_id uuid, p_asset_id uuid, p_caption text, p_cover_ms integer default null
)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_brand uuid;
  v_id uuid;
begin
  perform private.require_member(p_tenant_id);
  perform private.require_tool(p_tenant_id, 'social');
  if p_cover_ms is not null and p_cover_ms not between 0 and 3600000 then
    raise exception 'cover_not_valid' using errcode = '22023';
  end if;
  -- The row's lock makes a second press wait, then find the first one's draft.
  perform 1 from public.social_assets a
  where a.id = p_asset_id and a.tenant_id = p_tenant_id and not a.hidden
    and a.mime_type like 'video/%'
  for update;
  if not found then
    raise exception 'Video not found' using errcode = 'P0002';
  end if;
  select p.id into v_id from public.social_posts p
  where p.tenant_id = p_tenant_id and p.asset_ids = array[p_asset_id]
  order by p.created_at limit 1;
  if v_id is not null then
    return v_id;
  end if;
  select b.id into v_brand from public.brands b
  where b.tenant_id = p_tenant_id and b.is_default;

  update public.social_assets a set cover_ms = p_cover_ms where a.id = p_asset_id;
  insert into public.social_posts
    (tenant_id, brand_id, caption, asset_id, asset_ids, channels, status, created_by)
  values
    (p_tenant_id, v_brand, left(btrim(coalesce(p_caption, '')), 2200), p_asset_id,
     array[p_asset_id],
     private.social_draft_channels(p_tenant_id, v_brand, true)
       || case when exists (
            select 1 from public.social_accounts a
            where a.tenant_id = p_tenant_id and a.brand_id = v_brand
              and a.active and a.network = 'tiktok'
          ) then array['tiktok'] else '{}'::text[] end,
     'draft', (select auth.uid()))
  returning id into v_id;
  return v_id;
end;
$$;
revoke all on function public.file_social_studio_draft(uuid, uuid, text, integer) from public, anon;
grant execute on function public.file_social_studio_draft(uuid, uuid, text, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- What a person keeps in the studio
-- ---------------------------------------------------------------------------

create table public.social_studio_kept (
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  list text not null check (list in ('scenes', 'films', 'visuals')),
  doc text not null check (doc ~ '^[A-Za-z0-9_-]{1,80}$'),
  -- A recipe: the studio reads it field by field and draws only what it knows.
  body jsonb not null check (jsonb_typeof(body) = 'object' and pg_column_size(body) <= 600000),
  updated_at timestamptz not null default now(),
  primary key (tenant_id, user_id, list, doc)
);
create index social_studio_kept_user_idx on public.social_studio_kept (user_id);
alter table public.social_studio_kept enable row level security;
create policy "each person reads their own" on public.social_studio_kept
  for select to authenticated
  using (user_id = (select auth.uid()) and tenant_id in (select private.user_tenant_ids()));
create policy "only people with the tool read it" on public.social_studio_kept as restrictive
  for select to authenticated
  using (tenant_id in (select private.tool_tenant_ids(array['social']::text[])));
create trigger tool_write_guard before insert or update or delete on public.social_studio_kept
  for each row execute function private.tool_write_guard('social');
revoke all on public.social_studio_kept from public, anon, authenticated, service_role;
grant select on public.social_studio_kept to authenticated, service_role;

-- Keeps one, or with no body takes it away. At most 200 a list each.
create function public.keep_social_studio_doc(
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
  insert into public.social_studio_kept (tenant_id, user_id, list, doc, body)
  values (p_tenant_id, v_me, p_list, p_doc, p_body)
  on conflict (tenant_id, user_id, list, doc)
    do update set body = excluded.body, updated_at = now();
  delete from public.social_studio_kept k
  where k.tenant_id = p_tenant_id and k.user_id = v_me and k.list = p_list and k.doc in (
    select k2.doc from public.social_studio_kept k2
    where k2.tenant_id = p_tenant_id and k2.user_id = v_me and k2.list = p_list
    order by k2.updated_at desc, k2.doc
    offset 200);
end;
$$;
revoke all on function public.keep_social_studio_doc(uuid, text, text, jsonb) from public, anon;
grant execute on function public.keep_social_studio_doc(uuid, text, text, jsonb) to authenticated;
