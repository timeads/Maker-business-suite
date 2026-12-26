-- Website: a Classes page and a Work portfolio (docs/website-classes-work.md,
-- the site's DATA_CONTRACT §4.7). Built on v2 (pages and sections) and the
-- menu; every rule of theirs holds.
--
--  - `classes` is no longer a kept address: one page may use it.
--  - One more Button and menu link form: /<page slug>/<category slug>.
--  - A classes section gains `layout` (rows / cards), `limit` (1–50) and a
--    `button`, and is now at most one a PAGE (save, show again after a
--    restore, publish).
--  - A class's extras gain `photos` (0–12, each a photo of the workspace and
--    its description).
--  - Work categories (`website_piece_categories`, at most 20, one rule:
--    `private.website_category_ok`, whose TypeScript twin is `categoryProblem`
--    in src/lib/website/categories.ts, held equal by
--    tests/db/website-categories-twin.test.ts over
--    tests/fixtures/website-category-cases.json). Pieces gain
--    `category_ids`. Deleting a category takes it off every piece and every
--    work section in the same transaction.
--  - A work section gains `category_id` (one of the workspace's categories),
--    `limit` (1–200), `show_filter` (never on home or on /classes, at most
--    one work section a site) and a `button`.
--  - Two helpers, "Give classes their own page" and "Give your work its own
--    page", each one transaction.
--  - The new fields are only in schema-2 answers: a schema-1 answer is
--    unchanged byte for byte. `_draft` keeps the categories, each piece's
--    categories and each class extra's photos; restore brings them back by id
--    and deletes nothing.
--
-- Same rules as v1, v2 and the menu: tenant_id, RLS, the members' policy, the
-- tool's RESTRICTIVE policy and write guard, no client insert, update or
-- delete, every change bumping the draft revision.

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table public.website_piece_categories (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  position int not null check (position >= 1),
  -- Checked by `private.website_category_ok` on save; the shape here also lets
  -- a restore park a category on a temporary address.
  slug text not null check (slug ~ '^[a-z0-9_-]{1,60}$'),
  -- Kept without its outer blanks (website_trim); 1–40 code points.
  name text not null default '' check (char_length(name) <= 40),
  -- Kept without its outer blanks; blank is null.
  description text check (description is null or char_length(description) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, slug),
  unique (tenant_id, id)
);
create index website_piece_categories_order on public.website_piece_categories (tenant_id, position);

alter table public.website_piece_categories enable row level security;
create policy "members read their website" on public.website_piece_categories
  for select to authenticated
  using (tenant_id in (select private.user_tenant_ids()));
create policy "only people with the tool read it" on public.website_piece_categories as restrictive
  for select to authenticated
  using (tenant_id in (select private.tool_tenant_ids(array['website']::text[])));
create trigger tool_write_guard before insert or update or delete on public.website_piece_categories
  for each row execute function private.tool_write_guard('website');
revoke all on public.website_piece_categories from public, anon, authenticated, service_role;
grant all on public.website_piece_categories to service_role;
grant select on public.website_piece_categories to authenticated;
create trigger touch_updated_at before update on public.website_piece_categories
  for each row execute function private.touch_updated_at();
create trigger website_draft_revision after insert or update or delete on public.website_piece_categories
  for each row execute function private.website_bump_revision();

-- Each id one of the workspace's categories: the checked functions hold that,
-- and deleting a category takes it off every piece.
alter table public.website_pieces
  add column category_ids uuid[] not null default '{}';

-- [{photo_id, alt}], 0–12, each photo the workspace's (website_save_class_extra).
alter table public.website_class_extras
  add column photos jsonb not null default '[]'::jsonb
    check (jsonb_typeof(photos) = 'array' and jsonb_array_length(photos) <= 12);

-- ---------------------------------------------------------------------------
-- The rules (pure, no caller checks)
-- ---------------------------------------------------------------------------

-- A page's address: the contract's pattern and not one the site keeps.
-- `classes` is no longer kept (§4.7): one page may use it.
create or replace function private.website_slug_ok(p_slug text)
returns boolean
language sql immutable set search_path = ''
as $$
  select p_slug is not null
    and p_slug ~ '^[a-z0-9](?:[a-z0-9-]{0,58}[a-z0-9])?$'
    and p_slug not in ('api', 'assets', '_astro', 'admin', '404', 'robots', 'sitemap',
                       'site-version', 'content-export', 'preview');
$$;

-- A Button's link: https://… (website_https_ok), mailto:…, /, /<page>,
-- #<anchor>, /#<anchor>, /<page>#<anchor>, /classes or (§4.7)
-- /<page>/<category>, both addresses following the page address rule and
-- nothing after the category. At most 500 characters. Schemes in small
-- letters only. A mailto: is an address (name@host.tld, no ? or blank inside
-- it), then optionally ?… with no blank.
create or replace function private.website_link_ok(p_link text)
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
      or (p_link ~ '^/[^/#]+/[^/#]+$'
          and private.website_slug_ok(substring(p_link from '^/([^/#]+)/'))
          and private.website_slug_ok(substring(p_link from '^/[^/#]+/([^/#]+)$')))
    ), false);
$$;

-- THE rule for a work category: null when it may be saved, else the
-- refusal's words. Its TypeScript twin is `categoryProblem` in
-- src/lib/website/categories.ts (held equal, words included, by
-- tests/db/website-categories-twin.test.ts).
--  - The address follows the page address rule: the pattern, and not one the
--    site keeps (website_slug_ok). Whether another category uses it is the
--    save's to say.
--  - The name: 1–40 characters (Unicode code points) once its outer blanks are
--    off (website_trim).
--  - The description: none, or up to 500 characters once its outer blanks are
--    off.
create function private.website_category_ok(p_slug text, p_name text, p_description text)
returns text
language plpgsql immutable set search_path = ''
as $$
begin
  if p_slug is null or p_slug = '' then
    return 'Give the category an address.';
  end if;
  if p_slug !~ '^[a-z0-9](?:[a-z0-9-]{0,58}[a-z0-9])?$' then
    return 'A category''s address can have only small letters, numbers and dashes, like wall-hangings.';
  end if;
  if not private.website_slug_ok(p_slug) then
    return 'That address is kept for the site itself: choose another one for this category.';
  end if;
  if not private.website_has_text(p_name) then
    return 'Give the category a name.';
  end if;
  if char_length(private.website_trim(p_name)) > 40 then
    return 'A category''s name can be up to 40 characters.';
  end if;
  if char_length(private.website_trim(p_description)) > 500 then
    return 'A category''s description can be up to 500 characters.';
  end if;
  return null;
end;
$$;

-- The fields each kind keeps (in storage terms: photos as `photo_id`). §4.7
-- adds the classes section's layout, limit and button, and the work
-- section's category, limit, filter and button.
create or replace function private.website_section_keys(p_type text)
returns text[]
language sql immutable set search_path = ''
as $$
  select case p_type
    when 'hero' then array['heading', 'body', 'button', 'piece_id', 'photo_id', 'alt', 'caption']
    when 'classes' then array['heading', 'empty_text', 'layout', 'limit', 'button']
    when 'work' then array['heading', 'piece_ids', 'show_count', 'category_id', 'limit', 'show_filter',
                           'button']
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

-- How many a classes or work section shows: null (all), or a whole number
-- from 1 to p_max (a JSON number; 3.0 is 3).
create function private.website_limit_value(p_value jsonb, p_max int, p_kind text)
returns jsonb
language plpgsql immutable set search_path = ''
as $$
declare
  v_n numeric;
begin
  if p_value is null or jsonb_typeof(p_value) = 'null' then
    return null;
  end if;
  if jsonb_typeof(p_value) = 'number' then
    v_n := (p_value #>> '{}')::numeric;
  end if;
  if v_n is null or v_n <> trunc(v_n) or v_n < 1 or v_n > p_max then
    raise exception 'How many the % section shows should be a whole number from 1 to %', p_kind, p_max
      using errcode = '22023';
  end if;
  return to_jsonb(v_n::int);
end;
$$;

-- THE rule for a section's fields (v2's, with §4.7's fields): known keys
-- only, words under their caps, the link rule, photos, pieces and categories
-- the workspace's, at most 24 gallery photos and 30 questions, a classes
-- section's layout (rows or cards) and limit (1–50), a work section's limit
-- (1–200) and filter (yes or no). Required words may be missing (see
-- website_section_finished). Answers the fields as kept: blanks and nulls
-- left out.
--
-- p_old, when given, is what the section keeps now: a field handed back
-- exactly as it is kept isn't checked again (words made long before a cap,
-- such as a v1 bio, or a piece taken off Pieces since), so changing one
-- field never fails on another nobody touched. A piece already in a work
-- section's list isn't looked for again either.
--
-- Where a work section may show the categories (not on home or /classes, one
-- a site) depends on its page: website_save_section holds that.
create or replace function private.website_section_fields(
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
      when 'category_id' then
        v_value := private.website_uuid_value(v_value, 'That category');
        if v_value is not null and not exists (
          select 1 from public.website_piece_categories x
          where x.tenant_id = p_tenant and x.id = (v_value #>> '{}')::uuid) then
          raise exception 'We couldn''t find that category among yours: pick it again'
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
      when 'show_filter' then
        if jsonb_typeof(v_value) not in ('null', 'boolean') then
          raise exception 'Whether the % section shows the categories should be yes or no', v_kind
            using errcode = '22023';
        end if;
        v_value := nullif(v_value, 'null'::jsonb);
      when 'layout' then
        if jsonb_typeof(v_value) = 'null' or v_value = '""'::jsonb then
          v_value := null;
        elsif v_value not in ('"rows"'::jsonb, '"cards"'::jsonb) then
          raise exception 'The % section shows its classes as rows or as cards', v_kind
            using errcode = '22023';
        end if;
      when 'limit' then
        v_value := private.website_limit_value(
          v_value, case when p_type = 'classes' then 50 else 200 end, v_kind);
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

-- Whether a section has everything the contract requires of its kind
-- (anything less is left out of every answer and stops a publish). A classes
-- or work section's button (§4.7), like the opening section's, is whole or
-- not there.
create or replace function private.website_section_finished(p_type text, p_fields jsonb)
returns boolean
language plpgsql immutable set search_path = ''
as $$
declare
  f jsonb := coalesce(p_fields, '{}'::jsonb);
  v_button jsonb := nullif(f -> 'button', 'null'::jsonb);
  v_done boolean;
begin
  case p_type
    when 'hero', 'classes', 'work' then
      v_done := v_button is null or private.website_button_done(v_button);
    when 'about', 'newsletter' then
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
create or replace function private.website_section_missing(p_type text, p_fields jsonb)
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
    when 'classes' then return 'its button''s words and link';
    when 'work' then return 'its button''s words and link';
    else return 'something more';
  end case;
end;
$$;

-- A class's more photos (§4.7): a list of 0–12 {photo_id, alt}, each photo
-- the workspace's and in the list once, the description up to 300 characters
-- (blank is none).
-- Answers the list as kept.
create function private.website_extra_photos_value(p_tenant_id uuid, p_value jsonb)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_list jsonb := '[]'::jsonb;
  v_item jsonb;
  v_key text;
  v_photo uuid;
  v_alt text;
begin
  if p_value is null or jsonb_typeof(p_value) = 'null' then
    return v_list;
  end if;
  if jsonb_typeof(p_value) <> 'array' then
    raise exception 'A class''s more photos should be a list' using errcode = '22023';
  end if;
  if jsonb_array_length(p_value) > 12 then
    raise exception 'A class can have at most 12 more photos' using errcode = '22023';
  end if;
  for v_item in select x from jsonb_array_elements(p_value) x
  loop
    if jsonb_typeof(v_item) <> 'object' then
      raise exception 'Each of a class''s more photos should be a photo with its description'
        using errcode = '22023';
    end if;
    for v_key in select jsonb_object_keys(v_item)
    loop
      if v_key not in ('photo_id', 'alt') then
        raise exception 'A class''s photo keeps only the photo and its description, not "%"', v_key
          using errcode = '22023';
      end if;
    end loop;
    v_photo := private.website_photo_id(p_tenant_id, v_item -> 'photo_id');
    if v_photo is null then
      raise exception 'Each of a class''s more photos needs its photo' using errcode = '22023';
    end if;
    if v_list @> jsonb_build_array(jsonb_build_object('photo_id', v_photo)) then
      raise exception 'That photo is already in this class''s more photos' using errcode = '22023';
    end if;
    v_alt := private.website_words(v_item -> 'alt', 300, 'The description of a class''s photo');
    v_list := v_list || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
      'photo_id', v_photo,
      'alt', case when private.website_has_text(v_alt) then v_alt end)));
  end loop;
  return v_list;
end;
$$;

-- ---------------------------------------------------------------------------
-- Helpers for the checked functions (no caller checks)
-- ---------------------------------------------------------------------------

-- Positions 1..N in the order they stand.
create function private.website_category_renumber(p_tenant_id uuid)
returns void
language sql security definer set search_path = ''
as $$
  update public.website_piece_categories w set position = o.n
  from (
    select x.id, row_number() over (order by x.position, x.created_at, x.id)::int as n
    from public.website_piece_categories x where x.tenant_id = p_tenant_id
  ) o
  where w.id = o.id and w.position <> o.n;
$$;

-- A category address free in the workspace for a category a restore kept:
-- its own when it is free, else the first free "<address>-<n>".
create function private.website_free_category_slug(p_tenant_id uuid, p_slug text)
returns text
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_base text := coalesce(nullif(p_slug, ''), 'category');
  v_try text;
  v_n int := 2;
begin
  if v_base ~ '^restore-' then
    v_base := 'category';
  end if;
  v_try := v_base;
  while not private.website_slug_ok(v_try) or exists (
    select 1 from public.website_piece_categories w
    where w.tenant_id = p_tenant_id and w.slug = v_try)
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

-- Whether a section's fields show the categories.
create function private.website_shows_filter(p_fields jsonb)
returns boolean
language sql immutable set search_path = ''
as $$
  select coalesce(p_fields -> 'show_filter' = 'true'::jsonb, false);
$$;

-- ---------------------------------------------------------------------------
-- Pages and sections: the §4.7 parts of their checks (replace v2's)
-- ---------------------------------------------------------------------------

-- Adds a page at the end (p_id null; the app makes its address) or changes
-- one: only the keys given change. As v2, and a page whose work section
-- shows the categories can't take the address /classes (its addresses below
-- are class pages, §4.7).
create or replace function public.website_save_page(p_tenant_id uuid, p_id uuid, p_page jsonb)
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
      -- /classes/<x> are class pages, so the page there can't show the
      -- categories (hidden sections too: showing one again would).
      if v_slug = 'classes' and v_id is not null and v_page.slug <> 'classes' and exists (
        select 1 from public.website_sections s
        where s.tenant_id = p_tenant_id and s.page_id = v_id and s.type = 'work'
          and private.website_shows_filter(s.fields)) then
        raise exception 'This page shows your work''s categories, and a page at /classes can''t (the addresses under it are your class pages): turn off "Show the categories" on it first, or choose another address'
          using errcode = '22023';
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

-- Refuses a work section showing the categories where it can't (§4.7): on
-- home or on /classes, or beside another one on the site. p_others_hidden:
-- whether another section counts while hidden (turning the filter on: yes;
-- showing a hidden section again: only the ones shown count).
create function private.website_filter_check(
  p_tenant_id uuid, p_page public.website_pages, p_section_id uuid, p_count_hidden boolean)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_other record;
begin
  if p_page.slug = '' then
    raise exception 'Your work''s categories can be shown only on a page of its own, not on your home page: give your work its own page'
      using errcode = '22023';
  end if;
  if p_page.slug = 'classes' then
    raise exception 'Your work''s categories can''t be shown on your Classes page (the addresses under it are your class pages): use another page'
      using errcode = '22023';
  end if;
  select p.slug, p.title into v_other
  from public.website_sections s
  join public.website_pages p on p.id = s.page_id
  where s.tenant_id = p_tenant_id and s.type = 'work' and s.id is distinct from p_section_id
    and private.website_shows_filter(s.fields) and (p_count_hidden or not s.hidden)
  order by (p.slug <> ''), p.position, s.position
  limit 1;
  if found then
    raise exception 'Only one work section on your site can show the categories, and the one on % already does: turn it off there first',
      private.website_page_name(v_other.slug, v_other.title) using errcode = '22023';
  end if;
end;
$$;

-- Adds a section (p_id null) to p_page_id just below p_after, or at the top
-- when p_after is null (below the page's opening section: an opening section
-- always goes first), or changes one: only the keys of p_section given
-- change, and its kind never does. p_section = {type, theme, anchor,
-- nav_label, hidden, fields}. As v2, with §4.7: at most one classes section
-- a PAGE (no longer a site), and a work section shows the categories only
-- where website_filter_check allows.
create or replace function public.website_save_section(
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
  v_filter_was boolean;
  v_filter boolean;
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

  -- The categories above the pieces (§4.7): checked when switched on, and
  -- (below) when a hidden section showing them is shown again.
  v_filter_was := v_type = 'work' and private.website_shows_filter(v_section.fields);
  v_filter := v_type = 'work' and case when s ? 'fields' then private.website_shows_filter(v_fields)
                                       else v_filter_was end;
  if v_filter and not v_filter_was then
    perform private.website_filter_check(p_tenant_id, v_page, v_id, true);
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
    -- One classes section a page (§4.7); one newsletter section a site.
    if v_type = 'classes' and exists (
      select 1 from public.website_sections w
      where w.tenant_id = p_tenant_id and w.page_id = v_page.id and w.type = 'classes') then
      raise exception '% already has a classes section', initcap(left(v_where, 1)) || substr(v_where, 2)
        using errcode = '22023';
    end if;
    if v_type = 'newsletter' and exists (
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
  -- second opening or classes section on the page, a second newsletter
  -- section on the site, or the categories where they can't be (§4.7); an
  -- opening section goes back to the top.
  if v_section.hidden and v_hidden is false then
    if v_type = 'hero' and exists (
      select 1 from public.website_sections w
      where w.tenant_id = p_tenant_id and w.page_id = v_page.id and w.type = 'hero'
        and not w.hidden and w.id <> v_id) then
      raise exception '% already shows an opening section: hide it before you show this one',
        initcap(left(v_where, 1)) || substr(v_where, 2) using errcode = '22023';
    end if;
    if v_type = 'classes' and exists (
      select 1 from public.website_sections w
      where w.tenant_id = p_tenant_id and w.page_id = v_page.id and w.type = 'classes'
        and not w.hidden and w.id <> v_id) then
      raise exception '% already shows a classes section: hide it before you show this one',
        initcap(left(v_where, 1)) || substr(v_where, 2) using errcode = '22023';
    end if;
    if v_type = 'newsletter' and exists (
      select 1 from public.website_sections w
      where w.tenant_id = p_tenant_id and w.type = v_type and not w.hidden and w.id <> v_id) then
      raise exception 'Your site already shows a % section: hide it before you show this one',
        v_kind using errcode = '22023';
    end if;
    if v_filter then
      perform private.website_filter_check(p_tenant_id, v_page, v_id, false);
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
-- As v2; a classes section is one a page now (§4.7), so still never copied,
-- and a work section's copy doesn't show the categories (one a site).
create or replace function public.website_duplicate_section(p_tenant_id uuid, p_id uuid)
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
  if v_section.type in ('hero', 'newsletter') then
    raise exception 'There can be only one % section, so it can''t be copied',
      private.website_kind_words(v_section.type) using errcode = '22023';
  end if;
  if v_section.type = 'classes' then
    raise exception 'A page can have only one classes section, so it can''t be copied'
      using errcode = '22023';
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
          v_anchor, null, v_section.hidden, v_section.fields - 'show_filter')
  returning id into v_id;
  return v_id;
end;
$$;

-- As v2 (and v1), and also refuses (§4.7) more than 20 work categories (a
-- restore keeps categories a version didn't have), two classes sections
-- shown on one page, and the categories shown where they can't be: on home,
-- on /classes, or by two work sections (a restore can keep a hidden one).
create or replace function public.website_publish(p_tenant_id uuid)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_site public.website_sites;
  v_missing record;
  v_unfinished record;
  v_twice record;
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
  if (select count(*) from public.website_piece_categories c where c.tenant_id = p_tenant_id) > 20 then
    raise exception 'Your work can have at most 20 categories: delete one or more before you publish'
      using errcode = '22023';
  end if;

  select p.slug, p.title into v_twice
  from public.website_sections s
  join public.website_pages p on p.id = s.page_id
  where s.tenant_id = p_tenant_id and s.type = 'classes' and not s.hidden
  group by p.id, p.slug, p.title, p.position
  having count(*) > 1
  order by (p.slug <> ''), p.position
  limit 1;
  if found then
    raise exception '% shows two classes sections: hide or delete one before you publish',
      initcap(left(private.website_page_name(v_twice.slug, v_twice.title), 1))
        || substr(private.website_page_name(v_twice.slug, v_twice.title), 2)
      using errcode = '22023';
  end if;
  select p.slug, p.title into v_twice
  from public.website_sections s
  join public.website_pages p on p.id = s.page_id
  where s.tenant_id = p_tenant_id and s.type = 'work' and not s.hidden
    and private.website_shows_filter(s.fields) and p.slug in ('', 'classes')
  order by (p.slug <> ''), p.position, s.position
  limit 1;
  if found then
    raise exception 'The work section on % can''t show the categories there: turn that off before you publish',
      private.website_page_name(v_twice.slug, v_twice.title) using errcode = '22023';
  end if;
  if (select count(*) from public.website_sections s
      where s.tenant_id = p_tenant_id and s.type = 'work' and not s.hidden
        and private.website_shows_filter(s.fields)) > 1 then
    raise exception 'Only one work section on your site can show the categories: turn it off on the others before you publish'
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

-- ---------------------------------------------------------------------------
-- Class extras: more photos (the team, with the tool)
-- ---------------------------------------------------------------------------

-- As v1 (only the keys given change), and `photos` (§4.7): the whole list of
-- a class's more photos, each the workspace's. Kept apart from v1's
-- private.website_put_extra, so bringing a site across (website_import)
-- reads exactly what it read before.
create or replace function public.website_save_class_extra(p_tenant_id uuid, p_service_id uuid, p_extra jsonb)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_photos jsonb;
begin
  perform private.require_tool(p_tenant_id, 'website');
  if jsonb_typeof(p_extra) = 'object' and p_extra ? 'photos' then
    v_photos := private.website_extra_photos_value(p_tenant_id, p_extra -> 'photos');
    perform private.website_put_extra(p_tenant_id, p_service_id, p_extra - 'photos');
    update public.website_class_extras x set photos = v_photos
    where x.tenant_id = p_tenant_id and x.service_id = p_service_id;
  else
    perform private.website_put_extra(p_tenant_id, p_service_id, p_extra);
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Work categories (the team, with the tool)
-- ---------------------------------------------------------------------------

-- Adds a category at the end (p_id null) or changes one: only the keys given
-- change (slug, name, description). The whole category is then checked
-- (website_category_ok); its address is one of a kind among the workspace's
-- categories; at most 20.
create function public.website_save_category(p_tenant_id uuid, p_id uuid, p_category jsonb)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  c jsonb := p_category;
  v_cat public.website_piece_categories;
  v_id uuid := p_id;
  v_slug text;
  v_name text;
  v_description text;
  v_problem text;
begin
  perform private.require_tool(p_tenant_id, 'website');
  perform private.website_known_keys(c, array['slug', 'name', 'description']);
  perform private.website_lock(p_tenant_id);

  if v_id is null then
    if (select count(*) from public.website_piece_categories w
        where w.tenant_id = p_tenant_id) >= 20 then
      raise exception 'You can have at most 20 categories' using errcode = '22023';
    end if;
    if not (c ? 'slug') then
      raise exception 'A new category needs an address' using errcode = '22023';
    end if;
    if not (c ? 'name') then
      raise exception 'Give the category a name.' using errcode = '22023';
    end if;
  else
    select * into v_cat from public.website_piece_categories w
    where w.id = v_id and w.tenant_id = p_tenant_id;
    if not found then
      raise exception 'We couldn''t find that category' using errcode = 'P0002';
    end if;
  end if;

  v_slug := case when c ? 'slug'
    then private.website_words(c -> 'slug', 1000, 'The category''s address') else v_cat.slug end;
  v_name := case when c ? 'name'
    then private.website_words(c -> 'name', 1000, 'The category''s name') else v_cat.name end;
  v_description := case when c ? 'description'
    then private.website_words(c -> 'description', 5000, 'The category''s description')
    else v_cat.description end;
  v_problem := private.website_category_ok(v_slug, v_name, v_description);
  if v_problem is not null then
    raise exception '%', v_problem using errcode = '22023';
  end if;
  if exists (select 1 from public.website_piece_categories w
             where w.tenant_id = p_tenant_id and w.slug = v_slug and w.id is distinct from v_id) then
    raise exception 'Another category already uses that address: choose another one'
      using errcode = '22023';
  end if;

  if v_id is null then
    insert into public.website_piece_categories (tenant_id, position, slug, name, description)
    values (
      p_tenant_id,
      coalesce((select max(w.position) from public.website_piece_categories w
                where w.tenant_id = p_tenant_id), 0) + 1,
      v_slug, private.website_trim(v_name),
      private.website_blank_null(private.website_trim(v_description)))
    returning id into v_id;
  else
    update public.website_piece_categories w set
      slug = v_slug,
      name = private.website_trim(v_name),
      description = private.website_blank_null(private.website_trim(v_description))
    where w.id = v_id;
  end if;
  return v_id;
end;
$$;

-- Deletes a category and, in the same transaction, takes it off every piece
-- and every work section that showed only it (that section then shows its
-- usual pieces).
create function public.website_delete_category(p_tenant_id uuid, p_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.require_tool(p_tenant_id, 'website');
  perform private.website_lock(p_tenant_id);
  if not exists (select 1 from public.website_piece_categories w
                 where w.id = p_id and w.tenant_id = p_tenant_id) then
    raise exception 'We couldn''t find that category' using errcode = 'P0002';
  end if;
  update public.website_pieces w set category_ids = array_remove(w.category_ids, p_id)
  where w.tenant_id = p_tenant_id and p_id = any (w.category_ids);
  update public.website_sections w set fields = w.fields - 'category_id'
  where w.tenant_id = p_tenant_id and w.type = 'work' and w.fields ->> 'category_id' = p_id::text;
  delete from public.website_piece_categories w where w.id = p_id and w.tenant_id = p_tenant_id;
  perform private.website_category_renumber(p_tenant_id);
end;
$$;

-- The categories in a new order: exactly the workspace's categories, each once.
create function public.website_order_categories(p_tenant_id uuid, p_ids uuid[])
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.require_tool(p_tenant_id, 'website');
  perform private.website_lock(p_tenant_id);
  if p_ids is null
     or cardinality(p_ids) <> (select count(distinct i) from unnest(p_ids) i)
     or exists (select 1 from unnest(p_ids) i where i is null)
     or (select count(*) from public.website_piece_categories w where w.tenant_id = p_tenant_id)
        <> cardinality(p_ids)
     or exists (
       select 1 from unnest(p_ids) i
       where not exists (
         select 1 from public.website_piece_categories w
         where w.id = i and w.tenant_id = p_tenant_id))
  then
    raise exception 'The list of categories has changed: reload the page and try again'
      using errcode = '22023';
  end if;
  update public.website_piece_categories w set position = o.n::int
  from unnest(p_ids) with ordinality as o (id, n)
  where w.id = o.id and w.tenant_id = p_tenant_id and w.position <> o.n;
end;
$$;

-- A piece's categories, all at once (none: an empty list or null): each one
-- of the workspace's, each once, kept in the order given.
create function public.website_set_piece_categories(
  p_tenant_id uuid, p_piece_id uuid, p_category_ids uuid[])
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_ids uuid[] := coalesce(p_category_ids, '{}');
begin
  perform private.require_tool(p_tenant_id, 'website');
  perform private.website_lock(p_tenant_id);
  if not exists (select 1 from public.website_pieces w
                 where w.id = p_piece_id and w.tenant_id = p_tenant_id) then
    raise exception 'We couldn''t find that piece' using errcode = 'P0002';
  end if;
  if exists (select 1 from unnest(v_ids) i where i is null) then
    raise exception 'That category isn''t one we know' using errcode = '22023';
  end if;
  if cardinality(v_ids) <> (select count(distinct i) from unnest(v_ids) i) then
    raise exception 'A piece can be in a category only once' using errcode = '22023';
  end if;
  if exists (
    select 1 from unnest(v_ids) i
    where not exists (select 1 from public.website_piece_categories w
                      where w.id = i and w.tenant_id = p_tenant_id)) then
    raise exception 'We couldn''t find one of those categories: reload the page and try again'
      using errcode = 'P0002';
  end if;
  update public.website_pieces w set category_ids = v_ids
  where w.id = p_piece_id and w.tenant_id = p_tenant_id and w.category_ids is distinct from v_ids;
end;
$$;

-- A copy just after it, never at the top of the page. As v1's, with §4.7: the
-- copy keeps the piece's categories.
create or replace function public.website_duplicate_piece(p_tenant_id uuid, p_id uuid)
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
    tenant_id, position, title, photo_id, alt, year, size, size_label, materials, hero, visible,
    category_ids)
  values (
    p_tenant_id, v_piece.position + 1, v_piece.title, v_piece.photo_id, v_piece.alt, v_piece.year,
    v_piece.size, v_piece.size_label, v_piece.materials, false, v_piece.visible,
    v_piece.category_ids)
  returning id into v_id;
  return v_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- The two helpers (the team, with the tool), each the whole change at once
-- ---------------------------------------------------------------------------

-- Menu items (her own menu) linking to home's section by its one anchor
-- p_anchor (its own, else its kind's), as /#<anchor> or #<anchor>, now link
-- to p_link. Only that anchor: never the kind's when the section has its own.
create function private.website_repoint_menu(
  p_tenant_id uuid, p_anchor text, p_link text)
returns void
language sql security definer set search_path = ''
as $$
  update public.website_menu_items m set link = p_link
  where m.tenant_id = p_tenant_id
    and m.link in ('/#' || p_anchor, '#' || p_anchor);
$$;

-- "Give classes their own page" (§4.7): a page /classes, "Classes", with one
-- classes section ("Coming up", as cards, every class); home's classes
-- section shows 3 with "See all classes" → /classes; home's opening section's
-- button goes to /classes (its words kept, else "See upcoming classes"). In
-- the automatic header the Classes link MOVES: when home's classes section is
-- in the header (has a menu name), the new page takes that name and the
-- section's is cleared; when it isn't, the page stays out of the header too;
-- with no home classes section, the page is in the header as "Classes". With
-- her own menu, its items linking to home's classes section (/#<anchor> or
-- #<anchor>, its own anchor, else "classes") link to /classes instead, and
-- the new page stays out of the automatic header.
-- Refused, changing nothing, when /classes is taken or the site has 20 pages.
-- Answers the new page's id.
create function public.website_give_classes_page(p_tenant_id uuid)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_home uuid;
  v_page uuid;
  v_own boolean;
  v_section public.website_sections;
  v_found boolean;
  v_nav text;
  v_hero public.website_sections;
  v_label jsonb;
begin
  perform private.require_tool(p_tenant_id, 'website');
  perform private.website_lock(p_tenant_id);
  v_home := private.website_make_home(p_tenant_id);
  if exists (select 1 from public.website_pages w
             where w.tenant_id = p_tenant_id and w.slug = 'classes') then
    raise exception 'Your site already has a page at /classes, so nothing was changed'
      using errcode = '22023';
  end if;
  if (select count(*) from public.website_pages w where w.tenant_id = p_tenant_id) >= 20 then
    raise exception 'A site can have at most 20 pages, so there''s no room for a Classes page'
      using errcode = '22023';
  end if;
  v_own := coalesce((select w.own_menu from public.website_text w
                     where w.tenant_id = p_tenant_id), false);

  select * into v_section from public.website_sections w
  where w.tenant_id = p_tenant_id and w.page_id = v_home and w.type = 'classes'
  order by w.hidden, w.position, w.created_at, w.id
  limit 1;
  v_found := found;
  v_nav := case when v_found then nullif(btrim(v_section.nav_label), '') end;

  insert into public.website_pages (tenant_id, position, slug, title, in_nav, nav_label)
  values (
    p_tenant_id,
    coalesce((select max(w.position) from public.website_pages w
              where w.tenant_id = p_tenant_id), 0) + 1,
    'classes', 'Classes',
    not v_own and (not v_found or v_nav is not null),
    case when v_own then null when not v_found then 'Classes' else v_nav end)
  returning id into v_page;
  insert into public.website_sections (tenant_id, page_id, position, type, fields)
  values (p_tenant_id, v_page, 1, 'classes', '{"heading": "Coming up", "layout": "cards"}'::jsonb);

  if v_found then
    update public.website_sections w set
      fields = w.fields || '{"limit": 3, "button": {"label": "See all classes", "link": "/classes"}}'::jsonb,
      nav_label = case when v_own or v_nav is null then w.nav_label end
    where w.id = v_section.id;
  end if;

  select * into v_hero from public.website_sections w
  where w.tenant_id = p_tenant_id and w.page_id = v_home and w.type = 'hero'
  order by w.hidden, w.position, w.created_at, w.id
  limit 1;
  if found then
    v_label := case when private.website_has_words(v_hero.fields #> '{button,label}')
                    then v_hero.fields #> '{button,label}' else '"See upcoming classes"'::jsonb end;
    update public.website_sections w set
      fields = w.fields || jsonb_build_object(
        'button', jsonb_build_object('label', v_label, 'link', '/classes'))
    where w.id = v_hero.id;
  end if;

  if v_own then
    perform private.website_repoint_menu(
      p_tenant_id, coalesce(v_section.anchor, 'classes'), '/classes');
  end if;
  return v_page;
end;
$$;

-- "Give your work its own page" (§4.7): the same for /work: a page "Work"
-- with one work section ("All work", showing the categories); home's first
-- work section shows 6 with "See all work" → /work; in the automatic header
-- its menu name moves to the page as for classes (none: the page stays out;
-- no home work section: the page is in as "Work"), or her own menu's items
-- linking to that section (/#<anchor> or #<anchor>, its own anchor, else
-- "work") re-pointed to /work. Home's
-- opening section isn't changed. Refused, changing nothing, when /work is
-- taken, the site has 20 pages, or another work section already shows the
-- categories (one a site). Answers the new page's id.
create function public.website_give_work_page(p_tenant_id uuid)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_home uuid;
  v_page uuid;
  v_own boolean;
  v_section public.website_sections;
  v_found boolean;
  v_nav text;
  v_other record;
begin
  perform private.require_tool(p_tenant_id, 'website');
  perform private.website_lock(p_tenant_id);
  v_home := private.website_make_home(p_tenant_id);
  if exists (select 1 from public.website_pages w
             where w.tenant_id = p_tenant_id and w.slug = 'work') then
    raise exception 'Your site already has a page at /work, so nothing was changed'
      using errcode = '22023';
  end if;
  if (select count(*) from public.website_pages w where w.tenant_id = p_tenant_id) >= 20 then
    raise exception 'A site can have at most 20 pages, so there''s no room for a Work page'
      using errcode = '22023';
  end if;
  select p.slug, p.title into v_other
  from public.website_sections s
  join public.website_pages p on p.id = s.page_id
  where s.tenant_id = p_tenant_id and s.type = 'work' and private.website_shows_filter(s.fields)
  order by (p.slug <> ''), p.position, s.position
  limit 1;
  if found then
    raise exception 'The work section on % already shows your categories, and only one can: turn that off first, so nothing was changed',
      private.website_page_name(v_other.slug, v_other.title) using errcode = '22023';
  end if;
  v_own := coalesce((select w.own_menu from public.website_text w
                     where w.tenant_id = p_tenant_id), false);

  select * into v_section from public.website_sections w
  where w.tenant_id = p_tenant_id and w.page_id = v_home and w.type = 'work'
  order by w.hidden, w.position, w.created_at, w.id
  limit 1;
  v_found := found;
  v_nav := case when v_found then nullif(btrim(v_section.nav_label), '') end;

  insert into public.website_pages (tenant_id, position, slug, title, in_nav, nav_label)
  values (
    p_tenant_id,
    coalesce((select max(w.position) from public.website_pages w
              where w.tenant_id = p_tenant_id), 0) + 1,
    'work', 'Work',
    not v_own and (not v_found or v_nav is not null),
    case when v_own then null when not v_found then 'Work' else v_nav end)
  returning id into v_page;
  insert into public.website_sections (tenant_id, page_id, position, type, fields)
  values (p_tenant_id, v_page, 1, 'work', '{"heading": "All work", "show_filter": true}'::jsonb);

  if v_found then
    update public.website_sections w set
      fields = w.fields || '{"limit": 6, "button": {"label": "See all work", "link": "/work"}}'::jsonb,
      nav_label = case when v_own or v_nav is null then w.nav_label end
    where w.id = v_section.id;
  end if;

  if v_own then
    perform private.website_repoint_menu(p_tenant_id, coalesce(v_section.anchor, 'work'), '/work');
  end if;
  return v_page;
end;
$$;

-- ---------------------------------------------------------------------------
-- The snapshot, `_draft` and restore carry §4.7 (replace the menu's; only
-- the §4.7 parts are new)
-- ---------------------------------------------------------------------------

-- With no pages: exactly v1's answer (schema 1), byte for byte. With pages:
-- also `schema` 2, `pages` (home first, then header order; each with its
-- visible, finished sections in order), `labels` (every §4.3 key, null where
-- unset), `site.footer_note`, and `site.intro` / `bio` / `about_photo` copied
-- from home's first hero and about section that the answer carries, and
-- `menu` while the workspace's own menu is on and has an item to show
-- (website_menu_json). A schema-1 answer never has `menu`: the menu's links
-- point at pages, so it needs pages first.
--
-- §4.7, schema 2 only: `piece_categories` (every category, in her order),
-- each piece's `category_ids` (only categories there are), each class
-- extra's `photos` ([{photo, alt}], after `photo`; a class with only more
-- photos is sent too), and the classes and work sections' new fields (from
-- website_section_keys).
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
  v_menu jsonb;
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

  -- The menu (§4.6), schema 2 only; none: the automatic header.
  v_menu := private.website_menu_json(p_tenant_id);
  v_menu := case when v_menu is not null then jsonb_build_object('menu', v_menu)
                 else '{}'::jsonb end;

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
      'pages', v_pages,
      -- §4.7: the categories, each piece's categories, each class's more photos.
      'piece_categories', coalesce((
        select jsonb_agg(
                 jsonb_build_object(
                   'id', c.id,
                   'slug', c.slug,
                   'name', c.name,
                   'description', c.description)
                 order by c.position, c.created_at, c.id)
        from public.website_piece_categories c
        where c.tenant_id = p_tenant_id
      ), '[]'::jsonb),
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
                   'hero', x.hero,
                   'category_ids', coalesce((
                     select jsonb_agg(to_jsonb(i) order by n)
                     from unnest(x.category_ids) with ordinality as u (i, n)
                     where exists (select 1 from public.website_piece_categories c
                                   where c.id = i and c.tenant_id = p_tenant_id)
                   ), '[]'::jsonb))
                 order by x.position, x.created_at, x.id)
        from public.website_pieces x
        where x.tenant_id = p_tenant_id and x.visible
      ), '[]'::jsonb),
      'class_extras', coalesce((
        select jsonb_agg(
                 jsonb_build_object(
                   'service', s.slug,
                   'photo', private.website_photo_json(e.photo_id),
                   'photos', coalesce((
                     select jsonb_agg(jsonb_build_object(
                              'photo', private.website_photo_json((ph ->> 'photo_id')::uuid),
                              'alt', ph -> 'alt') order by n)
                     from jsonb_array_elements(e.photos) with ordinality as a (ph, n)
                   ), '[]'::jsonb),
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
               or private.website_has_text(e.what_to_bring)
               or jsonb_array_length(e.photos) > 0)
      ), '[]'::jsonb))
    || v_menu;
end;
$$;

-- The whole draft kept beside a version under `_draft` (as v2 and the menu:
-- pages and sections, the menu's items and switch), and (§4.7) the work
-- categories (every column as stored, in order), each piece's categories
-- ({piece id: [category ids]}, every piece) and each class's more photos
-- ({service id: [{photo_id, alt}]}, every class extra). The §4.7 keys come
-- whenever `_draft` is kept, so a version without them predates §4.7; with
-- nothing to keep, nothing (as before).
create or replace function private.website_draft_copy(p_tenant_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_copy jsonb;
  v_own boolean;
  v_items jsonb;
  v_categories jsonb;
  v_piece_categories jsonb;
  v_extra_photos jsonb;
begin
  -- The pages and sections, as before.
  v_copy := coalesce((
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
  -- The menu: every item (hidden and unfinished ones too), every column as
  -- stored, items along the top first, and the switch. Kept whenever there
  -- is anything to keep, so a version without them predates the menu.
  v_own := coalesce((select w.own_menu from public.website_text w
                     where w.tenant_id = p_tenant_id), false);
  select jsonb_agg(to_jsonb(m) - 'tenant_id'
                   order by (m.parent_id is not null), coalesce(t.position, m.position),
                            m.position, m.created_at, m.id)
  into v_items
  from public.website_menu_items m
  left join public.website_menu_items t on t.id = m.parent_id
  where m.tenant_id = p_tenant_id;
  -- §4.7: the categories, each piece's categories, each class's more photos.
  select jsonb_agg(to_jsonb(c) - 'tenant_id' order by c.position, c.created_at, c.id)
  into v_categories
  from public.website_piece_categories c
  where c.tenant_id = p_tenant_id;
  select jsonb_object_agg(x.id::text, to_jsonb(x.category_ids))
  into v_piece_categories
  from public.website_pieces x
  where x.tenant_id = p_tenant_id;
  select jsonb_object_agg(e.service_id::text, e.photos)
  into v_extra_photos
  from public.website_class_extras e
  where e.tenant_id = p_tenant_id;
  if v_items is null and not v_own and v_copy = '{}'::jsonb
     and v_categories is null
     and not exists (select 1 from public.website_pieces x
                     where x.tenant_id = p_tenant_id and cardinality(x.category_ids) > 0)
     and not exists (select 1 from public.website_class_extras e
                     where e.tenant_id = p_tenant_id and jsonb_array_length(e.photos) > 0) then
    return v_copy;
  end if;
  return jsonb_build_object('_draft', coalesce(v_copy -> '_draft', '{}'::jsonb)
    || jsonb_build_object('own_menu', v_own, 'menu_items', coalesce(v_items, '[]'::jsonb))
    || jsonb_build_object(
      'piece_categories', coalesce(v_categories, '[]'::jsonb),
      'piece_category_ids', coalesce(v_piece_categories, '{}'::jsonb),
      'class_extra_photos', coalesce(v_extra_photos, '{}'::jsonb)));
end;
$$;

-- As the menu's (text, pieces, class extras, the menu, pages and sections,
-- nothing deleted), and §4.7 (see the comments inside):
--  - With the categories kept in `_draft`: every category comes back exactly,
--    by id (one deleted since comes back); a category the version didn't have
--    is kept, after the version's, on its own address or the first free one
--    like it. A version without them leaves the categories as they are.
--  - Each piece the version brings back gets the categories `_draft` kept for
--    it (only categories there are); without them, a piece keeps its own.
--  - Each class's more photos come back from `_draft`, a class with only
--    photos included; without them, a class keeps its own.
--  - A work section's category that isn't one of the workspace's is taken
--    off (it then shows its usual pieces).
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
  v_item jsonb;
  v_parent uuid;
  v_tops jsonb := '{}';
  v_menu_ids uuid[] := '{}';
  v_own boolean := false;
  v_cat jsonb;
  v_cat_ids uuid[] := '{}';
  v_cat_map jsonb := '{}';
  v_cat_slugs jsonb;
  v_piece_cats jsonb;
  v_extra_photos jsonb;
  v_photos jsonb;
  v_key text;
  v_active boolean;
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

  -- The work categories (§4.7), before the pieces that name them. Every
  -- category parked on an address of its own while the version's are put
  -- back; one the version didn't have is kept after them.
  if jsonb_typeof(v_content #> '{_draft,piece_categories}') = 'array' then
    select coalesce(jsonb_object_agg(w.id::text, w.slug), '{}'::jsonb) into v_cat_slugs
    from public.website_piece_categories w where w.tenant_id = p_tenant_id;
    update public.website_piece_categories w set slug = 'restore-' || w.id::text
    where w.tenant_id = p_tenant_id;
    v_n := 0;
    for v_cat in
      select x from jsonb_array_elements(v_content #> '{_draft,piece_categories}') x
      where jsonb_typeof(x) = 'object'
    loop
      v_n := v_n + 1;
      v_id := null;
      if (v_cat ->> 'id') ~* v_uuid then
        select w.id into v_id from public.website_piece_categories w
        where w.id = (v_cat ->> 'id')::uuid and w.tenant_id = p_tenant_id;
        if v_id is null and not exists (
          select 1 from public.website_piece_categories w where w.id = (v_cat ->> 'id')::uuid) then
          v_id := (v_cat ->> 'id')::uuid;
          insert into public.website_piece_categories (id, tenant_id, position, slug)
          values (v_id, p_tenant_id, v_n, 'restore-' || v_id::text);
        end if;
      end if;
      if v_id is null or v_id = any (v_cat_ids) then
        insert into public.website_piece_categories (tenant_id, position, slug)
        values (p_tenant_id, v_n, 'restore-' || gen_random_uuid()::text)
        returning id into v_id;
      end if;
      update public.website_piece_categories w set
        position = v_n,
        slug = coalesce(v_cat ->> 'slug', 'restore-' || v_id::text),
        name = left(coalesce(v_cat ->> 'name', ''), 40),
        description = left(v_cat ->> 'description', 500)
      where w.id = v_id;
      v_cat_ids := v_cat_ids || v_id;
      v_cat_map := v_cat_map || jsonb_build_object(lower(coalesce(v_cat ->> 'id', '')), v_id);
    end loop;
    for v_keep in
      select w.id from public.website_piece_categories w
      where w.tenant_id = p_tenant_id and not (w.id = any (v_cat_ids))
      order by w.position, w.created_at, w.id
    loop
      v_n := v_n + 1;
      update public.website_piece_categories w set
        position = v_n,
        slug = private.website_free_category_slug(p_tenant_id, v_cat_slugs ->> v_keep.id::text)
      where w.id = v_keep.id;
    end loop;
    perform private.website_category_renumber(p_tenant_id);
  end if;
  v_piece_cats := case when jsonb_typeof(v_content #> '{_draft,piece_category_ids}') = 'object'
                       then v_content #> '{_draft,piece_category_ids}' end;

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
      visible = true,
      -- §4.7: its categories as `_draft` kept them, only ones there are.
      category_ids = case when v_piece_cats is null then w.category_ids
        else coalesce(array(
          select coalesce((v_cat_map ->> lower(c.value))::uuid, (c.value)::uuid)
          from jsonb_array_elements_text(
                 case when jsonb_typeof(v_piece_cats -> lower(coalesce(v_piece ->> 'id', ''))) = 'array'
                      then v_piece_cats -> lower(coalesce(v_piece ->> 'id', ''))
                      else '[]'::jsonb end) with ordinality as c (value, n)
          where c.value ~* v_uuid
            and exists (select 1 from public.website_piece_categories k
                        where k.tenant_id = p_tenant_id
                          and k.id = coalesce((v_cat_map ->> lower(c.value))::uuid, (c.value)::uuid))
          order by c.n), '{}') end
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
  -- §4.7: each class's more photos, by the class's id, from `_draft`. A class
  -- the version had only photos for (a schema-1 answer leaves it out) comes
  -- back with only them; a class it had nothing for has no photos.
  if jsonb_typeof(v_content #> '{_draft,class_extra_photos}') = 'object' then
    v_extra_photos := v_content #> '{_draft,class_extra_photos}';
    for v_key, v_photos in select e.key, e.value from jsonb_each(v_extra_photos) e
    loop
      continue when v_key !~* v_uuid;
      select s.id, s.active into v_service, v_active from public.services s
      where s.tenant_id = p_tenant_id and s.id = v_key::uuid;
      continue when v_service is null;
      v_photos := coalesce((
        select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
                 'photo_id', x ->> 'photo_id',
                 'alt', case when private.website_has_text(x ->> 'alt')
                             then left(x ->> 'alt', 300) end)) order by n)
        from jsonb_array_elements(case when jsonb_typeof(v_photos) = 'array'
                                       then v_photos else '[]'::jsonb end)
             with ordinality as a (x, n)
        where n <= 12 and (x ->> 'photo_id') ~* v_uuid
          and exists (select 1 from public.website_photos p
                      where p.tenant_id = p_tenant_id and p.id = (x ->> 'photo_id')::uuid)),
        '[]'::jsonb);
      if v_active and not (v_service = any (v_services)) then
        continue when jsonb_array_length(v_photos) = 0;
        -- Only photos: the version had no words or main photo for it.
        insert into public.website_class_extras (tenant_id, service_id)
        values (p_tenant_id, v_service)
        on conflict (tenant_id, service_id) do update set
          photo_id = null, summary = '', whats_included = '', what_to_bring = '';
        v_services := v_services || v_service;
      end if;
      update public.website_class_extras e set photos = v_photos
      where e.tenant_id = p_tenant_id and e.service_id = v_service
        and e.photos is distinct from v_photos;
    end loop;
    update public.website_class_extras e set photos = '[]'::jsonb
    where e.tenant_id = p_tenant_id and e.service_id = any (v_services)
      and not (v_extra_photos ? e.service_id::text) and jsonb_array_length(e.photos) > 0;
  end if;
  -- An active class the version had nothing for has nothing now.
  delete from public.website_class_extras e
  using public.services s
  where e.tenant_id = p_tenant_id and s.id = e.service_id and s.active
    and not (e.service_id = any (v_services));

  -- The menu (docs/website-menu.md). Nothing is deleted.
  --  - With the menu kept in `_draft`: every item comes back exactly, by id,
  --    items along the top first, and the switch as it was.
  --  - A version without it (published before the menu) switches the
  --    automatic header back on.
  --  - Either way an item the version didn't have is kept, hidden, at the end
  --    of its level (along the top when its item is now in a submenu).
  if jsonb_typeof(v_content #> '{_draft,menu_items}') = 'array' then
    v_own := coalesce((v_content #>> '{_draft,own_menu}')::boolean, false);
    for v_item in
      select x from jsonb_array_elements(v_content #> '{_draft,menu_items}') with ordinality as a (x, n)
      where jsonb_typeof(x) = 'object'
      order by (x ->> 'parent_id') is not null, n
    loop
      v_id := null;
      if (v_item ->> 'id') ~* v_uuid then
        select w.id into v_id from public.website_menu_items w
        where w.id = (v_item ->> 'id')::uuid and w.tenant_id = p_tenant_id;
        if v_id is null and not exists (
          select 1 from public.website_menu_items w where w.id = (v_item ->> 'id')::uuid) then
          v_id := (v_item ->> 'id')::uuid;
          insert into public.website_menu_items (id, tenant_id, position)
          values (v_id, p_tenant_id, 1);
        end if;
      end if;
      if v_id is null or v_id = any (v_menu_ids) then
        insert into public.website_menu_items (tenant_id, position) values (p_tenant_id, 1)
        returning id into v_id;
      end if;
      -- Only an item along the top (as the version had it) takes a submenu.
      v_parent := case when (v_item ->> 'parent_id') is not null
                       then (v_tops ->> lower(v_item ->> 'parent_id'))::uuid end;
      update public.website_menu_items w set
        parent_id = v_parent,
        position = greatest(1, coalesce((v_item ->> 'position')::int, 1)),
        label = left(coalesce(v_item ->> 'label', ''), 1000),
        link = nullif(v_item ->> 'link', ''),
        hidden = coalesce((v_item ->> 'hidden')::boolean, false)
      where w.id = v_id;
      v_menu_ids := v_menu_ids || v_id;
      if (v_item ->> 'parent_id') is null then
        v_tops := v_tops || jsonb_build_object(lower(coalesce(v_item ->> 'id', '')), v_id);
      end if;
    end loop;
  end if;
  update public.website_menu_items w set hidden = true, position = w.position + 100000
  where w.tenant_id = p_tenant_id and not (w.id = any (v_menu_ids));
  update public.website_menu_items w set parent_id = null
  where w.tenant_id = p_tenant_id and not (w.id = any (v_menu_ids))
    and exists (select 1 from public.website_menu_items x
                where x.id = w.parent_id and x.parent_id is not null);
  perform private.website_menu_renumber(p_tenant_id);
  update public.website_text w set own_menu = v_own
  where w.tenant_id = p_tenant_id and w.own_menu is distinct from v_own;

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

  -- §4.7: a work section's category follows a category put back under
  -- another id, and one that isn't the workspace's is taken off.
  update public.website_sections w set
    fields = jsonb_set(w.fields, '{category_id}', v_cat_map -> lower(w.fields ->> 'category_id'))
  where w.tenant_id = p_tenant_id and w.type = 'work'
    and v_cat_map ? lower(w.fields ->> 'category_id')
    and (v_cat_map ->> lower(w.fields ->> 'category_id')) <> lower(w.fields ->> 'category_id');
  update public.website_sections w set fields = w.fields - 'category_id'
  where w.tenant_id = p_tenant_id and w.fields ? 'category_id'
    and not exists (select 1 from public.website_piece_categories c
                    where c.tenant_id = p_tenant_id
                      and c.id::text = lower(w.fields ->> 'category_id'));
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
    'private.website_category_ok(text, text, text)',
    'private.website_section_keys(text)',
    'private.website_limit_value(jsonb, int, text)',
    'private.website_section_fields(uuid, text, jsonb, jsonb)',
    'private.website_section_finished(text, jsonb)',
    'private.website_section_missing(text, jsonb)',
    'private.website_extra_photos_value(uuid, jsonb)',
    'private.website_category_renumber(uuid)',
    'private.website_free_category_slug(uuid, text)',
    'private.website_shows_filter(jsonb)',
    'private.website_filter_check(uuid, public.website_pages, uuid, boolean)',
    'private.website_repoint_menu(uuid, text, text)',
    'private.website_snapshot(uuid)',
    'private.website_draft_copy(uuid)'
  ]
  loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', fn);
  end loop;
  -- Signed-in people; each checks the caller itself.
  foreach fn in array array[
    'public.website_save_page(uuid, uuid, jsonb)',
    'public.website_save_section(uuid, uuid, uuid, uuid, jsonb)',
    'public.website_duplicate_section(uuid, uuid)',
    'public.website_publish(uuid)',
    'public.website_restore(uuid, int)',
    'public.website_save_class_extra(uuid, uuid, jsonb)',
    'public.website_save_category(uuid, uuid, jsonb)',
    'public.website_delete_category(uuid, uuid)',
    'public.website_order_categories(uuid, uuid[])',
    'public.website_set_piece_categories(uuid, uuid, uuid[])',
    'public.website_duplicate_piece(uuid, uuid)',
    'public.website_give_classes_page(uuid)',
    'public.website_give_work_page(uuid)'
  ]
  loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', fn);
    execute format('grant execute on function %s to authenticated', fn);
  end loop;
end;
$$;
