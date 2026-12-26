-- Website: the header menu she arranges herself (docs/website-menu.md, the
-- site's DATA_CONTRACT §4.6). Menu items (`website_menu_items`) are draft
-- content like pages and sections: two levels (items along the top and their
-- submenu items), and a switch (`website_text.own_menu`) that says whether
-- the header is hers or the automatic one of §4.2. Both go into the snapshot
-- (`menu`, only shown, finished items, only while the switch is on) and into
-- `_draft`, so a restore brings them back and never deletes one.
--
-- One rule for an item (`private.website_menu_item_ok`), whose TypeScript twin
-- is `menuItemProblem` in src/lib/website/menu.ts (held equal, words included,
-- by tests/db/website-menu-twin.test.ts over tests/fixtures/website-menu-cases.json).
-- The limits (8 along the top, 10 under one item, 40 in all, hidden ones
-- counted) are `private.website_menu_counts_ok`, checked under the site row's
-- lock when an item is added or moved to another level; showing a hidden item
-- again is held to them over the shown items only
-- (`private.website_menu_shown_ok`), so a menu a restore left over them can
-- still be renamed, relinked, hidden and shown. The answer's `menu`
-- (`private.website_menu_json`) has its twin in `publicMenu`, held equal by
-- the same test over tests/fixtures/website-menu-answer-cases.json.
--
-- Same rules as v1 and v2: tenant_id, RLS, the members' policy, the tool's
-- RESTRICTIVE policy and write guard, no client insert, update or delete,
-- every change bumping the draft revision.

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

alter table public.website_text
  add column own_menu boolean not null default false;

create table public.website_menu_items (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  -- Null along the top; else an item along the top of the same workspace
  -- (two levels only: the checked functions and the restore hold that).
  parent_id uuid,
  position int not null check (position >= 1),
  -- May be blank in the draft (the item is then left out of every answer).
  -- Kept as typed; at most 30 characters once its outer blanks are off
  -- (website_menu_item_ok), so the cap here is only a backstop.
  label text not null default '' check (char_length(label) <= 1000),
  -- Null only along the top (an item that only opens its submenu).
  link text check (link is null or char_length(link) <= 500),
  hidden boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- For the same-workspace foreign key below.
  unique (tenant_id, id),
  check (parent_id is null or parent_id <> id),
  foreign key (tenant_id, parent_id) references public.website_menu_items (tenant_id, id)
    on delete cascade
);
create index website_menu_items_order on public.website_menu_items (tenant_id, parent_id, position);

alter table public.website_menu_items enable row level security;
create policy "members read their website" on public.website_menu_items
  for select to authenticated
  using (tenant_id in (select private.user_tenant_ids()));
create policy "only people with the tool read it" on public.website_menu_items as restrictive
  for select to authenticated
  using (tenant_id in (select private.tool_tenant_ids(array['website']::text[])));
create trigger tool_write_guard before insert or update or delete on public.website_menu_items
  for each row execute function private.tool_write_guard('website');
revoke all on public.website_menu_items from public, anon, authenticated, service_role;
grant all on public.website_menu_items to service_role;
grant select on public.website_menu_items to authenticated;
create trigger touch_updated_at before update on public.website_menu_items
  for each row execute function private.touch_updated_at();
create trigger website_draft_revision after insert or update or delete on public.website_menu_items
  for each row execute function private.website_bump_revision();

-- ---------------------------------------------------------------------------
-- The rules (pure, no caller checks)
-- ---------------------------------------------------------------------------

-- THE rule for one menu item: null when it may be saved, else the refusal's
-- words. p_parent_is_top is true for an item along the top (its parent is
-- the top of the menu), false for a submenu item.
--  - A name over 30 characters (Unicode code points, counted once its outer
--    blanks are off: website_trim) is refused. A blank name is not: the item
--    is unfinished, kept in the draft and left out of every answer.
--  - An empty link ('') is no link (null).
--  - A link must follow the Button link rule (website_link_ok); #<anchor>
--    is home's section, the same as /#<anchor>.
--  - A submenu item needs a link; an item along the top may have none (it
--    only opens its submenu, and is left out while that has nothing shown).
create function private.website_menu_item_ok(p_parent_is_top boolean, p_label text, p_link text)
returns text
language plpgsql immutable set search_path = ''
as $$
begin
  if char_length(private.website_trim(p_label)) > 30 then
    return 'A menu label can be up to 30 characters.';
  end if;
  if p_link is null or p_link = '' then
    if not coalesce(p_parent_is_top, false) then
      return 'An item in a submenu needs a link.';
    end if;
    return null;
  end if;
  if not private.website_link_ok(p_link) then
    return 'That link won''t work on your site. Use a page of your site (like /press), a part of a page (like /#classes), an https:// address or a mailto: email address.';
  end if;
  return null;
end;
$$;

-- Positions 1..N in the order they stand, along the top and under each item.
create function private.website_menu_renumber(p_tenant_id uuid)
returns void
language sql security definer set search_path = ''
as $$
  update public.website_menu_items w set position = o.n
  from (
    select x.id,
           row_number() over (partition by x.parent_id
                              order by x.position, x.created_at, x.id)::int as n
    from public.website_menu_items x where x.tenant_id = p_tenant_id
  ) o
  where w.id = o.id and w.position <> o.n;
$$;

-- The limits, after an item is added or moved to another level, under the
-- site row's lock: at most 8 items along the top, 10 under one item and 40 in
-- all. Hidden items count, so what is shown can never pass them. The words
-- are MENU_WORDS.top / perParent / total in src/lib/website/menu.ts.
create function private.website_menu_counts_ok(p_tenant_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.website_lock(p_tenant_id);
  if (select count(*) from public.website_menu_items m
      where m.tenant_id = p_tenant_id and m.parent_id is null) > 8 then
    raise exception 'Your menu can have up to 8 items along the top, hidden ones counted.'
      using errcode = '22023';
  end if;
  if exists (select 1 from public.website_menu_items m
             where m.tenant_id = p_tenant_id and m.parent_id is not null
             group by m.parent_id having count(*) > 10) then
    raise exception 'A submenu can have up to 10 items, hidden ones counted.'
      using errcode = '22023';
  end if;
  if (select count(*) from public.website_menu_items m where m.tenant_id = p_tenant_id) > 40 then
    raise exception 'Your menu can have up to 40 items in all, hidden ones counted.'
      using errcode = '22023';
  end if;
end;
$$;

-- The limits over the items not hidden, after a hidden item is shown again
-- (a restore can leave more items than the limits, the extra ones hidden):
-- refused only when the shown ones would pass them. The words are
-- MENU_WORDS.shownTop / shownPerParent / shownTotal.
create function private.website_menu_shown_ok(p_tenant_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.website_lock(p_tenant_id);
  if (select count(*) from public.website_menu_items m
      where m.tenant_id = p_tenant_id and m.parent_id is null and not m.hidden) > 8 then
    raise exception 'Your menu can show up to 8 items along the top. Hide or delete one first.'
      using errcode = '22023';
  end if;
  if exists (select 1 from public.website_menu_items m
             where m.tenant_id = p_tenant_id and m.parent_id is not null and not m.hidden
             group by m.parent_id having count(*) > 10) then
    raise exception 'A submenu can show up to 10 items. Hide or delete one first.'
      using errcode = '22023';
  end if;
  if (select count(*) from public.website_menu_items m
      where m.tenant_id = p_tenant_id and not m.hidden) > 40 then
    raise exception 'Your menu can show up to 40 items in all. Hide or delete one first.'
      using errcode = '22023';
  end if;
end;
$$;

-- The menu as the answer carries it (§4.6), or null for the automatic
-- header: only while own_menu is on and at least one item survives. The twin
-- of `publicMenu` in src/lib/website/menu.ts, step for step (held equal by
-- tests/db/website-menu-twin.test.ts over
-- tests/fixtures/website-menu-answer-cases.json). Items along the top in
-- order, each with `children` (always an array) of its shown, finished
-- submenu items in order. Left out: hidden items, items with a blank name
-- (website_has_text) or one over 30 characters, links outside the Button
-- rule, submenu items without a link, the children of an item left out, and
-- an item along the top with no link and no child left. Within the limits:
-- at most 8 along the top, 10 under one and 40 in all, the first ones in
-- order kept. Names are sent without their outer blanks.
create function private.website_menu_json(p_tenant_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_top record;
  v_children jsonb;
  v_link text;
  v_menu jsonb := '[]'::jsonb;
  v_used int := 0;
  v_room int;
begin
  if not coalesce((select w.own_menu from public.website_text w
                   where w.tenant_id = p_tenant_id), false) then
    return null;
  end if;
  for v_top in
    select m.id, m.label, m.link, m.hidden from public.website_menu_items m
    where m.tenant_id = p_tenant_id and m.parent_id is null
    order by m.position, m.created_at, m.id
  loop
    exit when jsonb_array_length(v_menu) >= 8 or v_used >= 40;
    v_link := nullif(v_top.link, '');
    continue when v_top.hidden or not private.website_has_text(v_top.label)
               or char_length(private.website_trim(v_top.label)) > 30;
    continue when v_link is not null and not private.website_link_ok(v_link);
    v_room := least(10, 40 - v_used - 1);
    select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'label', c.label, 'link', c.link)
                              order by c.n), '[]'::jsonb)
    into v_children
    from (
      select x.id, private.website_trim(x.label) as label, x.link,
             row_number() over (order by x.position, x.created_at, x.id) as n
      from public.website_menu_items x
      where x.tenant_id = p_tenant_id and x.parent_id = v_top.id and not x.hidden
        and private.website_has_text(x.label)
        and char_length(private.website_trim(x.label)) <= 30
        and nullif(x.link, '') is not null and private.website_link_ok(x.link)
    ) c
    where c.n <= v_room;
    continue when v_link is null and jsonb_array_length(v_children) = 0;
    v_menu := v_menu || jsonb_build_array(jsonb_build_object(
      'id', v_top.id,
      'label', private.website_trim(v_top.label),
      'link', v_link,
      'children', v_children));
    v_used := v_used + 1 + jsonb_array_length(v_children);
  end loop;
  return case when jsonb_array_length(v_menu) > 0 then v_menu end;
end;
$$;

-- ---------------------------------------------------------------------------
-- The menu (the team, with the tool)
-- ---------------------------------------------------------------------------

-- "Arrange it myself": copies today's automatic header (§4.2) into items,
-- only when there are none yet: home's shown, finished sections with a menu
-- name and an anchor (their own, else their kind's), in page order, linking
-- to /#<anchor>, then the other pages in the menu, in order, linking to
-- /<address>, named by their menu name, else their title, else a name made
-- from the address ("press-kit": "Press kit"). Names are trimmed and cut to
-- 30 characters (code points); at most 8 are copied (the limit along the
-- top). Its TypeScript twin is `automaticMenu` in src/lib/website/menu.ts. Then the menu is switched on. With items
-- already there it only switches the menu on, so earlier items come back.
create function public.website_start_menu(p_tenant_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.require_tool(p_tenant_id, 'website');
  perform private.website_lock(p_tenant_id);
  if not exists (select 1 from public.website_menu_items m where m.tenant_id = p_tenant_id) then
    insert into public.website_menu_items (tenant_id, position, label, link)
    select p_tenant_id, a.n, private.website_trim(left(private.website_trim(a.label), 30)), a.link
    from (
      select row_number() over (order by h.grp, h.p1, h.p2, h.p3, h.id)::int as n, h.label, h.link
      from (
        select 1 as grp, s.position as p1, s.created_at as p2, null::int as p3, s.id,
               s.nav_label as label,
               '/#' || coalesce(s.anchor, private.website_default_anchor(s.type)) as link
        from public.website_sections s
        join public.website_pages p on p.id = s.page_id and p.tenant_id = s.tenant_id
        where s.tenant_id = p_tenant_id and p.slug = '' and not s.hidden
          and private.website_has_text(s.nav_label)
          and coalesce(s.anchor, private.website_default_anchor(s.type)) is not null
          and private.website_section_finished(s.type, s.fields)
        union all
        select 2, p.position, p.created_at, null, p.id,
               case when private.website_has_text(p.nav_label) then p.nav_label
                    when private.website_has_text(p.title) then p.title
                    else upper(left(replace(p.slug, '-', ' '), 1))
                         || substr(replace(p.slug, '-', ' '), 2) end,
               '/' || p.slug
        from public.website_pages p
        where p.tenant_id = p_tenant_id and p.slug <> '' and p.in_nav
      ) h
    ) a
    where a.n <= 8;
  end if;
  insert into public.website_text (tenant_id) values (p_tenant_id)
  on conflict (tenant_id) do nothing;
  update public.website_text w set own_menu = true
  where w.tenant_id = p_tenant_id and not w.own_menu;
end;
$$;

-- On: the header is the workspace's own menu. Off ("Go back to the automatic
-- header"): the items are kept.
create function public.website_set_own_menu(p_tenant_id uuid, p_on boolean)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.require_tool(p_tenant_id, 'website');
  if p_on is null then
    raise exception 'Say whether the header uses your own menu' using errcode = '22023';
  end if;
  perform private.website_lock(p_tenant_id);
  insert into public.website_text (tenant_id) values (p_tenant_id)
  on conflict (tenant_id) do nothing;
  update public.website_text w set own_menu = p_on
  where w.tenant_id = p_tenant_id and w.own_menu is distinct from p_on;
end;
$$;

-- Adds an item (p_id null) at the end of its level, or changes one: only the
-- keys of p_item given change (parent_id, label, link, hidden). A new
-- parent_id moves it: null to the end of the top, an item along the top to
-- the end of that item's submenu. An item with a submenu can't go inside
-- another. The whole item is then checked (website_menu_item_ok); an item
-- added or moved to another level is held to the limits
-- (website_menu_counts_ok), one shown again to them over the shown items
-- (website_menu_shown_ok), and nothing else is.
create function public.website_save_menu_item(p_tenant_id uuid, p_id uuid, p_item jsonb)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  p jsonb := p_item;
  v_item public.website_menu_items;
  v_id uuid := p_id;
  v_parent uuid;
  v_label text;
  v_link text;
  v_hidden boolean;
  v_moved boolean := false;
  v_problem text;
begin
  perform private.require_tool(p_tenant_id, 'website');
  perform private.website_known_keys(p, array['parent_id', 'label', 'link', 'hidden']);
  perform private.website_lock(p_tenant_id);

  if v_id is not null then
    select * into v_item from public.website_menu_items m
    where m.id = v_id and m.tenant_id = p_tenant_id;
    if not found then
      raise exception 'We couldn''t find that menu item' using errcode = 'P0002';
    end if;
  end if;
  v_parent := v_item.parent_id;
  v_label := coalesce(v_item.label, '');
  v_link := v_item.link;
  v_hidden := coalesce(v_item.hidden, false);

  if p ? 'parent_id' then
    v_parent := (private.website_uuid_value(p -> 'parent_id', 'The item it goes under') #>> '{}')::uuid;
    if v_parent is not null then
      if v_parent = v_id then
        raise exception 'An item can''t go under itself' using errcode = '22023';
      end if;
      if not exists (select 1 from public.website_menu_items m
                     where m.id = v_parent and m.tenant_id = p_tenant_id) then
        raise exception 'We couldn''t find the item to put it under' using errcode = 'P0002';
      end if;
      if exists (select 1 from public.website_menu_items m
                 where m.id = v_parent and m.parent_id is not null) then
        raise exception 'A submenu can''t have a submenu of its own: put it under an item along the top'
          using errcode = '22023';
      end if;
      if v_id is not null and exists (
        select 1 from public.website_menu_items m where m.parent_id = v_id) then
        raise exception 'This item has a submenu, so it can''t go inside another: move the items under it first'
          using errcode = '22023';
      end if;
    end if;
  end if;
  -- Added, or moved to another level: held to the limits after the change.
  v_moved := v_id is null or v_parent is distinct from v_item.parent_id;
  if p ? 'label' then
    v_label := private.website_words(p -> 'label', 1000, 'The menu item''s name');
  end if;
  if p ? 'link' then
    v_link := nullif(private.website_words(p -> 'link', 1000, 'The menu item''s link'), '');
  end if;
  if p ? 'hidden' then
    v_hidden := private.website_bool(p -> 'hidden', 'Hide this item');
  end if;

  v_problem := private.website_menu_item_ok(v_parent is null, v_label, v_link);
  if v_problem is not null then
    raise exception '%', v_problem using errcode = '22023';
  end if;

  if v_id is null then
    insert into public.website_menu_items (tenant_id, parent_id, position, label, link, hidden)
    values (
      p_tenant_id, v_parent,
      coalesce((select max(m.position) from public.website_menu_items m
                where m.tenant_id = p_tenant_id and m.parent_id is not distinct from v_parent), 0) + 1,
      v_label, v_link, v_hidden)
    returning id into v_id;
  else
    update public.website_menu_items m set
      parent_id = v_parent,
      position = case when v_moved
        then coalesce((select max(x.position) from public.website_menu_items x
                       where x.tenant_id = p_tenant_id
                         and x.parent_id is not distinct from v_parent), 0) + 1
        else m.position end,
      label = v_label,
      link = v_link,
      hidden = v_hidden
    where m.id = v_id;
    if v_moved then
      perform private.website_menu_renumber(p_tenant_id);
    end if;
  end if;
  -- Only an item added or moved is held to the limits over every item,
  -- hidden ones counted; a hidden one shown again, over the shown ones. A
  -- name, a link or hiding never is, so a menu a restore left over the
  -- limits can still be worked on.
  if v_moved then
    perform private.website_menu_counts_ok(p_tenant_id);
  elsif coalesce(v_item.hidden, false) and not v_hidden then
    perform private.website_menu_shown_ok(p_tenant_id);
  end if;
  return v_id;
end;
$$;

-- Deletes an item; its submenu goes with it (the editor asks first).
create function public.website_delete_menu_item(p_tenant_id uuid, p_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.require_tool(p_tenant_id, 'website');
  perform private.website_lock(p_tenant_id);
  delete from public.website_menu_items m where m.id = p_id and m.tenant_id = p_tenant_id;
  if not found then
    raise exception 'We couldn''t find that menu item' using errcode = 'P0002';
  end if;
  perform private.website_menu_renumber(p_tenant_id);
end;
$$;

-- One level in a new order: along the top (p_parent_id null) or under one
-- item. Exactly the items at that level, each once.
create function public.website_order_menu(p_tenant_id uuid, p_parent_id uuid, p_ids uuid[])
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.require_tool(p_tenant_id, 'website');
  perform private.website_lock(p_tenant_id);
  if p_parent_id is not null and not exists (
    select 1 from public.website_menu_items m where m.id = p_parent_id and m.tenant_id = p_tenant_id)
  then
    raise exception 'We couldn''t find that menu item' using errcode = 'P0002';
  end if;
  if p_ids is null
     or cardinality(p_ids) <> (select count(distinct i) from unnest(p_ids) i)
     or exists (select 1 from unnest(p_ids) i where i is null)
     or (select count(*) from public.website_menu_items m
         where m.tenant_id = p_tenant_id and m.parent_id is not distinct from p_parent_id)
        <> cardinality(p_ids)
     or exists (
       select 1 from unnest(p_ids) i
       where not exists (
         select 1 from public.website_menu_items m
         where m.id = i and m.tenant_id = p_tenant_id
           and m.parent_id is not distinct from p_parent_id))
  then
    raise exception 'The menu has changed: reload the page and try again' using errcode = '22023';
  end if;
  update public.website_menu_items m set position = o.n::int
  from unnest(p_ids) with ordinality as o (id, n)
  where m.id = o.id and m.tenant_id = p_tenant_id and m.position <> o.n;
end;
$$;

-- ---------------------------------------------------------------------------
-- The snapshot, `_draft` and restore carry the menu (replace v2's; only the
-- menu's parts are new)
-- ---------------------------------------------------------------------------

-- With no pages: exactly v1's answer (schema 1). With pages: also `schema`
-- 2, `pages` (home first, then header order; each with its visible,
-- finished sections in order), `labels` (every §4.3 key, null where unset),
-- `site.footer_note`, and `site.intro` / `bio` / `about_photo` copied from
-- home's first hero and about section that the answer carries, and `menu`
-- while the workspace's own menu is on and has an item to show
-- (website_menu_json). A schema-1 answer never has `menu`: the menu's links
-- point at pages, so it needs pages first.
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
      'pages', v_pages)
    || v_menu;
end;
$$;

-- The whole draft kept beside a version under `_draft` (as v2: pages and
-- sections), now with the menu's items and switch.
create or replace function private.website_draft_copy(p_tenant_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_copy jsonb;
  v_own boolean;
  v_items jsonb;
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
  if v_items is null and not v_own and v_copy = '{}'::jsonb then
    return v_copy;
  end if;
  return jsonb_build_object('_draft', coalesce(v_copy -> '_draft', '{}'::jsonb)
    || jsonb_build_object('own_menu', v_own, 'menu_items', coalesce(v_items, '[]'::jsonb)));
end;
$$;

-- As v2 (text, pieces, class extras, pages and sections, nothing deleted),
-- and the menu: see the comment inside.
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
    'private.website_menu_item_ok(boolean, text, text)',
    'private.website_menu_renumber(uuid)',
    'private.website_menu_counts_ok(uuid)',
    'private.website_menu_shown_ok(uuid)',
    'private.website_menu_json(uuid)',
    'private.website_snapshot(uuid)',
    'private.website_draft_copy(uuid)'
  ]
  loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', fn);
  end loop;
  -- Signed-in people; each checks the caller itself.
  foreach fn in array array[
    'public.website_start_menu(uuid)',
    'public.website_set_own_menu(uuid, boolean)',
    'public.website_save_menu_item(uuid, uuid, jsonb)',
    'public.website_delete_menu_item(uuid, uuid)',
    'public.website_order_menu(uuid, uuid, uuid[])',
    'public.website_restore(uuid, int)'
  ]
  loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', fn);
    execute format('grant execute on function %s to authenticated', fn);
  end loop;
end;
$$;
