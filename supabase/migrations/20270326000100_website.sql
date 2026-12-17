-- Website: a maker edits the words and pictures of their own static website,
-- previews the real site, then publishes (docs/website-tool.md).
--
-- The draft is ordinary rows (`website_text`, `website_pieces`,
-- `website_class_extras`). A published version is one jsonb snapshot row
-- (`website_versions`) made in ONE transaction by `website_publish`, from the
-- same SQL that serves the draft (`private.website_snapshot`), so preview and
-- publish can never disagree. Photos are rows in `website_photos` pointing at
-- the PUBLIC `website` bucket; they are never overwritten or deleted, so every
-- photo any version names is still there.
--
-- Secrets: the two build hooks live in Vault (`website_hook:<kind>:<tenant>`)
-- and are read back only by the server (`website_hook_url`, service role).
-- The draft token is shown once; only its SHA-256 is kept
-- (`website_sites.draft_token_hash`, which no client can read).
--
-- Every table: tenant_id, RLS, the members' policy, the tool's RESTRICTIVE
-- policy and the tool's write guard; no client insert, update or delete.

-- ---------------------------------------------------------------------------
-- Website is a tool: it joins every list of known tools
-- ---------------------------------------------------------------------------

alter table public.member_tools drop constraint member_tools_known;
alter table public.member_tools add constraint member_tools_known check (
  tools <@ array['helpdesk', 'bookings', 'social', 'stock', 'shipping', 'website']::text[]
);

alter table public.invites drop constraint invites_tools_known;
alter table public.invites add constraint invites_tools_known check (
  tools is null
  or tools <@ array['helpdesk', 'bookings', 'social', 'stock', 'shipping', 'website']::text[]
);

-- Same as before, with Website.
create or replace function private.clean_member_tools(p_tools text[])
returns text[]
language plpgsql immutable set search_path = ''
as $$
declare
  v_known constant text[] := array['helpdesk', 'bookings', 'social', 'stock', 'shipping', 'website'];
begin
  if p_tools is null then
    return null;
  end if;
  if 'dashboard' = any (p_tools) then
    raise exception 'Money is for owners and admins only. Make this person an admin instead.'
      using errcode = '22023';
  end if;
  if exists (select 1 from unnest(p_tools) as t (tool) where not (t.tool = any (v_known))) then
    raise exception 'That isn''t a tool we know' using errcode = '22023';
  end if;
  return array(select k from unnest(v_known) with ordinality as k (k, n)
               where k = any (p_tools) order by n);
end;
$$;
revoke all on function private.clean_member_tools(text[]) from public;

create or replace function private.choosable_modules()
returns text[]
language sql immutable set search_path = ''
as $$
  select array['helpdesk', 'bookings', 'social', 'stock', 'shipping', 'website']::text[];
$$;
revoke all on function private.choosable_modules() from public;
grant execute on function private.choosable_modules() to authenticated;

alter table public.tool_grants drop constraint if exists tool_grants_tool_check;
alter table public.tool_grants add constraint tool_grants_tool_check check (tool in (
  'messages', 'dashboard', 'helpdesk', 'bookings', 'social', 'stock', 'shipping', 'website',
  'mcp', 'michaels', 'texts', 'eventbrite'));

-- Same as before, with Website.
create or replace function public.admin_set_tool_grant(
  p_tenant_id uuid,
  p_tool text,
  p_ends_at timestamptz,
  p_note text
)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_before jsonb;
begin
  perform private.require_platform_admin();
  if not exists (select 1 from public.tenants t where t.id = p_tenant_id) then
    raise exception 'No such workspace' using errcode = '22023';
  end if;
  if p_tool is null or p_tool not in (
    'messages', 'dashboard', 'helpdesk', 'bookings', 'social', 'stock', 'shipping', 'website',
    'mcp', 'michaels', 'texts', 'eventbrite') then
    raise exception 'Unknown tool' using errcode = '22023';
  end if;
  if coalesce(btrim(p_note), '') = '' then
    raise exception 'A note is needed' using errcode = '22023';
  end if;
  if char_length(btrim(p_note)) > 500 then
    raise exception 'The note is too long' using errcode = '22023';
  end if;
  if p_ends_at is not null and p_ends_at <= now() then
    raise exception 'The end date must be in the future' using errcode = '22023';
  end if;

  select jsonb_build_object('ends_at', x.ends_at) into v_before
  from public.tool_grants x where x.tenant_id = p_tenant_id and x.tool = p_tool;

  insert into public.tool_grants (tenant_id, tool, ends_at, note, granted_by)
  values (p_tenant_id, p_tool, p_ends_at, btrim(p_note), (select auth.uid()))
  on conflict (tenant_id, tool) do update
    set ends_at = excluded.ends_at, note = excluded.note, granted_by = excluded.granted_by;

  perform private.log_admin_action(
    p_tenant_id, 'tool_grant.set',
    jsonb_build_object('tool', p_tool, 'ends_at', p_ends_at, 'before', v_before),
    p_note);
end;
$$;
revoke all on function public.admin_set_tool_grant(uuid, text, timestamptz, text)
  from public, anon, authenticated, service_role;
grant execute on function public.admin_set_tool_grant(uuid, text, timestamptz, text) to authenticated;

-- Website's settings (module `website`) need the tool to change.
create or replace function private.config_tool(p_module text)
returns text
language sql immutable set search_path = ''
as $$
  select case p_module
    when 'dashboard' then 'dashboard'
    when 'helpdesk' then 'helpdesk'
    when 'bookings' then 'bookings'
    when 'social' then 'social'
    when 'stock' then 'stock'
    when 'michaels' then 'stock'
    when 'shipping' then 'shipping'
    when 'website' then 'website'
    else null
  end;
$$;
revoke all on function private.config_tool(text) from public;
grant execute on function private.config_tool(text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Photos' bucket: public (the site loads them by address), written only by
-- the server through signed uploads, so no client storage policies.
-- ---------------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('website', 'website', true, 5242880, array['image/jpeg', 'image/png'])
on conflict (id) do nothing;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

-- One row per workspace, made on first need (`private.website_site_row`).
create table public.website_sites (
  tenant_id uuid primary key references public.tenants (id) on delete cascade,
  live_url text check (live_url is null or (live_url ~ '^https://' and char_length(live_url) <= 300)),
  preview_url text
    check (preview_url is null or (preview_url ~ '^https://' and char_length(preview_url) <= 300)),
  -- Bumped by a trigger on every change to the draft.
  draft_revision int not null default 0,
  published_version int not null default 0,
  -- The draft revision the last publish was taken from.
  published_revision int not null default 0,
  -- The draft revision when Preview was last pressed.
  preview_revision int,
  preview_requested_at timestamptz,
  publish_requested_at timestamptz,
  publish_hook_set_at timestamptz,
  preview_hook_set_at timestamptz,
  last_hook_kind text check (last_hook_kind is null or last_hook_kind in ('publish', 'preview')),
  last_hook_ok boolean,
  last_hook_at timestamptz,
  last_hook_error text check (last_hook_error is null or char_length(last_hook_error) <= 500),
  -- SHA-256 of the draft token, lowercase hex. Never granted to clients.
  draft_token_hash text check (draft_token_hash is null or draft_token_hash ~ '^[0-9a-f]{64}$'),
  draft_token_made_at timestamptz,
  imported_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.website_photos (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  path text not null unique check (char_length(path) <= 200),
  content_type text not null check (content_type in ('image/jpeg', 'image/png')),
  width int not null check (width between 1 and 2400),
  height int not null check (height between 1 and 2400),
  bytes int not null check (bytes between 1 and 5242880),
  source text not null check (source in ('upload', 'import')),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  -- For the same-workspace foreign keys below.
  unique (tenant_id, id)
);

-- A photo is always the same workspace's: (tenant_id, photo_id) references
-- (tenant_id, id). Photos are never deleted while anything points at them.
create table public.website_text (
  tenant_id uuid primary key references public.tenants (id) on delete cascade,
  display_name text not null default '' check (char_length(display_name) <= 120),
  tagline text not null default '' check (char_length(tagline) <= 300),
  intro text not null default '' check (char_length(intro) <= 2000),
  bio text not null default '' check (char_length(bio) <= 20000),
  about_photo_id uuid,
  instagram_url text not null default ''
    check (instagram_url = '' or (instagram_url ~ '^https://' and char_length(instagram_url) <= 300)),
  contact_email text not null default '' check (char_length(contact_email) <= 254),
  cancellation_policy text not null default '' check (char_length(cancellation_policy) <= 5000),
  seo_title text not null default '' check (char_length(seo_title) <= 200),
  seo_description text not null default '' check (char_length(seo_description) <= 500),
  updated_at timestamptz not null default now(),
  foreign key (tenant_id, about_photo_id) references public.website_photos (tenant_id, id)
);

create table public.website_pieces (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  position int not null check (position >= 1),
  title text not null default '' check (char_length(title) <= 200),
  photo_id uuid,
  alt text not null default '' check (char_length(alt) <= 500),
  year int check (year between 1000 and 9999),
  size numeric check (size > 0 and size < 100000),
  size_label text not null default 'tall' check (size_label in ('tall', 'across', 'wide')),
  materials text not null default '' check (char_length(materials) <= 500),
  hero boolean not null default false,
  visible boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (tenant_id, photo_id) references public.website_photos (tenant_id, id)
);
create index website_pieces_order on public.website_pieces (tenant_id, position);
-- At most one piece at the top of the page.
create unique index website_pieces_one_hero on public.website_pieces (tenant_id) where hero;

create table public.website_class_extras (
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  service_id uuid not null references public.services (id) on delete cascade,
  photo_id uuid,
  summary text not null default '' check (char_length(summary) <= 5000),
  whats_included text not null default '' check (char_length(whats_included) <= 5000),
  what_to_bring text not null default '' check (char_length(what_to_bring) <= 5000),
  updated_at timestamptz not null default now(),
  primary key (tenant_id, service_id),
  foreign key (tenant_id, photo_id) references public.website_photos (tenant_id, id)
);

create table public.website_versions (
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  version int not null check (version >= 1),
  content jsonb not null,
  published_at timestamptz not null default now(),
  published_by uuid references auth.users (id) on delete set null,
  from_revision int not null,
  primary key (tenant_id, version)
);

-- A class extra's service is the same workspace's.
create function private.website_extra_service_check()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.services s where s.id = new.service_id and s.tenant_id = new.tenant_id
  ) then
    raise exception 'We couldn''t find that class' using errcode = 'P0002';
  end if;
  return new;
end;
$$;
revoke all on function private.website_extra_service_check() from public;
create trigger website_class_extras_same_tenant
  before insert or update of tenant_id, service_id on public.website_class_extras
  for each row execute function private.website_extra_service_check();

-- Policies, the tool's guard and grants, the same on every table.
do $$
declare
  t text;
begin
  foreach t in array array[
    'website_sites', 'website_photos', 'website_text', 'website_pieces',
    'website_class_extras', 'website_versions']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format(
      'create policy "members read their website" on public.%I
         for select to authenticated
         using (tenant_id in (select private.user_tenant_ids()))',
      t);
    execute format(
      'create policy "only people with the tool read it" on public.%I as restrictive
         for select to authenticated
         using (tenant_id in (select private.tool_tenant_ids(array[''website'']::text[])))',
      t);
    execute format(
      'create trigger tool_write_guard before insert or update or delete on public.%I
         for each row execute function private.tool_write_guard(''website'')',
      t);
    execute format('revoke all on public.%I from public, anon, authenticated, service_role', t);
    execute format('grant all on public.%I to service_role', t);
    if t <> 'website_sites' then
      execute format('grant select on public.%I to authenticated', t);
    end if;
  end loop;
end;
$$;

-- Everything on the site row but the draft token's hash.
grant select (
  tenant_id, live_url, preview_url, draft_revision, published_version, published_revision,
  preview_revision, preview_requested_at, publish_requested_at, publish_hook_set_at,
  preview_hook_set_at, last_hook_kind, last_hook_ok, last_hook_at, last_hook_error,
  draft_token_made_at, imported_at, created_at, updated_at
) on public.website_sites to authenticated;

do $$
declare
  t text;
begin
  foreach t in array array['website_sites', 'website_text', 'website_pieces', 'website_class_extras']
  loop
    execute format(
      'create trigger touch_updated_at before update on public.%I
         for each row execute function private.touch_updated_at()',
      t);
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- The site row and the draft revision
-- ---------------------------------------------------------------------------

-- The workspace's site row, made on first need.
create function private.website_site_row(p_tenant_id uuid)
returns public.website_sites
language plpgsql security definer set search_path = ''
as $$
declare
  v_row public.website_sites;
begin
  insert into public.website_sites (tenant_id) values (p_tenant_id)
  on conflict (tenant_id) do nothing;
  select * into v_row from public.website_sites s where s.tenant_id = p_tenant_id;
  return v_row;
end;
$$;
revoke all on function private.website_site_row(uuid) from public;

-- Every change to the draft moves its revision on. A deletion only moves an
-- existing row (so a workspace being deleted never makes one again).
create function private.website_bump_revision()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    update public.website_sites s set draft_revision = s.draft_revision + 1
    where s.tenant_id = old.tenant_id;
    return old;
  end if;
  perform private.website_site_row(new.tenant_id);
  update public.website_sites s set draft_revision = s.draft_revision + 1
  where s.tenant_id = new.tenant_id;
  return new;
end;
$$;
revoke all on function private.website_bump_revision() from public;

do $$
declare
  t text;
begin
  foreach t in array array['website_text', 'website_pieces', 'website_class_extras']
  loop
    execute format(
      'create trigger website_draft_revision after insert or update or delete on public.%I
         for each row execute function private.website_bump_revision()',
      t);
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- Checking what a person typed
-- ---------------------------------------------------------------------------

-- Words from a jsonb value: null is ''; anything but a string is refused.
-- Kept exactly as typed (saves run while someone is typing).
create function private.website_words(p_value jsonb, p_max int, p_what text)
returns text
language plpgsql immutable set search_path = ''
as $$
declare
  v_text text;
begin
  if p_value is null or jsonb_typeof(p_value) = 'null' then
    return '';
  end if;
  if jsonb_typeof(p_value) <> 'string' then
    raise exception '% should be words', p_what using errcode = '22023';
  end if;
  v_text := p_value #>> '{}';
  if char_length(v_text) > p_max then
    raise exception '% is too long: keep it under % characters', p_what, p_max
      using errcode = '22023';
  end if;
  return v_text;
end;
$$;
revoke all on function private.website_words(jsonb, int, text) from public;

-- A web address: https only, a host, no name or password in it, no spaces.
-- Null or blank is null.
create function private.website_url(p_url text, p_max int, p_what text)
returns text
language plpgsql immutable set search_path = ''
as $$
declare
  v_url text := btrim(coalesce(p_url, ''));
begin
  if v_url = '' then
    return null;
  end if;
  if char_length(v_url) > p_max then
    raise exception '% is too long: keep it under % characters', p_what, p_max
      using errcode = '22023';
  end if;
  if v_url !~* '^https://' then
    raise exception '% should start with https://', p_what using errcode = '22023';
  end if;
  if v_url !~* '^https://[a-z0-9.-]*[a-z0-9](:[0-9]{1,5})?([/?#][^[:space:]]*)?$' then
    raise exception '% doesn''t look like a web address', p_what using errcode = '22023';
  end if;
  return v_url;
end;
$$;
revoke all on function private.website_url(text, int, text) from public;

-- A photo of this workspace, from a jsonb value; null clears.
create function private.website_photo_id(p_tenant_id uuid, p_value jsonb)
returns uuid
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_id uuid;
begin
  if p_value is null or jsonb_typeof(p_value) = 'null' or p_value = '""'::jsonb then
    return null;
  end if;
  if jsonb_typeof(p_value) <> 'string'
     or (p_value #>> '{}') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    raise exception 'That photo isn''t one we know' using errcode = '22023';
  end if;
  v_id := (p_value #>> '{}')::uuid;
  if not exists (
    select 1 from public.website_photos p where p.id = v_id and p.tenant_id = p_tenant_id
  ) then
    raise exception 'We couldn''t find that photo' using errcode = 'P0002';
  end if;
  return v_id;
end;
$$;
revoke all on function private.website_photo_id(uuid, jsonb) from public;

-- A whole number from a jsonb value (a number, or digits as words); null or
-- blank is null.
create function private.website_int(p_value jsonb, p_what text)
returns int
language plpgsql immutable set search_path = ''
as $$
declare
  v_text text;
begin
  if p_value is null or jsonb_typeof(p_value) = 'null' then
    return null;
  end if;
  v_text := btrim(p_value #>> '{}');
  if v_text = '' and jsonb_typeof(p_value) = 'string' then
    return null;
  end if;
  if jsonb_typeof(p_value) not in ('number', 'string') or v_text !~ '^[0-9]{1,9}$' then
    raise exception '% should be a whole number', p_what using errcode = '22023';
  end if;
  return v_text::int;
end;
$$;
revoke all on function private.website_int(jsonb, text) from public;

create function private.website_bool(p_value jsonb, p_what text)
returns boolean
language plpgsql immutable set search_path = ''
as $$
begin
  if p_value is null or jsonb_typeof(p_value) <> 'boolean' then
    raise exception '% should be yes or no', p_what using errcode = '22023';
  end if;
  return (p_value #>> '{}')::boolean;
end;
$$;
revoke all on function private.website_bool(jsonb, text) from public;

-- Refuses keys that aren't fields of this kind.
create function private.website_known_keys(p_value jsonb, p_keys text[])
returns void
language plpgsql immutable set search_path = ''
as $$
declare
  v_key text;
begin
  if p_value is null or jsonb_typeof(p_value) <> 'object' then
    raise exception 'Nothing to save' using errcode = '22023';
  end if;
  for v_key in select jsonb_object_keys(p_value)
  loop
    if not (v_key = any (p_keys)) then
      raise exception 'We don''t keep "%" for your website', v_key using errcode = '22023';
    end if;
  end loop;
end;
$$;
revoke all on function private.website_known_keys(jsonb, text[]) from public;

-- ---------------------------------------------------------------------------
-- Writing the draft (no checks of the caller: the public functions do that)
-- ---------------------------------------------------------------------------

-- The site's text: only the keys given change.
create function private.website_put_text(p_tenant_id uuid, p_text jsonb)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  t jsonb := p_text;
  v_instagram text;
  v_email text;
begin
  perform private.website_known_keys(t, array[
    'display_name', 'tagline', 'intro', 'bio', 'about_photo_id', 'instagram_url',
    'contact_email', 'cancellation_policy', 'seo_title', 'seo_description']);
  if t ? 'instagram_url' then
    v_instagram := coalesce(private.website_url(
      private.website_words(t -> 'instagram_url', 300, 'The Instagram link'),
      300, 'The Instagram link'), '');
  end if;
  if t ? 'contact_email' then
    v_email := btrim(private.website_words(t -> 'contact_email', 254, 'The contact email'));
    if v_email <> '' and v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then
      raise exception 'The contact email doesn''t look like an email address' using errcode = '22023';
    end if;
  end if;

  insert into public.website_text (tenant_id) values (p_tenant_id)
  on conflict (tenant_id) do nothing;
  update public.website_text w set
    display_name = case when t ? 'display_name'
      then private.website_words(t -> 'display_name', 120, 'The name') else w.display_name end,
    tagline = case when t ? 'tagline'
      then private.website_words(t -> 'tagline', 300, 'The tagline') else w.tagline end,
    intro = case when t ? 'intro'
      then private.website_words(t -> 'intro', 2000, 'The introduction') else w.intro end,
    bio = case when t ? 'bio'
      then private.website_words(t -> 'bio', 20000, 'The bio') else w.bio end,
    about_photo_id = case when t ? 'about_photo_id'
      then private.website_photo_id(p_tenant_id, t -> 'about_photo_id') else w.about_photo_id end,
    instagram_url = case when t ? 'instagram_url' then v_instagram else w.instagram_url end,
    contact_email = case when t ? 'contact_email' then v_email else w.contact_email end,
    cancellation_policy = case when t ? 'cancellation_policy'
      then private.website_words(t -> 'cancellation_policy', 5000, 'The cancellation policy')
      else w.cancellation_policy end,
    seo_title = case when t ? 'seo_title'
      then private.website_words(t -> 'seo_title', 200, 'The search title') else w.seo_title end,
    seo_description = case when t ? 'seo_description'
      then private.website_words(t -> 'seo_description', 500, 'The search description')
      else w.seo_description end
  where w.tenant_id = p_tenant_id;
end;
$$;
revoke all on function private.website_put_text(uuid, jsonb) from public;

-- Adds a piece at the end (p_id null) or changes one: only the keys given
-- change. A piece put at the top of the page takes the place of any other.
create function private.website_put_piece(p_tenant_id uuid, p_id uuid, p_piece jsonb)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  p jsonb := p_piece;
  v_id uuid := p_id;
  v_size numeric;
  v_label text;
begin
  perform private.website_known_keys(p, array[
    'title', 'photo_id', 'alt', 'year', 'size', 'size_label', 'materials', 'hero', 'visible']);
  if p ? 'year' and private.website_int(p -> 'year', 'The year') not between 1000 and 9999 then
    raise exception 'The year should have four digits, like 2026' using errcode = '22023';
  end if;
  if p ? 'size' and jsonb_typeof(p -> 'size') <> 'null'
     and not (jsonb_typeof(p -> 'size') = 'string' and btrim(p ->> 'size') = '') then
    if jsonb_typeof(p -> 'size') not in ('number', 'string')
       or btrim(p ->> 'size') !~ '^[0-9]+(\.[0-9]+)?$' then
      raise exception 'The size should be a number' using errcode = '22023';
    end if;
    v_size := btrim(p ->> 'size')::numeric;
    if v_size <= 0 or v_size >= 100000 then
      raise exception 'The size should be more than 0 and under 100,000' using errcode = '22023';
    end if;
  end if;
  if p ? 'size_label' then
    v_label := p ->> 'size_label';
    if v_label is null or v_label not in ('tall', 'across', 'wide') then
      raise exception 'The size should say tall, across or wide' using errcode = '22023';
    end if;
  end if;

  if p ? 'hero' and private.website_bool(p -> 'hero', 'Show at the top') then
    update public.website_pieces w set hero = false
    where w.tenant_id = p_tenant_id and w.hero and w.id is distinct from v_id;
  end if;

  if v_id is null then
    insert into public.website_pieces (tenant_id, position)
    values (
      p_tenant_id,
      coalesce((select max(w.position) from public.website_pieces w
                where w.tenant_id = p_tenant_id), 0) + 1)
    returning id into v_id;
  elsif not exists (
    select 1 from public.website_pieces w where w.id = v_id and w.tenant_id = p_tenant_id
  ) then
    raise exception 'We couldn''t find that piece' using errcode = 'P0002';
  end if;

  update public.website_pieces w set
    title = case when p ? 'title'
      then private.website_words(p -> 'title', 200, 'The title') else w.title end,
    photo_id = case when p ? 'photo_id'
      then private.website_photo_id(p_tenant_id, p -> 'photo_id') else w.photo_id end,
    alt = case when p ? 'alt'
      then private.website_words(p -> 'alt', 500, 'The description of the photo') else w.alt end,
    year = case when p ? 'year' then private.website_int(p -> 'year', 'The year') else w.year end,
    size = case when p ? 'size' then v_size else w.size end,
    size_label = case when p ? 'size_label' then v_label else w.size_label end,
    materials = case when p ? 'materials'
      then private.website_words(p -> 'materials', 500, 'The materials') else w.materials end,
    hero = case when p ? 'hero'
      then private.website_bool(p -> 'hero', 'Show at the top') else w.hero end,
    visible = case when p ? 'visible'
      then private.website_bool(p -> 'visible', 'Show on the site') else w.visible end
  where w.id = v_id;
  return v_id;
end;
$$;
revoke all on function private.website_put_piece(uuid, uuid, jsonb) from public;

-- One class's extras: only the keys given change.
create function private.website_put_extra(p_tenant_id uuid, p_service_id uuid, p_extra jsonb)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  e jsonb := p_extra;
begin
  perform private.website_known_keys(e, array[
    'photo_id', 'summary', 'whats_included', 'what_to_bring']);
  if p_service_id is null or not exists (
    select 1 from public.services s where s.id = p_service_id and s.tenant_id = p_tenant_id
  ) then
    raise exception 'We couldn''t find that class' using errcode = 'P0002';
  end if;
  insert into public.website_class_extras (tenant_id, service_id) values (p_tenant_id, p_service_id)
  on conflict (tenant_id, service_id) do nothing;
  update public.website_class_extras x set
    photo_id = case when e ? 'photo_id'
      then private.website_photo_id(p_tenant_id, e -> 'photo_id') else x.photo_id end,
    summary = case when e ? 'summary'
      then private.website_words(e -> 'summary', 5000, 'The summary') else x.summary end,
    whats_included = case when e ? 'whats_included'
      then private.website_words(e -> 'whats_included', 5000, 'What''s included')
      else x.whats_included end,
    what_to_bring = case when e ? 'what_to_bring'
      then private.website_words(e -> 'what_to_bring', 5000, 'What to bring')
      else x.what_to_bring end
  where x.tenant_id = p_tenant_id and x.service_id = p_service_id;
end;
$$;
revoke all on function private.website_put_extra(uuid, uuid, jsonb) from public;

-- Positions 1..N in the order they stand.
create function private.website_renumber(p_tenant_id uuid)
returns void
language sql security definer set search_path = ''
as $$
  update public.website_pieces w set position = o.n
  from (
    select x.id, row_number() over (order by x.position, x.created_at, x.id)::int as n
    from public.website_pieces x where x.tenant_id = p_tenant_id
  ) o
  where w.id = o.id and w.position <> o.n;
$$;
revoke all on function private.website_renumber(uuid) from public;

-- ---------------------------------------------------------------------------
-- The content, in storage terms
-- ---------------------------------------------------------------------------

create function private.website_photo_json(p_photo_id uuid)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object('path', p.path, 'width', p.width, 'height', p.height)
  from public.website_photos p where p.id = p_photo_id;
$$;
revoke all on function private.website_photo_json(uuid) from public;

-- What the site shows: the text as stored, the visible pieces in order, and
-- the extras of active classes that have something filled in. Photos are
-- {path, width, height}; the app turns paths into addresses and '' into null
-- (lib/website/content.ts). The draft and every published version come from
-- here.
create function private.website_snapshot(p_tenant_id uuid)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'site', (
      select jsonb_build_object(
        'display_name', coalesce(w.display_name, ''),
        'tagline', coalesce(w.tagline, ''),
        'intro', coalesce(w.intro, ''),
        'bio', coalesce(w.bio, ''),
        'about_photo', private.website_photo_json(w.about_photo_id),
        'instagram_url', coalesce(w.instagram_url, ''),
        'contact_email', coalesce(w.contact_email, ''),
        'cancellation_policy', coalesce(w.cancellation_policy, ''),
        'seo_title', coalesce(w.seo_title, ''),
        'seo_description', coalesce(w.seo_description, ''))
      from (select 1) one
      left join public.website_text w on w.tenant_id = p_tenant_id
    ),
    'pieces', coalesce((
      select jsonb_agg(
               jsonb_build_object(
                 'id', x.id,
                 'title', x.title,
                 'photo', private.website_photo_json(x.photo_id),
                 'alt', x.alt,
                 'year', x.year,
                 'size', x.size,
                 'size_label', x.size_label,
                 'materials', x.materials,
                 'hero', x.hero)
               order by x.position, x.created_at, x.id)
      from public.website_pieces x
      where x.tenant_id = p_tenant_id and x.visible
    ), '[]'::jsonb),
    'class_extras', coalesce((
      select jsonb_agg(
               jsonb_build_object(
                 'service', s.slug,
                 'photo', private.website_photo_json(e.photo_id),
                 'summary', e.summary,
                 'whats_included', e.whats_included,
                 'what_to_bring', e.what_to_bring)
               order by s.slug)
      from public.website_class_extras e
      join public.services s on s.id = e.service_id and s.tenant_id = e.tenant_id
      where e.tenant_id = p_tenant_id
        and s.active
        and (e.photo_id is not null or btrim(e.summary) <> '' or btrim(e.whats_included) <> ''
             or btrim(e.what_to_bring) <> '')
    ), '[]'::jsonb)
  );
$$;
revoke all on function private.website_snapshot(uuid) from public;

-- ---------------------------------------------------------------------------
-- The team, with the tool
-- ---------------------------------------------------------------------------

create function public.website_save_text(p_tenant_id uuid, p_text jsonb)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.require_tool(p_tenant_id, 'website');
  perform private.website_put_text(p_tenant_id, p_text);
end;
$$;

create function public.website_save_piece(p_tenant_id uuid, p_id uuid, p_piece jsonb)
returns uuid
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.require_tool(p_tenant_id, 'website');
  return private.website_put_piece(p_tenant_id, p_id, p_piece);
end;
$$;

-- A copy just after it, never at the top of the page.
create function public.website_duplicate_piece(p_tenant_id uuid, p_id uuid)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_piece public.website_pieces;
  v_id uuid;
begin
  perform private.require_tool(p_tenant_id, 'website');
  select * into v_piece from public.website_pieces w
  where w.id = p_id and w.tenant_id = p_tenant_id;
  if not found then
    raise exception 'We couldn''t find that piece' using errcode = 'P0002';
  end if;
  update public.website_pieces w set position = w.position + 1
  where w.tenant_id = p_tenant_id and w.position > v_piece.position;
  insert into public.website_pieces (
    tenant_id, position, title, photo_id, alt, year, size, size_label, materials, hero, visible)
  values (
    p_tenant_id, v_piece.position + 1, v_piece.title, v_piece.photo_id, v_piece.alt, v_piece.year,
    v_piece.size, v_piece.size_label, v_piece.materials, false, v_piece.visible)
  returning id into v_id;
  return v_id;
end;
$$;

create function public.website_delete_piece(p_tenant_id uuid, p_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.require_tool(p_tenant_id, 'website');
  delete from public.website_pieces w where w.id = p_id and w.tenant_id = p_tenant_id;
  if not found then
    raise exception 'We couldn''t find that piece' using errcode = 'P0002';
  end if;
  perform private.website_renumber(p_tenant_id);
end;
$$;

-- The pieces in a new order: exactly the workspace's pieces, each once.
create function public.website_order_pieces(p_tenant_id uuid, p_ids uuid[])
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.require_tool(p_tenant_id, 'website');
  perform 1 from public.website_pieces w where w.tenant_id = p_tenant_id for update;
  if p_ids is null
     or cardinality(p_ids) <> (select count(distinct i) from unnest(p_ids) i)
     or exists (select 1 from unnest(p_ids) i where i is null)
     or (select count(*) from public.website_pieces w where w.tenant_id = p_tenant_id)
        <> cardinality(p_ids)
     or exists (
       select 1 from unnest(p_ids) i
       where not exists (
         select 1 from public.website_pieces w where w.id = i and w.tenant_id = p_tenant_id))
  then
    raise exception 'The list of pieces has changed: reload the page and try again'
      using errcode = '22023';
  end if;
  update public.website_pieces w set position = o.n::int
  from unnest(p_ids) with ordinality as o (id, n)
  where w.id = o.id and w.tenant_id = p_tenant_id and w.position <> o.n;
end;
$$;

create function public.website_save_class_extra(p_tenant_id uuid, p_service_id uuid, p_extra jsonb)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.require_tool(p_tenant_id, 'website');
  perform private.website_put_extra(p_tenant_id, p_service_id, p_extra);
end;
$$;

-- Publishes the draft as the next version, all at once, under the site
-- row's lock.
create function public.website_publish(p_tenant_id uuid)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_site public.website_sites;
  v_missing record;
  v_version int;
  v_at timestamptz := now();
begin
  perform private.require_tool(p_tenant_id, 'website');
  perform private.website_site_row(p_tenant_id);
  select * into v_site from public.website_sites s where s.tenant_id = p_tenant_id for update;

  if coalesce((select btrim(w.display_name) from public.website_text w
               where w.tenant_id = p_tenant_id), '') = '' then
    raise exception 'Give your site a name (About and site text) before you publish'
      using errcode = '22023';
  end if;
  select row_number() over (order by x.position, x.created_at, x.id) as n, x.title, x.photo_id
  into v_missing
  from public.website_pieces x
  where x.tenant_id = p_tenant_id and x.visible
  order by (btrim(x.title) = '' or x.photo_id is null) desc, x.position, x.created_at, x.id
  limit 1;
  if found and btrim(v_missing.title) = '' then
    raise exception 'Piece % on the site needs a title before you publish', v_missing.n
      using errcode = '22023';
  end if;
  if found and v_missing.photo_id is null then
    raise exception 'Piece % on the site (%) needs a photo before you publish',
      v_missing.n, v_missing.title using errcode = '22023';
  end if;

  v_version := coalesce((select max(v.version) from public.website_versions v
                         where v.tenant_id = p_tenant_id), 0) + 1;
  insert into public.website_versions (tenant_id, version, content, published_at, published_by,
                                       from_revision)
  values (p_tenant_id, v_version, private.website_snapshot(p_tenant_id), v_at,
          (select auth.uid()), v_site.draft_revision);
  update public.website_sites s set
    published_version = v_version,
    published_revision = v_site.draft_revision,
    publish_requested_at = v_at
  where s.tenant_id = p_tenant_id;
  return jsonb_build_object('version', v_version, 'published_at', v_at);
end;
$$;

-- Notes that Preview was pressed for the draft as it stands.
create function public.website_request_preview(p_tenant_id uuid)
returns int
language plpgsql security definer set search_path = ''
as $$
declare
  v_revision int;
begin
  perform private.require_tool(p_tenant_id, 'website');
  perform private.website_site_row(p_tenant_id);
  update public.website_sites s set
    preview_revision = s.draft_revision,
    preview_requested_at = now()
  where s.tenant_id = p_tenant_id
  returning s.preview_revision into v_revision;
  return v_revision;
end;
$$;

-- How the last call to a build hook went (never the hook's address).
create function public.website_note_hook(
  p_tenant_id uuid, p_kind text, p_ok boolean, p_error text)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.require_tool(p_tenant_id, 'website');
  if p_kind is null or p_kind not in ('publish', 'preview') then
    raise exception 'That isn''t a kind of build we know' using errcode = '22023';
  end if;
  if p_ok is null then
    raise exception 'Say whether it worked' using errcode = '22023';
  end if;
  perform private.website_site_row(p_tenant_id);
  update public.website_sites s set
    last_hook_kind = p_kind,
    last_hook_ok = p_ok,
    last_hook_at = now(),
    last_hook_error = case when p_ok then null else left(nullif(btrim(p_error), ''), 500) end
  where s.tenant_id = p_tenant_id;
end;
$$;

-- Copies a published version into the draft: the text, the pieces it shows
-- (by id where they are still here, else new ones) in its order, and the
-- extras of its classes. The draft's pieces it doesn't show are kept, hidden,
-- at the end (nothing a person made is lost by a restore). Every photo a
-- version names is still here (photos are never deleted).
create function public.website_restore(p_tenant_id uuid, p_version int)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_content jsonb;
  v_site jsonb;
  v_piece jsonb;
  v_extra jsonb;
  v_n int;
  v_id uuid;
  v_kept uuid[] := '{}';
  v_service uuid;
  v_services uuid[] := '{}';
  v_hero_seen boolean := false;
  v_hero boolean;
begin
  perform private.require_tool(p_tenant_id, 'website');
  perform private.website_site_row(p_tenant_id);
  perform 1 from public.website_sites s where s.tenant_id = p_tenant_id for update;
  select v.content into v_content from public.website_versions v
  where v.tenant_id = p_tenant_id and v.version = p_version;
  if v_content is null then
    raise exception 'We couldn''t find that version' using errcode = 'P0002';
  end if;

  -- The text.
  v_site := coalesce(v_content -> 'site', '{}'::jsonb);
  insert into public.website_text (tenant_id) values (p_tenant_id)
  on conflict (tenant_id) do nothing;
  update public.website_text w set
    display_name = coalesce(v_site ->> 'display_name', ''),
    tagline = coalesce(v_site ->> 'tagline', ''),
    intro = coalesce(v_site ->> 'intro', ''),
    bio = coalesce(v_site ->> 'bio', ''),
    about_photo_id = (select p.id from public.website_photos p
                      where p.tenant_id = p_tenant_id and p.path = v_site #>> '{about_photo,path}'),
    instagram_url = coalesce(v_site ->> 'instagram_url', ''),
    contact_email = coalesce(v_site ->> 'contact_email', ''),
    cancellation_policy = coalesce(v_site ->> 'cancellation_policy', ''),
    seo_title = coalesce(v_site ->> 'seo_title', ''),
    seo_description = coalesce(v_site ->> 'seo_description', '')
  where w.tenant_id = p_tenant_id;

  -- The pieces: nobody at the top until the version's one is back.
  update public.website_pieces w set hero = false where w.tenant_id = p_tenant_id and w.hero;
  v_n := 0;
  for v_piece in select x from jsonb_array_elements(coalesce(v_content -> 'pieces', '[]')) x
  loop
    v_n := v_n + 1;
    v_hero := coalesce((v_piece ->> 'hero')::boolean, false) and not v_hero_seen;
    v_hero_seen := v_hero_seen or v_hero;
    v_id := null;
    if (v_piece ->> 'id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      select w.id into v_id from public.website_pieces w
      where w.id = (v_piece ->> 'id')::uuid and w.tenant_id = p_tenant_id;
    end if;
    if v_id is null then
      insert into public.website_pieces (tenant_id, position) values (p_tenant_id, v_n)
      returning id into v_id;
    end if;
    update public.website_pieces w set
      position = v_n,
      title = coalesce(v_piece ->> 'title', ''),
      photo_id = (select p.id from public.website_photos p
                  where p.tenant_id = p_tenant_id and p.path = v_piece #>> '{photo,path}'),
      alt = coalesce(v_piece ->> 'alt', ''),
      year = (v_piece ->> 'year')::int,
      size = (v_piece ->> 'size')::numeric,
      size_label = coalesce(v_piece ->> 'size_label', 'tall'),
      materials = coalesce(v_piece ->> 'materials', ''),
      hero = v_hero,
      visible = true
    where w.id = v_id;
    v_kept := v_kept || v_id;
  end loop;
  update public.website_pieces w set visible = false, position = w.position + 100000
  where w.tenant_id = p_tenant_id and not (w.id = any (v_kept));
  perform private.website_renumber(p_tenant_id);

  -- The class extras, by the class's slug.
  for v_extra in select x from jsonb_array_elements(coalesce(v_content -> 'class_extras', '[]')) x
  loop
    select s.id into v_service from public.services s
    where s.tenant_id = p_tenant_id and s.slug = v_extra ->> 'service';
    if v_service is null then
      continue;
    end if;
    insert into public.website_class_extras (tenant_id, service_id, photo_id, summary,
                                             whats_included, what_to_bring)
    values (
      p_tenant_id, v_service,
      (select p.id from public.website_photos p
       where p.tenant_id = p_tenant_id and p.path = v_extra #>> '{photo,path}'),
      coalesce(v_extra ->> 'summary', ''),
      coalesce(v_extra ->> 'whats_included', ''),
      coalesce(v_extra ->> 'what_to_bring', ''))
    on conflict (tenant_id, service_id) do update set
      photo_id = excluded.photo_id,
      summary = excluded.summary,
      whats_included = excluded.whats_included,
      what_to_bring = excluded.what_to_bring;
    v_services := v_services || v_service;
  end loop;
  -- An active class the version had nothing for has nothing now.
  delete from public.website_class_extras e
  using public.services s
  where e.tenant_id = p_tenant_id and s.id = e.service_id and s.active
    and not (e.service_id = any (v_services));
end;
$$;

-- Brings the site's content across once, into an empty draft. Photos are
-- already registered (website_photos of this workspace). Pieces go in the
-- order given, the first one at the top of the page wins; extras for a class
-- we don't have are skipped.
create function public.website_import(p_tenant_id uuid, p_content jsonb)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_site public.website_sites;
  v_piece jsonb;
  v_extra jsonb;
  v_hero_seen boolean := false;
  v_pieces int := 0;
  v_extras int := 0;
  v_service uuid;
begin
  perform private.require_tool(p_tenant_id, 'website');
  perform private.website_site_row(p_tenant_id);
  select * into v_site from public.website_sites s where s.tenant_id = p_tenant_id for update;
  if v_site.imported_at is not null then
    raise exception 'Your site was already brought across' using errcode = '22023';
  end if;
  if exists (select 1 from public.website_pieces w where w.tenant_id = p_tenant_id) then
    raise exception 'Your draft already has pieces, so nothing was brought across'
      using errcode = '22023';
  end if;
  if p_content is null or jsonb_typeof(p_content) <> 'object' then
    raise exception 'There was nothing to bring across' using errcode = '22023';
  end if;
  if p_content ? 'pieces' and jsonb_typeof(p_content -> 'pieces') <> 'array'
     or p_content ? 'class_extras' and jsonb_typeof(p_content -> 'class_extras') <> 'array' then
    raise exception 'The site''s content wasn''t in the shape we expected' using errcode = '22023';
  end if;

  if jsonb_typeof(p_content -> 'site') = 'object' then
    perform private.website_put_text(p_tenant_id, p_content -> 'site');
  end if;

  for v_piece in select x from jsonb_array_elements(coalesce(p_content -> 'pieces', '[]')) x
  loop
    if jsonb_typeof(v_piece) <> 'object' then
      raise exception 'The site''s content wasn''t in the shape we expected' using errcode = '22023';
    end if;
    if v_piece ? 'hero' and jsonb_typeof(v_piece -> 'hero') = 'boolean' then
      if v_hero_seen then
        v_piece := jsonb_set(v_piece, '{hero}', 'false');
      elsif (v_piece ->> 'hero')::boolean then
        v_hero_seen := true;
      end if;
    end if;
    perform private.website_put_piece(p_tenant_id, null, v_piece);
    v_pieces := v_pieces + 1;
  end loop;

  for v_extra in select x from jsonb_array_elements(coalesce(p_content -> 'class_extras', '[]')) x
  loop
    if jsonb_typeof(v_extra) <> 'object' then
      raise exception 'The site''s content wasn''t in the shape we expected' using errcode = '22023';
    end if;
    select s.id into v_service from public.services s
    where s.tenant_id = p_tenant_id and s.slug = v_extra ->> 'service';
    if v_service is null then
      continue;
    end if;
    perform private.website_put_extra(p_tenant_id, v_service, v_extra - 'service');
    v_extras := v_extras + 1;
  end loop;

  update public.website_sites s set imported_at = now() where s.tenant_id = p_tenant_id;
  return jsonb_build_object('pieces', v_pieces, 'class_extras', v_extras);
end;
$$;

-- The site row's facts, nothing secret: whether the hooks and the draft token
-- are set, never what they are.
create function public.website_status(p_tenant_id uuid)
returns table (
  live_url text,
  preview_url text,
  draft_revision int,
  published_version int,
  published_revision int,
  preview_revision int,
  preview_requested_at timestamptz,
  publish_requested_at timestamptz,
  publish_hook_set boolean,
  preview_hook_set boolean,
  has_draft_token boolean,
  draft_token_made_at timestamptz,
  last_hook_kind text,
  last_hook_ok boolean,
  last_hook_at timestamptz,
  last_hook_error text,
  imported_at timestamptz,
  has_unpublished boolean,
  piece_count int,
  publish_hook_set_at timestamptz,
  preview_hook_set_at timestamptz
)
language plpgsql security definer set search_path = ''
as $$
#variable_conflict use_column
begin
  perform private.require_tool(p_tenant_id, 'website');
  perform private.website_site_row(p_tenant_id);
  return query
  select
    s.live_url,
    s.preview_url,
    s.draft_revision,
    s.published_version,
    s.published_revision,
    s.preview_revision,
    s.preview_requested_at,
    s.publish_requested_at,
    s.publish_hook_set_at is not null,
    s.preview_hook_set_at is not null,
    s.draft_token_hash is not null,
    s.draft_token_made_at,
    s.last_hook_kind,
    s.last_hook_ok,
    s.last_hook_at,
    s.last_hook_error,
    s.imported_at,
    s.draft_revision > s.published_revision,
    (select count(*)::int from public.website_pieces w where w.tenant_id = p_tenant_id),
    s.publish_hook_set_at,
    s.preview_hook_set_at
  from public.website_sites s
  where s.tenant_id = p_tenant_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Owners and admins
-- ---------------------------------------------------------------------------

-- The live and preview addresses; null or blank clears.
create function public.website_save_addresses(
  p_tenant_id uuid, p_live_url text, p_preview_url text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_live text;
  v_preview text;
begin
  perform private.require_manager(p_tenant_id);
  perform private.require_tool(p_tenant_id, 'website');
  v_live := private.website_url(p_live_url, 300, 'The live address');
  v_preview := private.website_url(p_preview_url, 300, 'The preview address');
  perform private.website_site_row(p_tenant_id);
  update public.website_sites s set live_url = v_live, preview_url = v_preview
  where s.tenant_id = p_tenant_id;
end;
$$;

create function private.website_hook_name(p_tenant_id uuid, p_kind text)
returns text
language sql immutable set search_path = ''
as $$
  select 'website_hook:' || p_kind || ':' || p_tenant_id::text;
$$;
revoke all on function private.website_hook_name(uuid, text) from public;

-- Saves a build hook in Vault; null or blank clears it. Nobody reads it back
-- but the server.
create function public.website_set_hook(p_tenant_id uuid, p_kind text, p_url text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_url text;
  v_name text;
  v_id uuid;
begin
  perform private.require_manager(p_tenant_id);
  perform private.require_tool(p_tenant_id, 'website');
  if p_kind is null or p_kind not in ('publish', 'preview') then
    raise exception 'That isn''t a kind of build hook we know' using errcode = '22023';
  end if;
  v_url := private.website_url(p_url, 2000, 'The build hook');
  v_name := private.website_hook_name(p_tenant_id, p_kind);
  perform private.website_site_row(p_tenant_id);
  select s.id into v_id from vault.secrets s where s.name = v_name;
  if v_url is null then
    -- Cleared: the secret is emptied (website_hook_url answers null).
    if v_id is not null then
      perform vault.update_secret(v_id, '');
    end if;
  elsif v_id is null then
    perform vault.create_secret(v_url, v_name, 'Website: the ' || p_kind || ' build hook');
  else
    perform vault.update_secret(v_id, v_url);
  end if;
  if p_kind = 'publish' then
    update public.website_sites s set publish_hook_set_at = case when v_url is null then null else now() end
    where s.tenant_id = p_tenant_id;
  else
    update public.website_sites s set preview_hook_set_at = case when v_url is null then null else now() end
    where s.tenant_id = p_tenant_id;
  end if;
end;
$$;

-- Keeps the SHA-256 of a new draft token (the token itself is shown once and
-- never stored). The earlier token stops working at once.
create function public.website_set_draft_token_hash(p_tenant_id uuid, p_hash text)
returns timestamptz
language plpgsql security definer set search_path = ''
as $$
declare
  v_at timestamptz := now();
begin
  perform private.require_manager(p_tenant_id);
  perform private.require_tool(p_tenant_id, 'website');
  if p_hash is null or p_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'That isn''t a draft token we can keep' using errcode = '22023';
  end if;
  perform private.website_site_row(p_tenant_id);
  update public.website_sites s set draft_token_hash = p_hash, draft_token_made_at = v_at
  where s.tenant_id = p_tenant_id;
  return v_at;
end;
$$;

-- ---------------------------------------------------------------------------
-- The server (service role only)
-- ---------------------------------------------------------------------------

create function public.website_hook_url(p_tenant_id uuid, p_kind text)
returns text
language sql stable security definer set search_path = ''
as $$
  select nullif(s.decrypted_secret::text, '')
  from vault.decrypted_secrets s
  where p_kind in ('publish', 'preview')
    and s.name = private.website_hook_name(p_tenant_id, p_kind);
$$;

-- A photo the server checked (type and size read from its stored bytes).
-- The same path again answers the same photo.
create function public.website_register_photo(
  p_tenant_id uuid, p_path text, p_content_type text, p_width int, p_height int, p_bytes int,
  p_source text, p_created_by uuid)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_id uuid;
  v_tenant uuid;
begin
  if p_tenant_id is null or p_path is null
     or p_path !~ ('^' || p_tenant_id::text
                   || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png)$') then
    raise exception 'That photo''s place in storage isn''t one of ours' using errcode = '22023';
  end if;
  if p_content_type is distinct from
     (case when p_path like '%.jpg' then 'image/jpeg' else 'image/png' end) then
    raise exception 'That photo''s kind doesn''t match its name' using errcode = '22023';
  end if;
  if p_width is null or p_height is null or p_width not between 1 and 2400
     or p_height not between 1 and 2400 then
    raise exception 'Photos can be at most 2400 pixels on each side' using errcode = '22023';
  end if;
  if p_bytes is null or p_bytes not between 1 and 5242880 then
    raise exception 'Photos can be at most 5 MB' using errcode = '22023';
  end if;
  if p_source is null or p_source not in ('upload', 'import') then
    raise exception 'That isn''t a way in we know' using errcode = '22023';
  end if;

  select p.id, p.tenant_id into v_id, v_tenant from public.website_photos p where p.path = p_path;
  if v_id is not null then
    if v_tenant <> p_tenant_id then
      raise exception 'That photo isn''t this workspace''s' using errcode = '42501';
    end if;
    return v_id;
  end if;
  insert into public.website_photos (tenant_id, path, content_type, width, height, bytes, source,
                                     created_by)
  values (p_tenant_id, p_path, p_content_type, p_width, p_height, p_bytes, p_source, p_created_by)
  on conflict (path) do nothing
  returning id into v_id;
  if v_id is null then
    select p.id into v_id from public.website_photos p
    where p.path = p_path and p.tenant_id = p_tenant_id;
  end if;
  return v_id;
end;
$$;

-- The latest published version, or null.
create function public.website_published_content(p_tenant_id uuid)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object('version', v.version, 'published_at', v.published_at,
                            'content', v.content)
  from public.website_versions v
  where v.tenant_id = p_tenant_id
  order by v.version desc
  limit 1;
$$;

-- The draft, for a build that carries the right token's hash; else null.
-- `published_at` is the latest version's, null when nothing is published yet.
create function public.website_draft_content(p_tenant_id uuid, p_token_hash text)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object('version', s.published_version, 'draft_revision', s.draft_revision,
                            'published_at', (select v.published_at from public.website_versions v
                                             where v.tenant_id = s.tenant_id
                                             order by v.version desc limit 1),
                            'content', private.website_snapshot(s.tenant_id))
  from public.website_sites s
  where s.tenant_id = p_tenant_id
    and s.draft_token_hash is not null
    and p_token_hash is not null
    and s.draft_token_hash = p_token_hash;
$$;

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------

do $$
declare
  fn text;
begin
  foreach fn in array array[
    'private.website_extra_service_check()',
    'private.website_site_row(uuid)',
    'private.website_bump_revision()',
    'private.website_photo_id(uuid, jsonb)',
    'private.website_put_text(uuid, jsonb)',
    'private.website_put_piece(uuid, uuid, jsonb)',
    'private.website_put_extra(uuid, uuid, jsonb)',
    'private.website_renumber(uuid)',
    'private.website_photo_json(uuid)',
    'private.website_snapshot(uuid)'
  ]
  loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', fn);
  end loop;
  -- Signed-in people; each checks the caller itself.
  foreach fn in array array[
    'public.website_save_text(uuid, jsonb)',
    'public.website_save_piece(uuid, uuid, jsonb)',
    'public.website_duplicate_piece(uuid, uuid)',
    'public.website_delete_piece(uuid, uuid)',
    'public.website_order_pieces(uuid, uuid[])',
    'public.website_save_class_extra(uuid, uuid, jsonb)',
    'public.website_publish(uuid)',
    'public.website_request_preview(uuid)',
    'public.website_note_hook(uuid, text, boolean, text)',
    'public.website_restore(uuid, int)',
    'public.website_import(uuid, jsonb)',
    'public.website_status(uuid)',
    'public.website_save_addresses(uuid, text, text)',
    'public.website_set_hook(uuid, text, text)',
    'public.website_set_draft_token_hash(uuid, text)'
  ]
  loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', fn);
    execute format('grant execute on function %s to authenticated', fn);
  end loop;
  -- The server only.
  foreach fn in array array[
    'public.website_hook_url(uuid, text)',
    'public.website_register_photo(uuid, text, text, int, int, int, text, uuid)',
    'public.website_published_content(uuid)',
    'public.website_draft_content(uuid, text)'
  ]
  loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', fn);
    execute format('grant execute on function %s to service_role', fn);
  end loop;
end;
$$;
