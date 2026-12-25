-- Website v2: pages and sections (docs/website-v2.md, the site's DATA_CONTRACT
-- §4). A workspace's site becomes pages (`website_pages`, home is slug '')
-- made of sections (`website_sections`, one of eleven kinds). A section's
-- kind-specific words live in one jsonb column (`fields`) checked by ONE rule
-- per kind (`private.website_section_fields`), whose TypeScript twin is
-- `src/lib/website/sections.ts` (held equal by
-- tests/db/website-sections-twin.test.ts over tests/fixtures/website-section-cases.json).
--
-- A section's required words may be empty in the draft (so it can be added,
-- then filled in); such a section is left out of every answer and publishing
-- refuses while one is visible. A workspace with no pages answers exactly as
-- v1 did (schema 1); `website_ensure_pages` makes the home page from v1's
-- words the first time the editor opens v2.
--
-- Same rules as v1: tenant_id, RLS, the members' policy, the tool's
-- RESTRICTIVE policy and write guard, no client insert, update or delete,
-- every change bumping the draft revision.

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

alter table public.website_text
  add column footer_note text not null default '' check (char_length(footer_note) <= 200),
  add column labels jsonb not null default '{}'::jsonb check (jsonb_typeof(labels) = 'object');

create table public.website_pages (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  position int not null check (position >= 1),
  -- '' is home. Checked by `private.website_slug_ok` on save; the shape here
  -- also lets a restore park a page on a temporary address.
  slug text not null check (slug = '' or slug ~ '^[a-z0-9_-]{1,60}$'),
  title text not null default '' check (char_length(title) <= 120),
  -- Home ignores it (the header always starts with home's sections).
  in_nav boolean not null default true,
  nav_label text check (nav_label is null or char_length(nav_label) <= 120),
  seo_title text check (seo_title is null or char_length(seo_title) <= 200),
  seo_description text check (seo_description is null or char_length(seo_description) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, slug),
  -- For the same-workspace foreign key below.
  unique (tenant_id, id)
);
-- One home a workspace.
create unique index website_pages_one_home on public.website_pages (tenant_id) where slug = '';
create index website_pages_order on public.website_pages (tenant_id, position);

create table public.website_sections (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  page_id uuid not null,
  position int not null check (position >= 1),
  type text not null check (type in (
    'hero', 'classes', 'work', 'about', 'newsletter', 'text', 'text_photo', 'gallery', 'quote',
    'faq', 'button')),
  theme text check (theme is null or theme in ('indigo', 'marigold', 'bone')),
  anchor text check (anchor is null or anchor ~ '^[a-z][a-z0-9-]{0,39}$'),
  nav_label text check (nav_label is null or char_length(nav_label) <= 120),
  hidden boolean not null default false,
  fields jsonb not null default '{}'::jsonb check (jsonb_typeof(fields) = 'object'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (tenant_id, page_id) references public.website_pages (tenant_id, id) on delete cascade
);
create index website_sections_order on public.website_sections (tenant_id, page_id, position);

do $$
declare
  t text;
begin
  foreach t in array array['website_pages', 'website_sections']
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
    execute format('grant select on public.%I to authenticated', t);
    execute format(
      'create trigger touch_updated_at before update on public.%I
         for each row execute function private.touch_updated_at()',
      t);
    execute format(
      'create trigger website_draft_revision after insert or update or delete on public.%I
         for each row execute function private.website_bump_revision()',
      t);
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- The rules (pure, no caller checks)
-- ---------------------------------------------------------------------------

-- A page's address: the contract's pattern and not one the site keeps.
create function private.website_slug_ok(p_slug text)
returns boolean
language sql immutable set search_path = ''
as $$
  select p_slug is not null
    and p_slug ~ '^[a-z0-9](?:[a-z0-9-]{0,58}[a-z0-9])?$'
    and p_slug not in ('classes', 'api', 'assets', '_astro', 'admin', '404', 'robots', 'sitemap',
                       'site-version', 'content-export', 'preview');
$$;

-- A web address the site's own check (`isValidLink`: WHATWG `new URL()`,
-- protocol https:, a host) takes, written so that nothing it refuses gets
-- through; its TypeScript twin is `SITE_LINK` in src/lib/website/limits.ts
-- (with `httpsLinkOk`, which also asks `new URL()`), held equal by the shared
-- link cases in tests/fixtures/website-section-cases.json.
--  - `https://` in small letters (not HTTPS:// or Https://);
--  - a host of labels of letters, digits and dashes split by dots, none empty
--    and none starting xn-- (we can't check punycode here, and the site's
--    parser refuses bad punycode). When the last label is all digits (or
--    0x and hex, which the parser also reads as a number) the host must be
--    a dotted IPv4 address: four parts, each 0–255, no leading zeros. No
--    IPv6 ([…]) and no name or password;
--  - a port, if any, 1–65535 (no leading zero);
--  - then /, ? or # and anything but blank characters: no whitespace of any
--    kind anywhere, the Unicode spaces JavaScript's \s knows included (the
--    same list as website_trim, spelled out since the database's own
--    [[:space:]] only knows the ASCII ones).
create function private.website_https_ok(p_link text)
returns boolean
language sql immutable set search_path = ''
as $$
  select coalesce(p_link ~ (
    '^https://(?:'
      -- IPv4
      || '(?:25[0-5]|2[0-4][0-9]|1[0-9]{2}|[1-9]?[0-9])(?:\.(?:25[0-5]|2[0-4][0-9]|1[0-9]{2}|[1-9]?[0-9])){3}'
      -- or names: the last one not a number
      || '|(?:(?![xX][nN]--)[a-zA-Z0-9-]+\.)*'
      || '(?![0-9]+(?:[:/?#]|$))(?!0[xX][0-9a-fA-F]*(?:[:/?#]|$))(?![xX][nN]--)[a-zA-Z0-9-]+'
    || ')'
    || '(?::(?:6553[0-5]|655[0-2][0-9]|65[0-4][0-9]{2}|6[0-4][0-9]{3}|[1-5][0-9]{4}|[1-9][0-9]{0,3}))?'
    || '(?:[/?#][^ \t\n\v\f\r\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]*)?$'),
    false);
$$;

-- A web address the site keeps (the Instagram link, v1's rule) now follows
-- the same https rule as a Button's link. Null or blank is null.
create or replace function private.website_url(p_url text, p_max int, p_what text)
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
  if v_url !~ '^https://' then
    raise exception '% should start with https://', p_what using errcode = '22023';
  end if;
  if not private.website_https_ok(v_url) then
    raise exception '% doesn''t look like a web address', p_what using errcode = '22023';
  end if;
  return v_url;
end;
$$;

-- A Button's link: https://… (website_https_ok), mailto:…, /, /<page>,
-- #<anchor>, /#<anchor>, /<page>#<anchor> or /classes. At most 500
-- characters. Schemes in small letters only. A mailto: is an address
-- (name@host.tld, no ? or blank inside it), then optionally ?… with no blank.
create function private.website_link_ok(p_link text)
returns boolean
language sql immutable set search_path = ''
as $$
  select coalesce(
    p_link is not null and char_length(p_link) <= 500 and (
      private.website_https_ok(p_link)
      or p_link ~ (
        '^mailto:'
        || '[^@? \t\n\v\f\r\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+'
        || '@[^@? \t\n\v\f\r\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+'
        || '\.[^@? \t\n\v\f\r\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+'
        || '(?:\?[^ \t\n\v\f\r\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]*)?$')
      or p_link = '/'
      or p_link = '/classes'
      or p_link ~ '^/?#[a-z][a-z0-9-]{0,39}$'
      or (p_link ~ '^/[^#]+(#[a-z][a-z0-9-]{0,39})?$'
          and private.website_slug_ok(substring(p_link from '^/([^#]+)')))
    ), false);
$$;

-- Words with the blank characters JavaScript's String.prototype.trim()
-- takes off (spaces, tabs, line breaks, no-break and other Unicode spaces,
-- the byte-order mark) taken off both ends, so the database and the editor
-- agree on what is blank. Null is ''.
create function private.website_trim(p_text text)
returns text
language sql immutable set search_path = ''
as $$
  select regexp_replace(
    coalesce(p_text, ''),
    '^[ \t\n\v\f\r\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+|[ \t\n\v\f\r\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+$',
    '', 'g');
$$;

-- Words that are really there (not only blank characters, as website_trim).
create function private.website_has_text(p_text text)
returns boolean
language sql immutable set search_path = ''
as $$
  select private.website_trim(p_text) <> '';
$$;

-- The plain name of a kind, for refusals ("The text section on Press …").
create function private.website_kind_words(p_type text)
returns text
language sql immutable set search_path = ''
as $$
  select case p_type
    when 'hero' then 'opening'
    when 'classes' then 'classes'
    when 'work' then 'work'
    when 'about' then 'about'
    when 'newsletter' then 'newsletter'
    when 'text' then 'text'
    when 'text_photo' then 'text and photo'
    when 'gallery' then 'gallery'
    when 'quote' then 'quote'
    when 'faq' then 'questions'
    when 'button' then 'button'
    else null
  end;
$$;

-- The fields each kind keeps (in storage terms: photos as `photo_id`).
create function private.website_section_keys(p_type text)
returns text[]
language sql immutable set search_path = ''
as $$
  select case p_type
    when 'hero' then array['heading', 'body', 'button', 'piece_id', 'photo_id', 'alt', 'caption']
    when 'classes' then array['heading', 'empty_text']
    when 'work' then array['heading', 'piece_ids', 'show_count']
    when 'about' then array['heading', 'body', 'photo_id', 'alt']
    when 'newsletter' then array['heading', 'body', 'button_label']
    when 'text' then array['heading', 'body']
    when 'text_photo' then array['heading', 'body', 'photo_id', 'alt', 'photo_side', 'button']
    when 'gallery' then array['heading', 'photos']
    when 'quote' then array['text', 'attribution']
    when 'faq' then array['heading', 'items']
    when 'button' then array['heading', 'body', 'button']
    else null
  end::text[];
$$;

-- The anchor a kind has when none is given.
create function private.website_default_anchor(p_type text)
returns text
language sql immutable set search_path = ''
as $$
  select case p_type
    when 'classes' then 'classes'
    when 'work' then 'work'
    when 'about' then 'about'
    when 'newsletter' then 'news'
    when 'faq' then 'faq'
    else null
  end;
$$;

-- How long a field's words may be, and what to call it.
create function private.website_field_cap(p_key text)
returns int
language sql immutable set search_path = ''
as $$
  select case p_key
    when 'heading' then 120
    when 'label' then 120
    when 'button_label' then 120
    when 'body' then 5000
    when 'answer' then 5000
    when 'empty_text' then 5000
    when 'text' then 1000
    when 'alt' then 300
    when 'caption' then 300
    when 'attribution' then 300
    when 'question' then 300
    else null
  end;
$$;

create function private.website_field_words(p_key text)
returns text
language sql immutable set search_path = ''
as $$
  select case p_key
    when 'heading' then 'heading'
    when 'label' then 'button''s words'
    when 'button_label' then 'button''s words'
    when 'body' then 'words'
    when 'answer' then 'answer'
    when 'empty_text' then 'words for when no classes are coming up'
    when 'text' then 'quote'
    when 'alt' then 'photo description'
    when 'caption' then 'caption'
    when 'attribution' then 'name under the quote'
    when 'question' then 'question'
    else p_key
  end;
$$;

-- Words for one field: null or a string under its cap. Blank is null; words
-- are kept as typed.
create function private.website_section_words(p_value jsonb, p_key text, p_kind text)
returns jsonb
language plpgsql immutable set search_path = ''
as $$
declare
  v_text text;
begin
  v_text := private.website_words(
    p_value, private.website_field_cap(p_key),
    format('The %s of the %s section', private.website_field_words(p_key), p_kind));
  return case when v_text = '' then null else to_jsonb(v_text) end;
end;
$$;

-- An id written as words (a piece's); null or blank is null.
create function private.website_uuid_value(p_value jsonb, p_what text)
returns jsonb
language plpgsql immutable set search_path = ''
as $$
begin
  if p_value is null or jsonb_typeof(p_value) = 'null' or p_value = '""'::jsonb then
    return null;
  end if;
  if jsonb_typeof(p_value) <> 'string'
     or (p_value #>> '{}') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    raise exception '% isn''t one we know', p_what using errcode = '22023';
  end if;
  return to_jsonb(lower(p_value #>> '{}'));
end;
$$;

-- A Button: null, or {label, link}. Either may be blank in the draft (the
-- section is then unfinished); both blank is no button. A link that is
-- there must be one of the contract's forms.
create function private.website_button_value(p_value jsonb, p_kind text)
returns jsonb
language plpgsql immutable set search_path = ''
as $$
declare
  v_label jsonb;
  v_link jsonb;
  v_key text;
begin
  if p_value is null or jsonb_typeof(p_value) = 'null' then
    return null;
  end if;
  if jsonb_typeof(p_value) <> 'object' then
    raise exception 'The button of the % section should have words and a link', p_kind
      using errcode = '22023';
  end if;
  for v_key in select jsonb_object_keys(p_value)
  loop
    if v_key not in ('label', 'link') then
      raise exception 'A button keeps only its words and its link, not "%"', v_key
        using errcode = '22023';
    end if;
  end loop;
  v_label := private.website_section_words(p_value -> 'label', 'label', p_kind);
  v_link := to_jsonb(nullif(private.website_words(
    p_value -> 'link', 500, format('The button''s link in the %s section', p_kind)), ''));
  if v_link is not null and not private.website_link_ok(v_link #>> '{}') then
    raise exception 'The button''s link in the % section should be a web address (https://…), an email (mailto:…), one of your pages (/press) or a part of a page (#faq)',
      p_kind using errcode = '22023';
  end if;
  -- Both blank (only spaces, as JavaScript's trim() reads them) is no button.
  if not private.website_has_text(v_label #>> '{}')
     and not private.website_has_text(v_link #>> '{}') then
    return null;
  end if;
  return jsonb_strip_nulls(jsonb_build_object('label', v_label, 'link', v_link));
end;
$$;

-- THE rule for a section's fields: known keys only, words under their caps,
-- the link rule, photos and pieces the workspace's, at most 24 gallery photos
-- and 30 questions. Required words may be missing (see
-- website_section_finished). Answers the fields as kept: blanks and nulls
-- left out.
--
-- p_old, when given, is what the section keeps now: a field handed back
-- exactly as it is kept isn't checked again (words made long before a cap,
-- such as a v1 bio, or a piece taken off Pieces since), so changing one
-- field never fails on another nobody touched. A piece already in a work
-- section's list isn't looked for again either.
create function private.website_section_fields(
  p_tenant uuid, p_type text, p_fields jsonb, p_old jsonb default null)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  f jsonb := coalesce(p_fields, '{}'::jsonb);
  v_kind text := private.website_kind_words(p_type);
  v_keys text[] := private.website_section_keys(p_type);
  v_out jsonb := '{}'::jsonb;
  v_key text;
  v_value jsonb;
  v_item jsonb;
  v_list jsonb;
  v_ikey text;
begin
  if v_kind is null then
    raise exception 'That isn''t a kind of section we know' using errcode = '22023';
  end if;
  if jsonb_typeof(f) = 'null' then
    f := '{}'::jsonb;
  end if;
  if jsonb_typeof(f) <> 'object' then
    raise exception 'The % section''s words weren''t in the shape we expected', v_kind
      using errcode = '22023';
  end if;

  for v_key, v_value in select e.key, e.value from jsonb_each(f) e
  loop
    if not (v_key = any (v_keys)) then
      raise exception 'The % section doesn''t keep "%"', v_kind, v_key using errcode = '22023';
    end if;
    if jsonb_typeof(p_old) = 'object' and p_old -> v_key = v_value then
      v_out := v_out || jsonb_build_object(v_key, v_value);
      continue;
    end if;
    case v_key
      when 'button' then
        v_value := private.website_button_value(v_value, v_kind);
      when 'photo_id' then
        v_value := to_jsonb(private.website_photo_id(p_tenant, v_value));
      when 'piece_id' then
        v_value := private.website_uuid_value(v_value, 'That piece');
        if v_value is not null and not exists (
          select 1 from public.website_pieces x
          where x.tenant_id = p_tenant and x.id = (v_value #>> '{}')::uuid) then
          raise exception 'We couldn''t find that piece among yours: pick it again'
            using errcode = 'P0002';
        end if;
      when 'piece_ids' then
        if jsonb_typeof(v_value) = 'null' then
          v_value := null;
        elsif jsonb_typeof(v_value) <> 'array' then
          raise exception 'The pieces of the % section should be a list', v_kind
            using errcode = '22023';
        elsif jsonb_array_length(v_value) > 500 then
          raise exception 'The % section can show at most 500 pieces', v_kind
            using errcode = '22023';
        else
          v_list := '[]'::jsonb;
          for v_item in select x from jsonb_array_elements(v_value) x
          loop
            if jsonb_typeof(v_item) <> 'string' then
              raise exception 'That piece isn''t one we know' using errcode = '22023';
            end if;
            v_item := private.website_uuid_value(v_item, 'That piece');
            if v_item is null then
              raise exception 'That piece isn''t one we know' using errcode = '22023';
            end if;
            if v_list @> jsonb_build_array(v_item) then
              raise exception 'The % section names a piece twice', v_kind using errcode = '22023';
            end if;
            if not coalesce(jsonb_typeof(p_old -> 'piece_ids') = 'array'
                            and p_old -> 'piece_ids' @> jsonb_build_array(v_item), false)
               and not exists (
                 select 1 from public.website_pieces x
                 where x.tenant_id = p_tenant and x.id = (v_item #>> '{}')::uuid) then
              raise exception 'We couldn''t find one of the pieces in the % section among yours: pick it again',
                v_kind using errcode = 'P0002';
            end if;
            v_list := v_list || jsonb_build_array(v_item);
          end loop;
          v_value := v_list;
        end if;
      when 'show_count' then
        if jsonb_typeof(v_value) not in ('null', 'boolean') then
          raise exception 'Whether the % section shows how many pieces should be yes or no', v_kind
            using errcode = '22023';
        end if;
        v_value := nullif(v_value, 'null'::jsonb);
      when 'photo_side' then
        if jsonb_typeof(v_value) = 'null' or v_value = '""'::jsonb then
          v_value := null;
        elsif v_value not in ('"left"'::jsonb, '"right"'::jsonb) then
          raise exception 'The photo in the % section goes on the left or the right', v_kind
            using errcode = '22023';
        end if;
      when 'photos' then
        if jsonb_typeof(v_value) = 'null' then
          v_value := null;
        elsif jsonb_typeof(v_value) <> 'array' then
          raise exception 'The photos of the % section should be a list', v_kind
            using errcode = '22023';
        elsif jsonb_array_length(v_value) > 24 then
          raise exception 'A gallery can have at most 24 photos' using errcode = '22023';
        else
          v_list := '[]'::jsonb;
          for v_item in select x from jsonb_array_elements(v_value) x
          loop
            if jsonb_typeof(v_item) <> 'object' then
              raise exception 'Each photo in the % section should be a photo with its words', v_kind
                using errcode = '22023';
            end if;
            for v_ikey in select jsonb_object_keys(v_item)
            loop
              if v_ikey not in ('photo_id', 'alt', 'caption') then
                raise exception 'A gallery photo keeps only its photo, description and caption, not "%"',
                  v_ikey using errcode = '22023';
              end if;
            end loop;
            v_list := v_list || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
              'photo_id', to_jsonb(private.website_photo_id(p_tenant, v_item -> 'photo_id')),
              'alt', private.website_section_words(v_item -> 'alt', 'alt', v_kind),
              'caption', private.website_section_words(v_item -> 'caption', 'caption', v_kind))));
          end loop;
          v_value := v_list;
        end if;
      when 'items' then
        if jsonb_typeof(v_value) = 'null' then
          v_value := null;
        elsif jsonb_typeof(v_value) <> 'array' then
          raise exception 'The questions of the % section should be a list', v_kind
            using errcode = '22023';
        elsif jsonb_array_length(v_value) > 30 then
          raise exception 'A questions section can have at most 30 questions' using errcode = '22023';
        else
          v_list := '[]'::jsonb;
          for v_item in select x from jsonb_array_elements(v_value) x
          loop
            if jsonb_typeof(v_item) <> 'object' then
              raise exception 'Each question should have its answer' using errcode = '22023';
            end if;
            for v_ikey in select jsonb_object_keys(v_item)
            loop
              if v_ikey not in ('question', 'answer') then
                raise exception 'A question keeps only the question and its answer, not "%"', v_ikey
                  using errcode = '22023';
              end if;
            end loop;
            v_list := v_list || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
              'question', private.website_section_words(v_item -> 'question', 'question', v_kind),
              'answer', private.website_section_words(v_item -> 'answer', 'answer', v_kind))));
          end loop;
          v_value := v_list;
        end if;
      else
        v_value := private.website_section_words(v_value, v_key, v_kind);
    end case;
    if v_value is not null then
      v_out := v_out || jsonb_build_object(v_key, v_value);
    end if;
  end loop;
  return v_out;
end;
$$;

-- Words that are really there (not only blank characters: website_trim).
create function private.website_has_words(p_value jsonb)
returns boolean
language sql immutable set search_path = ''
as $$
  select coalesce(jsonb_typeof(p_value) = 'string' and private.website_has_text(p_value #>> '{}'),
                  false);
$$;

create function private.website_button_done(p_value jsonb)
returns boolean
language sql immutable set search_path = ''
as $$
  select coalesce(jsonb_typeof(p_value) = 'object'
    and private.website_has_words(p_value -> 'label')
    and private.website_has_words(p_value -> 'link'), false);
$$;

-- Whether a section has everything the contract requires of its kind
-- (anything less is left out of every answer and stops a publish).
create function private.website_section_finished(p_type text, p_fields jsonb)
returns boolean
language plpgsql immutable set search_path = ''
as $$
declare
  f jsonb := coalesce(p_fields, '{}'::jsonb);
  v_button jsonb := nullif(f -> 'button', 'null'::jsonb);
  v_done boolean;
begin
  case p_type
    when 'hero' then
      v_done := v_button is null or private.website_button_done(v_button);
    when 'classes', 'work', 'about', 'newsletter' then
      v_done := true;
    when 'text' then
      v_done := private.website_has_words(f -> 'body');
    when 'text_photo' then
      v_done := private.website_has_words(f -> 'body')
        and coalesce(jsonb_typeof(f -> 'photo_id') = 'string', false)
        and (v_button is null or private.website_button_done(v_button));
    when 'gallery' then
      v_done := coalesce(jsonb_typeof(f -> 'photos') = 'array', false)
        and jsonb_array_length(f -> 'photos') >= 1
        and not exists (
          select 1 from jsonb_array_elements(f -> 'photos') x
          where jsonb_typeof(x -> 'photo_id') is distinct from 'string');
    when 'quote' then
      v_done := private.website_has_words(f -> 'text');
    when 'faq' then
      v_done := coalesce(jsonb_typeof(f -> 'items') = 'array', false)
        and jsonb_array_length(f -> 'items') >= 1
        and not exists (
          select 1 from jsonb_array_elements(f -> 'items') x
          where not private.website_has_words(x -> 'question')
             or not private.website_has_words(x -> 'answer'));
    when 'button' then
      v_done := private.website_button_done(v_button);
    else
      v_done := false;
  end case;
  return coalesce(v_done, false);
end;
$$;

-- What an unfinished section still needs, in the publish refusal's words.
create function private.website_section_missing(p_type text, p_fields jsonb)
returns text
language plpgsql immutable set search_path = ''
as $$
declare
  f jsonb := coalesce(p_fields, '{}'::jsonb);
begin
  case p_type
    when 'text' then return 'its words';
    when 'quote' then return 'its words';
    when 'text_photo' then
      if not private.website_has_words(f -> 'body') then return 'its words'; end if;
      if jsonb_typeof(f -> 'photo_id') is distinct from 'string' then return 'a photo'; end if;
      return 'its button''s words and link';
    when 'gallery' then
      if coalesce(jsonb_array_length(nullif(f -> 'photos', 'null'::jsonb)), 0) = 0 then
        return 'at least one photo';
      end if;
      return 'a photo in every place';
    when 'faq' then
      if coalesce(jsonb_array_length(nullif(f -> 'items', 'null'::jsonb)), 0) = 0 then
        return 'at least one question';
      end if;
      return 'every question and its answer';
    when 'button' then return 'its button''s words and link';
    when 'hero' then return 'its button''s words and link';
    else return 'something more';
  end case;
end;
$$;

-- ---------------------------------------------------------------------------
-- Helpers for the checked functions (no caller checks)
-- ---------------------------------------------------------------------------

-- Words with nothing in them (only blank characters: website_trim) are null.
create function private.website_blank_null(p_text text)
returns text
language sql immutable set search_path = ''
as $$
  select case when private.website_has_text(p_text) then p_text end;
$$;

-- What to call a page in a refusal.
create function private.website_page_name(p_slug text, p_title text)
returns text
language sql immutable set search_path = ''
as $$
  select case when p_slug = '' then 'your home page'
              when not private.website_has_text(p_title) then '/' || p_slug
              else private.website_trim(p_title) end;
$$;

-- The site row, locked: page and section writes take turns.
create function private.website_lock(p_tenant_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.website_site_row(p_tenant_id);
  perform 1 from public.website_sites s where s.tenant_id = p_tenant_id for update;
end;
$$;

-- Positions 1..N in the order they stand: pages (home first), or one page's
-- sections (a showing opening section first; a hidden one stays where it is,
-- since a restore may keep a second one, hidden, at the end).
create function private.website_renumber_pages(p_tenant_id uuid)
returns void
language sql security definer set search_path = ''
as $$
  update public.website_pages w set position = o.n
  from (
    select x.id,
           row_number() over (order by (x.slug <> ''), x.position, x.created_at, x.id)::int as n
    from public.website_pages x where x.tenant_id = p_tenant_id
  ) o
  where w.id = o.id and w.position <> o.n;
$$;

create function private.website_renumber_sections(p_tenant_id uuid, p_page_id uuid)
returns void
language sql security definer set search_path = ''
as $$
  update public.website_sections w set position = o.n
  from (
    select x.id,
           row_number() over (order by (x.type <> 'hero' or x.hidden), x.position, x.created_at,
                                    x.id)::int as n
    from public.website_sections x where x.tenant_id = p_tenant_id and x.page_id = p_page_id
  ) o
  where w.id = o.id and w.position <> o.n;
$$;

-- Refuses an anchor (given, or the kind's own) another section on the page
-- already answers to.
create function private.website_anchor_check(
  p_tenant_id uuid, p_page_id uuid, p_section_id uuid, p_type text, p_anchor text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_anchor text := coalesce(p_anchor, private.website_default_anchor(p_type));
  v_page public.website_pages;
begin
  if v_anchor is null then
    return;
  end if;
  if exists (
    select 1 from public.website_sections s
    where s.tenant_id = p_tenant_id and s.page_id = p_page_id
      and s.id is distinct from p_section_id
      and coalesce(s.anchor, private.website_default_anchor(s.type)) = v_anchor
  ) then
    select * into v_page from public.website_pages p where p.id = p_page_id;
    raise exception 'Another section on % already uses #%: give this one its own link name',
      private.website_page_name(v_page.slug, v_page.title), v_anchor using errcode = '22023';
  end if;
end;
$$;

-- An anchor from a jsonb value: null or blank is null (the kind's own).
create function private.website_anchor_value(p_value jsonb)
returns text
language plpgsql immutable set search_path = ''
as $$
declare
  v_text text;
begin
  v_text := btrim(private.website_words(p_value, 40, 'The anchor'));
  if v_text = '' then
    return null;
  end if;
  if v_text !~ '^[a-z][a-z0-9-]{0,39}$' then
    raise exception 'An anchor starts with a small letter and has only small letters, numbers and dashes, like opening-hours'
      using errcode = '22023';
  end if;
  return v_text;
end;
$$;

-- Makes the home page from today's words (§4.4), once: does nothing when the
-- workspace has any page. Answers home's id.
create function private.website_make_home(p_tenant_id uuid)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_text public.website_text;
  v_id uuid;
  v_title text;
begin
  perform private.website_lock(p_tenant_id);
  select p.id into v_id from public.website_pages p where p.tenant_id = p_tenant_id and p.slug = '';
  if v_id is not null
     or exists (select 1 from public.website_pages p where p.tenant_id = p_tenant_id) then
    return v_id;
  end if;
  select * into v_text from public.website_text w where w.tenant_id = p_tenant_id;
  v_title := coalesce(nullif(private.website_trim(v_text.display_name), ''), 'Home');

  insert into public.website_pages (tenant_id, position, slug, title)
  values (p_tenant_id, 1, '', v_title)
  returning id into v_id;
  -- Kept as the words were (the bio may be longer than a section's cap: it
  -- is only checked again when a person changes it).
  insert into public.website_sections (tenant_id, page_id, position, type, nav_label, fields)
  values
    (p_tenant_id, v_id, 1, 'hero', null, jsonb_strip_nulls(jsonb_build_object(
       'body', nullif(coalesce(v_text.intro, ''), ''),
       'button', jsonb_build_object('label', 'See upcoming classes', 'link', '/#classes')))),
    (p_tenant_id, v_id, 2, 'classes', 'Classes', '{}'::jsonb),
    (p_tenant_id, v_id, 3, 'work', 'Work', '{}'::jsonb),
    (p_tenant_id, v_id, 4, 'about', 'About', jsonb_strip_nulls(jsonb_build_object(
       'body', nullif(coalesce(v_text.bio, ''), ''),
       'photo_id', v_text.about_photo_id))),
    (p_tenant_id, v_id, 5, 'newsletter', 'Newsletter', '{}'::jsonb);
  return v_id;
end;
$$;

-- A section as the site reads it, in storage terms: every field of its kind
-- (null when not set) spread beside id, type, theme, anchor and nav_label;
-- photos as {path, width, height}.
create function private.website_section_json(p_section public.website_sections)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
           'id', p_section.id,
           'type', p_section.type,
           'theme', p_section.theme,
           'anchor', p_section.anchor,
           'nav_label', p_section.nav_label)
         || coalesce((
           select jsonb_object_agg(
             case when k.key = 'photo_id' then 'photo' else k.key end,
             case
               when k.key = 'photo_id' then
                 private.website_photo_json(
                   case when jsonb_typeof(p_section.fields -> 'photo_id') = 'string'
                        then (p_section.fields ->> 'photo_id')::uuid end)
               when k.key = 'photos' then coalesce((
                 select jsonb_agg(jsonb_build_object(
                          'photo', private.website_photo_json((x ->> 'photo_id')::uuid),
                          'alt', x -> 'alt',
                          'caption', x -> 'caption') order by n)
                 from jsonb_array_elements(p_section.fields -> 'photos') with ordinality as a (x, n)
               ), '[]'::jsonb)
               else coalesce(p_section.fields -> k.key, 'null'::jsonb)
             end)
           from unnest(private.website_section_keys(p_section.type)) as k (key)
         ), '{}'::jsonb);
$$;

-- ---------------------------------------------------------------------------
-- The content, in storage terms (replaces v1's)
-- ---------------------------------------------------------------------------

-- With no pages: exactly v1's answer (schema 1). With pages: also `schema`
-- 2, `pages` (home first, then header order; each with its visible,
-- finished sections in order), `labels` (every §4.3 key, null where unset),
-- `site.footer_note`, and `site.intro` / `bio` / `about_photo` copied from
-- home's first hero and about section that the answer carries.
create or replace function private.website_snapshot(p_tenant_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_out jsonb;
  v_pages jsonb;
  v_home jsonb;
  v_hero jsonb;
  v_about jsonb;
  v_text public.website_text;
begin
  v_out := jsonb_build_object(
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
        and (e.photo_id is not null or private.website_has_text(e.summary)
             or private.website_has_text(e.whats_included)
             or private.website_has_text(e.what_to_bring))
    ), '[]'::jsonb)
  );

  if not exists (select 1 from public.website_pages p where p.tenant_id = p_tenant_id) then
    return v_out;
  end if;

  select jsonb_agg(
           jsonb_build_object(
             'id', p.id,
             'slug', p.slug,
             'title', p.title,
             -- Home is never listed (§4.1: its sections make the header).
             'in_nav', p.slug <> '' and p.in_nav,
             'nav_label', p.nav_label,
             'seo_title', p.seo_title,
             'seo_description', p.seo_description,
             'sections', coalesce((
               -- A menu name only on home's sections (§4.2).
               select jsonb_agg(
                        case when p.slug = '' then private.website_section_json(s)
                             else private.website_section_json(s) || '{"nav_label": null}'::jsonb end
                        order by s.position, s.created_at, s.id)
               from public.website_sections s
               where s.tenant_id = p_tenant_id and s.page_id = p.id and not s.hidden
                 and private.website_section_finished(s.type, s.fields)
             ), '[]'::jsonb))
           order by (p.slug <> ''), p.position, p.created_at, p.id)
  into v_pages
  from public.website_pages p
  where p.tenant_id = p_tenant_id;

  select x into v_home from jsonb_array_elements(v_pages) x where x ->> 'slug' = '' limit 1;
  select s into v_hero from jsonb_array_elements(coalesce(v_home -> 'sections', '[]')) with ordinality a (s, n)
  where s ->> 'type' = 'hero' order by n limit 1;
  select s into v_about from jsonb_array_elements(coalesce(v_home -> 'sections', '[]')) with ordinality a (s, n)
  where s ->> 'type' = 'about' order by n limit 1;
  select * into v_text from public.website_text w where w.tenant_id = p_tenant_id;

  return v_out
    || jsonb_build_object(
      'schema', 2,
      'site', (v_out -> 'site') || jsonb_build_object(
        'intro', coalesce(v_hero ->> 'body', ''),
        'bio', coalesce(v_about ->> 'body', ''),
        'about_photo', coalesce(v_about -> 'photo', 'null'::jsonb),
        'footer_note', coalesce(v_text.footer_note, '')),
      'labels', (
        select jsonb_object_agg(k, coalesce(v_text.labels -> k, 'null'::jsonb))
        from unnest(private.website_label_keys()) k),
      'pages', v_pages);
end;
$$;

-- ---------------------------------------------------------------------------
-- The site's text gains the footer note and the class pages' words
-- ---------------------------------------------------------------------------

-- §4.3's keys, in the contract's order.
create function private.website_label_keys()
returns text[]
language sql immutable set search_path = ''
as $$
  select array['class_eyebrow', 'class_about_heading', 'class_included_heading',
               'class_bring_heading', 'class_policy_heading', 'book_button', 'waitlist_button',
               'waitlist_note', 'sold_out', 'eventbrite_note', 'not_found_text']::text[];
$$;

-- The words on class pages: only §4.3's keys, each words under 300 or null
-- (the site's own). Kept without the blanks.
create function private.website_labels_value(p_value jsonb)
returns jsonb
language plpgsql immutable set search_path = ''
as $$
declare
  v_out jsonb := '{}'::jsonb;
  v_key text;
  v_value jsonb;
  v_text text;
begin
  if p_value is null or jsonb_typeof(p_value) = 'null' then
    return v_out;
  end if;
  if jsonb_typeof(p_value) <> 'object' then
    raise exception 'The words on class pages weren''t in the shape we expected'
      using errcode = '22023';
  end if;
  for v_key, v_value in select e.key, e.value from jsonb_each(p_value) e
  loop
    if not (v_key = any (private.website_label_keys())) then
      raise exception 'We don''t keep "%" among the words on class pages', v_key
        using errcode = '22023';
    end if;
    v_text := private.website_words(v_value, 300, 'Each of the words on class pages');
    if private.website_has_text(v_text) then
      v_out := v_out || jsonb_build_object(v_key, v_text);
    end if;
  end loop;
  return v_out;
end;
$$;

-- The site's text: only the keys given change. Same as v1, with the footer
-- note and the class pages' words.
create or replace function private.website_put_text(p_tenant_id uuid, p_text jsonb)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  t jsonb := p_text;
  v_instagram text;
  v_email text;
  v_labels jsonb;
begin
  perform private.website_known_keys(t, array[
    'display_name', 'tagline', 'intro', 'bio', 'about_photo_id', 'instagram_url',
    'contact_email', 'cancellation_policy', 'seo_title', 'seo_description', 'footer_note',
    'labels']);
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
  if t ? 'labels' then
    v_labels := private.website_labels_value(t -> 'labels');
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
      else w.seo_description end,
    footer_note = case when t ? 'footer_note'
      then private.website_words(t -> 'footer_note', 200, 'The footer note') else w.footer_note end,
    labels = case when t ? 'labels' then v_labels else w.labels end
  where w.tenant_id = p_tenant_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Pages (the team, with the tool)
-- ---------------------------------------------------------------------------

create function public.website_ensure_pages(p_tenant_id uuid)
returns uuid
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.require_tool(p_tenant_id, 'website');
  return private.website_make_home(p_tenant_id);
end;
$$;

-- Adds a page at the end (p_id null; the app makes its address) or changes
-- one: only the keys given change.
create function public.website_save_page(p_tenant_id uuid, p_id uuid, p_page jsonb)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  p jsonb := p_page;
  v_page public.website_pages;
  v_id uuid := p_id;
  v_slug text;
  v_title text;
begin
  perform private.require_tool(p_tenant_id, 'website');
  perform private.website_known_keys(p, array[
    'slug', 'title', 'in_nav', 'nav_label', 'seo_title', 'seo_description']);
  perform private.website_lock(p_tenant_id);

  if v_id is null then
    perform private.website_make_home(p_tenant_id);
    if (select count(*) from public.website_pages w where w.tenant_id = p_tenant_id) >= 20 then
      raise exception 'A site can have at most 20 pages' using errcode = '22023';
    end if;
    if not (p ? 'slug') then
      raise exception 'A new page needs an address' using errcode = '22023';
    end if;
    if not (p ? 'title') then
      raise exception 'Give the page a title' using errcode = '22023';
    end if;
  else
    select * into v_page from public.website_pages w
    where w.id = v_id and w.tenant_id = p_tenant_id;
    if not found then
      raise exception 'We couldn''t find that page' using errcode = 'P0002';
    end if;
  end if;

  if p ? 'slug' then
    v_slug := private.website_words(p -> 'slug', 60, 'The page''s address');
    if v_page.slug = '' and v_slug <> '' then
      raise exception 'The home page''s address is always /' using errcode = '22023';
    end if;
    if coalesce(v_page.slug, 'x') <> '' then
      if v_slug = '' then
        raise exception 'Your site already has a home page: give this page its own address'
          using errcode = '22023';
      end if;
      if v_slug !~ '^[a-z0-9](?:[a-z0-9-]{0,58}[a-z0-9])?$' then
        raise exception 'A page''s address can have only small letters, numbers and dashes, like press-and-shows'
          using errcode = '22023';
      end if;
      if not private.website_slug_ok(v_slug) then
        raise exception '/% is kept for the site itself: choose another address for this page', v_slug
          using errcode = '22023';
      end if;
      if exists (select 1 from public.website_pages w
                 where w.tenant_id = p_tenant_id and w.slug = v_slug and w.id is distinct from v_id)
      then
        raise exception 'Another page already uses /%', v_slug using errcode = '22023';
      end if;
    end if;
  end if;
  if p ? 'title' then
    v_title := private.website_trim(private.website_words(p -> 'title', 120, 'The page''s title'));
    if v_title = '' then
      raise exception 'Give the page a title' using errcode = '22023';
    end if;
  end if;

  if v_id is null then
    insert into public.website_pages (tenant_id, position, slug, title)
    values (
      p_tenant_id,
      coalesce((select max(w.position) from public.website_pages w
                where w.tenant_id = p_tenant_id), 0) + 1,
      v_slug, v_title)
    returning id into v_id;
  end if;

  update public.website_pages w set
    slug = case when p ? 'slug' then v_slug else w.slug end,
    title = case when p ? 'title' then v_title else w.title end,
    in_nav = case when p ? 'in_nav'
      then private.website_bool(p -> 'in_nav', 'Show in the menu') else w.in_nav end,
    nav_label = case when p ? 'nav_label'
      then private.website_blank_null(
        private.website_words(p -> 'nav_label', 120, 'The page''s name in the menu'))
      else w.nav_label end,
    seo_title = case when p ? 'seo_title'
      then private.website_blank_null(
        private.website_words(p -> 'seo_title', 200, 'The page''s search title'))
      else w.seo_title end,
    seo_description = case when p ? 'seo_description'
      then private.website_blank_null(
        private.website_words(p -> 'seo_description', 500, 'The page''s search description'))
      else w.seo_description end
  where w.id = v_id;
  return v_id;
end;
$$;

create function public.website_delete_page(p_tenant_id uuid, p_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_slug text;
begin
  perform private.require_tool(p_tenant_id, 'website');
  perform private.website_lock(p_tenant_id);
  select w.slug into v_slug from public.website_pages w
  where w.id = p_id and w.tenant_id = p_tenant_id;
  if v_slug is null then
    raise exception 'We couldn''t find that page' using errcode = 'P0002';
  end if;
  if v_slug = '' then
    raise exception 'The home page can''t be deleted' using errcode = '22023';
  end if;
  delete from public.website_pages w where w.id = p_id and w.tenant_id = p_tenant_id;
  perform private.website_renumber_pages(p_tenant_id);
end;
$$;

-- The pages in a new order: exactly the workspace's pages, each once, home
-- first.
create function public.website_order_pages(p_tenant_id uuid, p_ids uuid[])
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.require_tool(p_tenant_id, 'website');
  perform private.website_lock(p_tenant_id);
  if p_ids is null
     or cardinality(p_ids) <> (select count(distinct i) from unnest(p_ids) i)
     or exists (select 1 from unnest(p_ids) i where i is null)
     or (select count(*) from public.website_pages w where w.tenant_id = p_tenant_id)
        <> cardinality(p_ids)
     or exists (
       select 1 from unnest(p_ids) i
       where not exists (
         select 1 from public.website_pages w where w.id = i and w.tenant_id = p_tenant_id))
  then
    raise exception 'The list of pages has changed: reload the page and try again'
      using errcode = '22023';
  end if;
  if (select w.slug from public.website_pages w where w.id = p_ids[1]) <> '' then
    raise exception 'The home page stays first' using errcode = '22023';
  end if;
  update public.website_pages w set position = o.n::int
  from unnest(p_ids) with ordinality as o (id, n)
  where w.id = o.id and w.tenant_id = p_tenant_id and w.position <> o.n;
end;
$$;

-- ---------------------------------------------------------------------------
-- Sections (the team, with the tool)
-- ---------------------------------------------------------------------------

-- Adds a section (p_id null) to p_page_id just below p_after, or at the top
-- when p_after is null (below the page's opening section: an opening section
-- always goes first), or changes one: only the keys of p_section given
-- change, and its kind never does. p_section = {type, theme, anchor,
-- nav_label, hidden, fields}.
create function public.website_save_section(
  p_tenant_id uuid, p_id uuid, p_page_id uuid, p_after uuid, p_section jsonb)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  s jsonb := p_section;
  v_section public.website_sections;
  v_page public.website_pages;
  v_id uuid := p_id;
  v_type text;
  v_kind text;
  v_theme text;
  v_anchor text;
  v_fields jsonb;
  v_pos int;
  v_after public.website_sections;
  v_where text;
  v_nav text;
  v_hidden boolean;
begin
  perform private.require_tool(p_tenant_id, 'website');
  perform private.website_known_keys(s, array[
    'type', 'theme', 'anchor', 'nav_label', 'hidden', 'fields']);
  perform private.website_lock(p_tenant_id);

  if v_id is null then
    select * into v_page from public.website_pages w
    where w.id = p_page_id and w.tenant_id = p_tenant_id;
    if not found then
      raise exception 'We couldn''t find that page' using errcode = 'P0002';
    end if;
    v_type := s ->> 'type';
    if jsonb_typeof(s -> 'type') is distinct from 'string'
       or private.website_kind_words(v_type) is null then
      raise exception 'That isn''t a kind of section we know' using errcode = '22023';
    end if;
  else
    select * into v_section from public.website_sections w
    where w.id = v_id and w.tenant_id = p_tenant_id;
    if not found then
      raise exception 'We couldn''t find that section' using errcode = 'P0002';
    end if;
    select * into v_page from public.website_pages w where w.id = v_section.page_id;
    v_type := v_section.type;
    if s ? 'type' and (s ->> 'type') is distinct from v_type then
      raise exception 'A section''s kind can''t change: add a new section instead'
        using errcode = '22023';
    end if;
  end if;
  v_kind := private.website_kind_words(v_type);
  v_where := private.website_page_name(v_page.slug, v_page.title);

  if s ? 'theme' then
    if jsonb_typeof(s -> 'theme') = 'null' or s -> 'theme' = '""'::jsonb then
      v_theme := null;
    elsif s -> 'theme' in ('"indigo"'::jsonb, '"marigold"'::jsonb, '"bone"'::jsonb) then
      v_theme := s ->> 'theme';
    else
      raise exception 'A section''s colours are indigo, marigold or bone' using errcode = '22023';
    end if;
  end if;
  if s ? 'anchor' then
    v_anchor := private.website_anchor_value(s -> 'anchor');
  end if;
  if s ? 'nav_label' then
    v_nav := private.website_blank_null(
      private.website_words(s -> 'nav_label', 120, 'The name in the menu'));
    -- The header lists home's sections only (§4.2).
    if v_nav is not null and v_page.slug <> '' then
      raise exception 'Only sections on your home page can have a name in the menu'
        using errcode = '22023';
    end if;
  end if;
  if s ? 'hidden' then
    v_hidden := private.website_bool(s -> 'hidden', 'Hide this section');
  end if;
  if s ? 'fields' then
    -- A change is checked against what the section keeps (v_section.fields;
    -- null for a new one): fields handed back as kept aren't checked again.
    v_fields := private.website_section_fields(p_tenant_id, v_type, s -> 'fields', v_section.fields);
  end if;

  if v_id is null then
    if (select count(*) from public.website_sections w
        where w.tenant_id = p_tenant_id and w.page_id = v_page.id) >= 30 then
      raise exception 'A page can have at most 30 sections' using errcode = '22023';
    end if;
    if v_type = 'hero' and exists (
      select 1 from public.website_sections w
      where w.tenant_id = p_tenant_id and w.page_id = v_page.id and w.type = 'hero') then
      raise exception '% already has an opening section', initcap(left(v_where, 1)) || substr(v_where, 2)
        using errcode = '22023';
    end if;
    if v_type in ('classes', 'newsletter') and exists (
      select 1 from public.website_sections w
      where w.tenant_id = p_tenant_id and w.type = v_type) then
      raise exception 'Your site already has a % section', v_kind using errcode = '22023';
    end if;
    perform private.website_anchor_check(p_tenant_id, v_page.id, null, v_type, v_anchor);

    if v_type = 'hero' then
      v_pos := 1;
    elsif p_after is null then
      v_pos := case when exists (
        select 1 from public.website_sections w
        where w.tenant_id = p_tenant_id and w.page_id = v_page.id and w.type = 'hero'
          and w.position = 1)
        then 2 else 1 end;
    else
      select * into v_after from public.website_sections w
      where w.id = p_after and w.tenant_id = p_tenant_id and w.page_id = v_page.id;
      if not found then
        raise exception 'We couldn''t find the section to add this below' using errcode = 'P0002';
      end if;
      v_pos := v_after.position + 1;
    end if;
    update public.website_sections w set position = w.position + 1
    where w.tenant_id = p_tenant_id and w.page_id = v_page.id and w.position >= v_pos;
    insert into public.website_sections (tenant_id, page_id, position, type, theme, anchor, nav_label,
                                         hidden, fields)
    values (
      p_tenant_id, v_page.id, v_pos, v_type, v_theme, v_anchor, v_nav, coalesce(v_hidden, false),
      coalesce(v_fields, '{}'::jsonb))
    returning id into v_id;
    perform private.website_renumber_sections(p_tenant_id, v_page.id);
    return v_id;
  end if;

  if s ? 'anchor' then
    perform private.website_anchor_check(p_tenant_id, v_page.id, v_id, v_type, v_anchor);
  end if;
  -- Shown again (a restore keeps what a version didn't have, hidden): never a
  -- second opening section on the page or a second classes or newsletter
  -- section on the site, and an opening section goes back to the top.
  if v_section.hidden and v_hidden is false then
    if v_type = 'hero' and exists (
      select 1 from public.website_sections w
      where w.tenant_id = p_tenant_id and w.page_id = v_page.id and w.type = 'hero'
        and not w.hidden and w.id <> v_id) then
      raise exception '% already shows an opening section: hide it before you show this one',
        initcap(left(v_where, 1)) || substr(v_where, 2) using errcode = '22023';
    end if;
    if v_type in ('classes', 'newsletter') and exists (
      select 1 from public.website_sections w
      where w.tenant_id = p_tenant_id and w.type = v_type and not w.hidden and w.id <> v_id) then
      raise exception 'Your site already shows a % section: hide it before you show this one',
        v_kind using errcode = '22023';
    end if;
  end if;
  update public.website_sections w set
    theme = case when s ? 'theme' then v_theme else w.theme end,
    anchor = case when s ? 'anchor' then v_anchor else w.anchor end,
    nav_label = case when s ? 'nav_label' then v_nav else w.nav_label end,
    hidden = coalesce(v_hidden, w.hidden),
    fields = case when s ? 'fields' then v_fields else w.fields end
  where w.id = v_id;
  if v_type = 'hero' and v_section.hidden and v_hidden is false and v_section.position > 1 then
    update public.website_sections w set position = w.position + 1
    where w.tenant_id = p_tenant_id and w.page_id = v_page.id and w.position < v_section.position;
    update public.website_sections w set position = 1 where w.id = v_id;
  end if;
  return v_id;
end;
$$;

-- A copy just below it, without its anchor or menu name. When the kind's own
-- anchor is taken on the page, the copy gets the first free "<anchor>-<n>".
create function public.website_duplicate_section(p_tenant_id uuid, p_id uuid)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_section public.website_sections;
  v_id uuid;
  v_default text;
  v_anchor text;
  v_n int := 2;
begin
  perform private.require_tool(p_tenant_id, 'website');
  perform private.website_lock(p_tenant_id);
  select * into v_section from public.website_sections w
  where w.id = p_id and w.tenant_id = p_tenant_id;
  if not found then
    raise exception 'We couldn''t find that section' using errcode = 'P0002';
  end if;
  if v_section.type in ('hero', 'classes', 'newsletter') then
    raise exception 'There can be only one % section, so it can''t be copied',
      private.website_kind_words(v_section.type) using errcode = '22023';
  end if;
  if (select count(*) from public.website_sections w
      where w.tenant_id = p_tenant_id and w.page_id = v_section.page_id) >= 30 then
    raise exception 'A page can have at most 30 sections' using errcode = '22023';
  end if;
  v_default := private.website_default_anchor(v_section.type);
  if v_default is not null then
    while exists (
      select 1 from public.website_sections w
      where w.tenant_id = p_tenant_id and w.page_id = v_section.page_id
        and coalesce(w.anchor, private.website_default_anchor(w.type))
            = coalesce(v_anchor, v_default))
    loop
      v_anchor := v_default || '-' || v_n;
      v_n := v_n + 1;
    end loop;
  end if;
  update public.website_sections w set position = w.position + 1
  where w.tenant_id = p_tenant_id and w.page_id = v_section.page_id
    and w.position > v_section.position;
  insert into public.website_sections (tenant_id, page_id, position, type, theme, anchor, nav_label,
                                       hidden, fields)
  values (p_tenant_id, v_section.page_id, v_section.position + 1, v_section.type, v_section.theme,
          v_anchor, null, v_section.hidden, v_section.fields)
  returning id into v_id;
  return v_id;
end;
$$;

create function public.website_delete_section(p_tenant_id uuid, p_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_page uuid;
begin
  perform private.require_tool(p_tenant_id, 'website');
  perform private.website_lock(p_tenant_id);
  delete from public.website_sections w where w.id = p_id and w.tenant_id = p_tenant_id
  returning w.page_id into v_page;
  if v_page is null then
    raise exception 'We couldn''t find that section' using errcode = 'P0002';
  end if;
  perform private.website_renumber_sections(p_tenant_id, v_page);
end;
$$;

-- One page's sections in a new order: exactly its sections, each once, the
-- showing opening section (if any) first.
create function public.website_order_sections(p_tenant_id uuid, p_page_id uuid, p_ids uuid[])
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.require_tool(p_tenant_id, 'website');
  perform private.website_lock(p_tenant_id);
  if not exists (select 1 from public.website_pages w
                 where w.id = p_page_id and w.tenant_id = p_tenant_id) then
    raise exception 'We couldn''t find that page' using errcode = 'P0002';
  end if;
  if p_ids is null
     or cardinality(p_ids) <> (select count(distinct i) from unnest(p_ids) i)
     or exists (select 1 from unnest(p_ids) i where i is null)
     or (select count(*) from public.website_sections w
         where w.tenant_id = p_tenant_id and w.page_id = p_page_id) <> cardinality(p_ids)
     or exists (
       select 1 from unnest(p_ids) i
       where not exists (
         select 1 from public.website_sections w
         where w.id = i and w.tenant_id = p_tenant_id and w.page_id = p_page_id))
  then
    raise exception 'The list of sections has changed: reload the page and try again'
      using errcode = '22023';
  end if;
  if exists (select 1 from public.website_sections w
             where w.page_id = p_page_id and w.type = 'hero' and not w.hidden
               and w.id <> p_ids[1]) then
    raise exception 'The opening section stays at the top of the page' using errcode = '22023';
  end if;
  update public.website_sections w set position = o.n::int
  from unnest(p_ids) with ordinality as o (id, n)
  where w.id = o.id and w.tenant_id = p_tenant_id and w.position <> o.n;
end;
$$;

-- ---------------------------------------------------------------------------
-- Publish, restore and status (replace v1's)
-- ---------------------------------------------------------------------------

-- The whole draft's pages and sections, kept beside a version under the
-- private key `_draft` so a restore loses nothing a person made: hidden and
-- unfinished sections included, every column as stored (fields with photo
-- ids, not pictures), pages in order with their sections in order. Empty
-- ({}) for a workspace with no pages. Never served: every answer drops the
-- version's top-level keys that start with "_" (website_published_content).
create function private.website_draft_copy(p_tenant_id uuid)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select coalesce((
    select jsonb_build_object('_draft', jsonb_build_object(
      'pages', jsonb_agg(
        (to_jsonb(p) - 'tenant_id') || jsonb_build_object('sections', coalesce((
          select jsonb_agg(to_jsonb(x) - 'tenant_id' order by x.position, x.created_at, x.id)
          from public.website_sections x
          where x.tenant_id = p_tenant_id and x.page_id = p.id), '[]'::jsonb))
        order by (p.slug <> ''), p.position, p.created_at, p.id)))
    from public.website_pages p
    where p.tenant_id = p_tenant_id
    having count(*) > 0), '{}'::jsonb);
$$;

-- What a published version serves: its content without the keys kept for
-- ourselves (those starting with "_", such as `_draft`).
create function private.website_public_version(p_content jsonb)
returns jsonb
language sql immutable set search_path = ''
as $$
  select case when jsonb_typeof(p_content) = 'object' then coalesce((
    select jsonb_object_agg(e.key, e.value) from jsonb_each(p_content) e
    where left(e.key, 1) <> '_'), '{}'::jsonb) else p_content end;
$$;

-- The latest published version, or null (v1's, without the private keys).
create or replace function public.website_published_content(p_tenant_id uuid)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object('version', v.version, 'published_at', v.published_at,
                            'content', private.website_public_version(v.content))
  from public.website_versions v
  where v.tenant_id = p_tenant_id
  order by v.version desc
  limit 1;
$$;

-- As v1, and refuses while a visible section is unfinished, naming it, or
-- while the site has more than 20 pages (a restore keeps pages a version
-- didn't have). The version keeps the whole draft too (`_draft`).
create or replace function public.website_publish(p_tenant_id uuid)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_site public.website_sites;
  v_missing record;
  v_unfinished record;
  v_version int;
  v_at timestamptz := now();
begin
  perform private.require_tool(p_tenant_id, 'website');
  perform private.website_site_row(p_tenant_id);
  select * into v_site from public.website_sites s where s.tenant_id = p_tenant_id for update;

  if not private.website_has_text((select w.display_name from public.website_text w
                                    where w.tenant_id = p_tenant_id)) then
    raise exception 'Give your site a name (Site-wide) before you publish'
      using errcode = '22023';
  end if;
  select row_number() over (order by x.position, x.created_at, x.id) as n, x.title, x.photo_id
  into v_missing
  from public.website_pieces x
  where x.tenant_id = p_tenant_id and x.visible
  order by (not private.website_has_text(x.title) or x.photo_id is null) desc, x.position,
           x.created_at, x.id
  limit 1;
  if found and not private.website_has_text(v_missing.title) then
    raise exception 'Piece % on the site needs a title before you publish', v_missing.n
      using errcode = '22023';
  end if;
  if found and v_missing.photo_id is null then
    raise exception 'Piece % on the site (%) needs a photo before you publish',
      v_missing.n, v_missing.title using errcode = '22023';
  end if;

  if (select count(*) from public.website_pages p where p.tenant_id = p_tenant_id) > 20 then
    raise exception 'Your site can have at most 20 pages: delete one or more before you publish'
      using errcode = '22023';
  end if;

  select s.type, s.fields, p.slug, p.title into v_unfinished
  from public.website_sections s
  join public.website_pages p on p.id = s.page_id
  where s.tenant_id = p_tenant_id and not s.hidden
    and not private.website_section_finished(s.type, s.fields)
  order by (p.slug <> ''), p.position, s.position
  limit 1;
  if found then
    raise exception 'The % section on % needs % before you publish',
      private.website_kind_words(v_unfinished.type),
      private.website_page_name(v_unfinished.slug, v_unfinished.title),
      private.website_section_missing(v_unfinished.type, v_unfinished.fields)
      using errcode = '22023';
  end if;

  v_version := coalesce((select max(v.version) from public.website_versions v
                         where v.tenant_id = p_tenant_id), 0) + 1;
  insert into public.website_versions (tenant_id, version, content, published_at, published_by,
                                       from_revision)
  values (p_tenant_id, v_version,
          private.website_snapshot(p_tenant_id) || private.website_draft_copy(p_tenant_id), v_at,
          (select auth.uid()), v_site.draft_revision);
  update public.website_sites s set
    published_version = v_version,
    published_revision = v_site.draft_revision,
    publish_requested_at = v_at
  where s.tenant_id = p_tenant_id;
  return jsonb_build_object('version', v_version, 'published_at', v_at);
end;
$$;

-- A section's fields back from a version (photos by their path, nulls left
-- out). Not checked again: a version only holds what was saved.
create function private.website_fields_from_version(p_tenant_id uuid, p_section jsonb)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  f jsonb := p_section - 'id' - 'type' - 'theme' - 'anchor' - 'nav_label' - 'hidden';
begin
  if f ? 'photo' then
    f := (f - 'photo') || jsonb_build_object('photo_id', (
      select p.id from public.website_photos p
      where p.tenant_id = p_tenant_id and p.path = f #>> '{photo,path}'));
  end if;
  if jsonb_typeof(f -> 'photos') = 'array' then
    f := jsonb_set(f, '{photos}', coalesce((
      select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
               'photo_id', (select p.id from public.website_photos p
                            where p.tenant_id = p_tenant_id and p.path = x #>> '{photo,path}'),
               'alt', x -> 'alt',
               'caption', x -> 'caption')) order by n)
      from jsonb_array_elements(f -> 'photos') with ordinality as a (x, n)), '[]'::jsonb));
  end if;
  return jsonb_strip_nulls(f);
end;
$$;

-- The pieces a version holds: kept as v1 (text, pieces, class extras), and
-- then the pages. Restoring never loses what a person made: nothing is
-- deleted, and what the version didn't have is kept, hidden.
--  - A version with `_draft` (published since the draft is kept beside it)
--    brings every page and section back exactly as the draft held them, by
--    id: hidden and unfinished ones, fields, positions and every column.
--  - A schema-2 version without `_draft` brings back what it carries: its
--    pages and their (visible, finished) sections, by id.
--  - Either way, a page the version didn't have stays, out of the menu
--    (in_nav false), after the version's pages, on its own address (or the
--    first free one like it); a section it didn't have stays, hidden, at the
--    end of its page, its link name changed only if the version's sections
--    now use it.
--  - A schema-1 version (no pages) where there are pages keeps every page
--    and section: its intro goes into home's first opening section, its bio
--    and about photo into home's first about section, where those exist.
create or replace function public.website_restore(p_tenant_id uuid, p_version int)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_content jsonb;
  v_site jsonb;
  v_piece jsonb;
  v_extra jsonb;
  v_page jsonb;
  v_sec jsonb;
  v_n int;
  v_m int;
  v_id uuid;
  v_page_id uuid;
  v_kept uuid[] := '{}';
  v_service uuid;
  v_services uuid[] := '{}';
  v_hero_seen boolean := false;
  v_hero boolean;
  v_page_ids uuid[] := '{}';
  v_section_ids uuid[] := '{}';
  v_pages jsonb;
  v_raw boolean;
  v_slugs jsonb;
  v_keep record;
  v_text public.website_text;
  v_uuid constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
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
    seo_description = coalesce(v_site ->> 'seo_description', ''),
    footer_note = coalesce(v_site ->> 'footer_note', ''),
    labels = case when jsonb_typeof(v_content -> 'labels') = 'object'
                  then jsonb_strip_nulls(v_content -> 'labels') else '{}'::jsonb end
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
    if (v_piece ->> 'id') ~* v_uuid then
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

  -- Pages.
  if jsonb_typeof(v_content #> '{_draft,pages}') = 'array' then
    v_pages := v_content #> '{_draft,pages}';
    v_raw := true;
  elsif jsonb_typeof(v_content -> 'pages') = 'array' then
    v_pages := v_content -> 'pages';
    v_raw := false;
  else
    -- A schema-1 version: its words into home's sections, where there are
    -- pages; every page and section stays.
    select * into v_text from public.website_text w where w.tenant_id = p_tenant_id;
    select p.id into v_page_id from public.website_pages p
    where p.tenant_id = p_tenant_id and p.slug = '';
    if v_page_id is not null then
      update public.website_sections w set
        fields = (w.fields - 'body')
          || case when private.website_has_text(v_text.intro)
                  then jsonb_build_object('body', v_text.intro) else '{}'::jsonb end
      where w.id = (select x.id from public.website_sections x
                    where x.tenant_id = p_tenant_id and x.page_id = v_page_id and x.type = 'hero'
                    order by x.position, x.created_at, x.id limit 1);
      update public.website_sections w set
        fields = (w.fields - 'body' - 'photo_id')
          || case when private.website_has_text(v_text.bio)
                  then jsonb_build_object('body', v_text.bio) else '{}'::jsonb end
          || case when v_text.about_photo_id is not null
                  then jsonb_build_object('photo_id', v_text.about_photo_id) else '{}'::jsonb end
      where w.id = (select x.id from public.website_sections x
                    where x.tenant_id = p_tenant_id and x.page_id = v_page_id and x.type = 'about'
                    order by x.position, x.created_at, x.id limit 1);
    end if;
    return;
  end if;

  -- Every page parked on an address of its own while the version's are put
  -- back; the addresses they had are remembered for the pages kept.
  select coalesce(jsonb_object_agg(w.id::text, w.slug), '{}'::jsonb) into v_slugs
  from public.website_pages w where w.tenant_id = p_tenant_id;
  update public.website_pages w set slug = 'restore-' || w.id::text where w.tenant_id = p_tenant_id;

  v_n := 0;
  for v_page in select x from jsonb_array_elements(v_pages) x
  loop
    v_n := v_n + 1;
    v_page_id := null;
    if (v_page ->> 'id') ~* v_uuid then
      select w.id into v_page_id from public.website_pages w
      where w.id = (v_page ->> 'id')::uuid and w.tenant_id = p_tenant_id;
      if v_page_id is null and not exists (
        select 1 from public.website_pages w where w.id = (v_page ->> 'id')::uuid) then
        v_page_id := (v_page ->> 'id')::uuid;
        insert into public.website_pages (id, tenant_id, position, slug)
        values (v_page_id, p_tenant_id, v_n, 'restore-' || v_page_id::text);
      end if;
    end if;
    if v_page_id is null or v_page_id = any (v_page_ids) then
      insert into public.website_pages (tenant_id, position, slug)
      values (p_tenant_id, v_n, 'restore-' || gen_random_uuid()::text)
      returning id into v_page_id;
    end if;
    update public.website_pages w set
      position = v_n,
      slug = coalesce(v_page ->> 'slug', ''),
      title = coalesce(v_page ->> 'title', ''),
      in_nav = coalesce((v_page ->> 'in_nav')::boolean, true),
      nav_label = v_page ->> 'nav_label',
      seo_title = v_page ->> 'seo_title',
      seo_description = v_page ->> 'seo_description'
    where w.id = v_page_id;
    v_page_ids := v_page_ids || v_page_id;

    v_m := 0;
    for v_sec in select x from jsonb_array_elements(coalesce(v_page -> 'sections', '[]')) x
    loop
      v_m := v_m + 1;
      v_id := null;
      if (v_sec ->> 'id') ~* v_uuid then
        select w.id into v_id from public.website_sections w
        where w.id = (v_sec ->> 'id')::uuid and w.tenant_id = p_tenant_id;
        if v_id is null and not exists (
          select 1 from public.website_sections w where w.id = (v_sec ->> 'id')::uuid) then
          v_id := (v_sec ->> 'id')::uuid;
          insert into public.website_sections (id, tenant_id, page_id, position, type)
          values (v_id, p_tenant_id, v_page_id, v_m, v_sec ->> 'type');
        end if;
      end if;
      if v_id is null or v_id = any (v_section_ids) then
        insert into public.website_sections (tenant_id, page_id, position, type)
        values (p_tenant_id, v_page_id, v_m, v_sec ->> 'type')
        returning id into v_id;
      end if;
      update public.website_sections w set
        page_id = v_page_id,
        position = v_m,
        type = v_sec ->> 'type',
        theme = v_sec ->> 'theme',
        anchor = v_sec ->> 'anchor',
        nav_label = v_sec ->> 'nav_label',
        -- The draft as it was; a version only ever held showing sections.
        hidden = case when v_raw then coalesce((v_sec ->> 'hidden')::boolean, false) else false end,
        fields = case when v_raw
                      then case when jsonb_typeof(v_sec -> 'fields') = 'object'
                                then v_sec -> 'fields' else '{}'::jsonb end
                      else private.website_fields_from_version(p_tenant_id, v_sec) end
      where w.id = v_id;
      v_section_ids := v_section_ids || v_id;
    end loop;
  end loop;

  -- Pages the version didn't have: kept, out of the menu, after its pages.
  for v_keep in
    select w.id from public.website_pages w
    where w.tenant_id = p_tenant_id and not (w.id = any (v_page_ids))
    order by w.position, w.created_at, w.id
  loop
    v_n := v_n + 1;
    update public.website_pages w set
      position = v_n,
      in_nav = false,
      slug = private.website_free_slug(p_tenant_id, v_slugs ->> v_keep.id::text)
    where w.id = v_keep.id;
  end loop;
  perform private.website_renumber_pages(p_tenant_id);

  -- Sections the version didn't have: kept, hidden, at the end of their page.
  for v_keep in
    select w.id, w.page_id, w.type, w.anchor from public.website_sections w
    join public.website_pages p on p.id = w.page_id
    where w.tenant_id = p_tenant_id and not (w.id = any (v_section_ids))
    order by p.position, w.position, w.created_at, w.id
  loop
    update public.website_sections w set
      hidden = true,
      anchor = private.website_free_anchor(p_tenant_id, v_keep.page_id, v_keep.id, v_keep.type,
                                           v_keep.anchor),
      position = 1 + (select max(x.position) from public.website_sections x
                      where x.tenant_id = p_tenant_id and x.page_id = v_keep.page_id)
    where w.id = v_keep.id;
  end loop;
end;
$$;

-- A page address free on the site for a page a restore kept: its own when
-- it is free (home's '' only while the site has no home), else the first
-- free "<address>-<n>" (home's own: "home", "home-2", …).
create function private.website_free_slug(p_tenant_id uuid, p_slug text)
returns text
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_base text := coalesce(p_slug, '');
  v_try text;
  v_n int := 2;
begin
  if v_base = '' then
    if not exists (select 1 from public.website_pages w
                   where w.tenant_id = p_tenant_id and w.slug = '') then
      return '';
    end if;
    v_base := 'home';
  end if;
  v_try := v_base;
  while not private.website_slug_ok(v_try) or exists (
    select 1 from public.website_pages w where w.tenant_id = p_tenant_id and w.slug = v_try)
  loop
    v_try := rtrim(left(v_base, 59 - char_length(v_n::text)), '-') || '-' || v_n;
    v_n := v_n + 1;
    if v_n > 10000 then
      return 'restore-' || gen_random_uuid()::text;
    end if;
  end loop;
  return v_try;
end;
$$;

-- A link name for a section a restore kept: its own when no other section
-- on the page answers to it (counting kinds' own, as website_anchor_check),
-- else the first free "<name>-<n>". Null stays null when the kind has none
-- of its own or that one is free.
create function private.website_free_anchor(
  p_tenant_id uuid, p_page_id uuid, p_section_id uuid, p_type text, p_anchor text)
returns text
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_base text := coalesce(p_anchor, private.website_default_anchor(p_type));
  v_try text;
  v_n int := 2;
begin
  if v_base is null then
    return p_anchor;
  end if;
  v_try := v_base;
  while exists (
    select 1 from public.website_sections s
    where s.tenant_id = p_tenant_id and s.page_id = p_page_id and s.id <> p_section_id
      and coalesce(s.anchor, private.website_default_anchor(s.type)) = v_try)
  loop
    v_try := rtrim(left(v_base, 39 - char_length(v_n::text)), '-') || '-' || v_n;
    v_n := v_n + 1;
  end loop;
  return case when v_try = v_base then p_anchor else v_try end;
end;
$$;

-- As v1, plus whether the workspace has pages (it has moved to schema 2).
drop function public.website_status(uuid);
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
  preview_hook_set_at timestamptz,
  has_pages boolean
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
    s.preview_hook_set_at,
    exists (select 1 from public.website_pages p where p.tenant_id = p_tenant_id)
  from public.website_sites s
  where s.tenant_id = p_tenant_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------

do $$
declare
  fn text;
begin
  foreach fn in array array[
    'private.website_slug_ok(text)',
    'private.website_link_ok(text)',
    'private.website_kind_words(text)',
    'private.website_section_keys(text)',
    'private.website_default_anchor(text)',
    'private.website_field_cap(text)',
    'private.website_field_words(text)',
    'private.website_section_words(jsonb, text, text)',
    'private.website_uuid_value(jsonb, text)',
    'private.website_button_value(jsonb, text)',
    'private.website_trim(text)',
    'private.website_has_text(text)',
    'private.website_section_fields(uuid, text, jsonb, jsonb)',
    'private.website_has_words(jsonb)',
    'private.website_button_done(jsonb)',
    'private.website_section_finished(text, jsonb)',
    'private.website_section_missing(text, jsonb)',
    'private.website_blank_null(text)',
    'private.website_page_name(text, text)',
    'private.website_lock(uuid)',
    'private.website_renumber_pages(uuid)',
    'private.website_renumber_sections(uuid, uuid)',
    'private.website_anchor_check(uuid, uuid, uuid, text, text)',
    'private.website_anchor_value(jsonb)',
    'private.website_make_home(uuid)',
    'private.website_section_json(public.website_sections)',
    'private.website_snapshot(uuid)',
    'private.website_label_keys()',
    'private.website_labels_value(jsonb)',
    'private.website_put_text(uuid, jsonb)',
    'private.website_fields_from_version(uuid, jsonb)',
    'private.website_https_ok(text)',
    'private.website_draft_copy(uuid)',
    'private.website_public_version(jsonb)',
    'private.website_free_slug(uuid, text)',
    'private.website_free_anchor(uuid, uuid, uuid, text, text)'
  ]
  loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', fn);
  end loop;
  -- Signed-in people; each checks the caller itself.
  foreach fn in array array[
    'public.website_ensure_pages(uuid)',
    'public.website_save_page(uuid, uuid, jsonb)',
    'public.website_delete_page(uuid, uuid)',
    'public.website_order_pages(uuid, uuid[])',
    'public.website_save_section(uuid, uuid, uuid, uuid, jsonb)',
    'public.website_duplicate_section(uuid, uuid)',
    'public.website_delete_section(uuid, uuid)',
    'public.website_order_sections(uuid, uuid, uuid[])',
    'public.website_publish(uuid)',
    'public.website_restore(uuid, int)',
    'public.website_status(uuid)'
  ]
  loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', fn);
    execute format('grant execute on function %s to authenticated', fn);
  end loop;
end;
$$;
