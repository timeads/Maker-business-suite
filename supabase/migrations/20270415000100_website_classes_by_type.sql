-- Website: classes sections by class type (contract §4.8,
-- docs/website-classes-by-type.md). Built on §4.7
-- (20270413000100_website_classes_work.sql); every v2 rule holds.
--
--  - A classes section keeps `class_type_ids`: null (every class, as before)
--    or a list of at most 20 of the workspace's class types (Bookings
--    workshops), by id, each once.
--  - Any number of classes sections on a page (the "one a page" rule of §4.7
--    goes): on save, on show-again, on copy and on publish. Each has its own
--    anchor, refused twice on a page as for every section.
--  - The answer writes the types' CURRENT slugs as `class_types`: both
--    content functions now carry `class_type_slugs`, the workspace's class
--    types id → slug read when asked, so a version published before a
--    rename still comes out right. A type deleted since is left out
--    (src/lib/website/content.ts).
--
-- Replaced in place, changing only the §4.8 parts: website_section_keys,
-- website_section_fields, website_save_section, website_duplicate_section,
-- website_publish, website_published_content, website_draft_content.
-- Grants as before; one new private function, revoked from everyone.

-- The fields each kind keeps: §4.7's, and the classes section's class types.
create or replace function private.website_section_keys(p_type text)
returns text[]
language sql immutable set search_path = ''
as $$
  select case p_type
    when 'hero' then array['heading', 'body', 'button', 'piece_id', 'photo_id', 'alt', 'caption']
    when 'classes' then array['heading', 'empty_text', 'layout', 'limit', 'button', 'class_type_ids']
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

-- THE rule for a section's fields, as §4.7's, with §4.8's `class_type_ids`
-- on a classes section: null (every class) or a list of at most 20 of the
-- workspace's class types (Bookings workshops), each once.
--
-- p_old, when given, is what the section keeps now: a field handed back
-- exactly as it is kept isn't checked again, and a piece or class type
-- already in the section's list isn't looked for again either.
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
      when 'class_type_ids' then
        -- §4.8: the class types a classes section shows, by id (null: every
        -- class). At most 20, each once, each a class type of the workspace;
        -- one already in the section's list isn't looked for again (a type
        -- deleted since is simply left out of every answer).
        if jsonb_typeof(v_value) = 'null' then
          v_value := null;
        elsif jsonb_typeof(v_value) <> 'array' then
          raise exception 'The class types of the % section should be a list', v_kind
            using errcode = '22023';
        elsif jsonb_array_length(v_value) > 20 then
          raise exception 'The % section can show at most 20 class types', v_kind
            using errcode = '22023';
        else
          v_list := '[]'::jsonb;
          for v_item in select x from jsonb_array_elements(v_value) x
          loop
            if jsonb_typeof(v_item) <> 'string' then
              raise exception 'That class type isn''t one we know' using errcode = '22023';
            end if;
            v_item := private.website_uuid_value(v_item, 'That class type');
            if v_item is null then
              raise exception 'That class type isn''t one we know' using errcode = '22023';
            end if;
            if v_list @> jsonb_build_array(v_item) then
              raise exception 'The % section names a class type twice', v_kind using errcode = '22023';
            end if;
            if not coalesce(jsonb_typeof(p_old -> 'class_type_ids') = 'array'
                            and p_old -> 'class_type_ids' @> jsonb_build_array(v_item), false)
               and not exists (
                 select 1 from public.services x
                 where x.tenant_id = p_tenant and x.kind = 'workshop'
                   and x.id = (v_item #>> '{}')::uuid) then
              raise exception 'We couldn''t find one of the class types in the % section among yours: pick it again',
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


-- As §4.7's, less the one-classes-section-a-page rule (§4.8): a page may
-- have any number of classes sections, each with its own anchor (refused
-- twice on a page by website_anchor_check, as for every section).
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
    -- One newsletter section a site. Classes sections: any number (§4.8),
    -- each with its own anchor (website_anchor_check, below).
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
  -- second opening section on the page, a second newsletter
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


-- As §4.7's; a classes section can be copied now (§4.8): the copy gets the
-- first free "classes-<n>" anchor, as any kind with an anchor of its own.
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


-- As §4.7's, less the refusal of two classes sections shown on one page
-- (§4.8). Two sections answering to one anchor were already refused on save.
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
-- The answer: class types' slugs as they are now (§4.8)
-- ---------------------------------------------------------------------------

-- Every class type (workshop) of the workspace, id → its slug now. Read each
-- time the content is asked for, never kept in a version, so a section's
-- types always come out under their current slugs.
create function private.website_class_type_slugs(p_tenant_id uuid)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select coalesce(jsonb_object_agg(s.id::text, s.slug), '{}'::jsonb)
  from public.services s
  where s.tenant_id = p_tenant_id and s.kind = 'workshop';
$$;

-- The latest published version, or null; with the class types' slugs now.
create or replace function public.website_published_content(p_tenant_id uuid)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object('version', v.version, 'published_at', v.published_at,
                            'content', private.website_public_version(v.content),
                            'class_type_slugs', private.website_class_type_slugs(p_tenant_id))
  from public.website_versions v
  where v.tenant_id = p_tenant_id
  order by v.version desc
  limit 1;
$$;

-- The draft, for a build that carries the right token's hash; else null.
-- As before, with the class types' slugs now.
create or replace function public.website_draft_content(p_tenant_id uuid, p_token_hash text)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object('version', s.published_version, 'draft_revision', s.draft_revision,
                            'published_at', (select v.published_at from public.website_versions v
                                             where v.tenant_id = s.tenant_id
                                             order by v.version desc limit 1),
                            'content', private.website_snapshot(s.tenant_id),
                            'class_type_slugs', private.website_class_type_slugs(s.tenant_id))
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
    'private.website_section_keys(text)',
    'private.website_section_fields(uuid, text, jsonb, jsonb)',
    'private.website_class_type_slugs(uuid)'
  ]
  loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', fn);
  end loop;
  -- Signed-in people; each checks the caller itself.
  foreach fn in array array[
    'public.website_save_section(uuid, uuid, uuid, uuid, jsonb)',
    'public.website_duplicate_section(uuid, uuid)',
    'public.website_publish(uuid)'
  ]
  loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', fn);
    execute format('grant execute on function %s to authenticated', fn);
  end loop;
  -- The site's answers: the service role only, as before.
  foreach fn in array array[
    'public.website_published_content(uuid)',
    'public.website_draft_content(uuid, text)'
  ]
  loop
    execute format('revoke all on function %s from public, anon, authenticated', fn);
    execute format('grant execute on function %s to service_role', fn);
  end loop;
end;
$$;
