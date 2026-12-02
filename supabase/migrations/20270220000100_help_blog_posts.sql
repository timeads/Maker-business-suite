-- Help articles on the shop's own blog.
--
-- A business's earlier help desk published its help articles to a blog on
-- its shop (the shop's own site, under /blogs/<handle>/...). The suite now
-- does the same, from the help centre's published articles, on a person's
-- press: an owner or admin presses "Send to your blog" and every article
-- named is queued here once. The worker then, for each:
--   * an article published here: finds its post on the blog (the post it
--     made before, else one at the same address, else ONE with the same
--     title, so posts the earlier app made are updated, never doubled) and
--     updates it, or makes a new one;
--   * an article not published here any more, or deleted: hides its post
--     (never deletes it, so nothing on the shop is lost).
-- Which blog, the author's name and the tags a new post gets are a config
-- (`helpdesk` / `shop_blog`, `lib/helpdesk/help-centre/blog.ts`).
--
-- It is a write to the shop, so it follows the once-only queue the other
-- shop writes use: claim, try once, write down what happened; a claim never
-- finished is marked failed, and only a person's press sends it again
-- (safe, because the worker always looks for the post before making one).
-- Nothing is queued for a shop connected without permission to write blog
-- posts (`write_content`): `private.shop_can_write_content`, the database's
-- twin of `canWriteShopContent` in the app.

create function private.shop_can_write_content(p_tenant_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.connections c
    where c.tenant_id = p_tenant_id and c.provider = 'shopify' and c.status = 'active'
      and 'write_content' = any (c.scopes));
$$;
revoke all on function private.shop_can_write_content(uuid) from public;

create table public.help_blog_posts (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  -- Null once the article is deleted here: the row stays so its post can be hidden.
  article_id uuid references public.manual_articles (id) on delete set null,
  -- The article's title when it last went, for the list once the article is gone.
  title text not null default '' check (char_length(title) <= 160),
  -- show: the post should match the article. hide: it should be hidden.
  want text not null check (want in ('show', 'hide')),
  -- The post on the shop, once found or made.
  shop_article_id text check (shop_article_id is null or char_length(shop_article_id) <= 80),
  shop_handle text check (shop_handle is null or char_length(shop_handle) <= 255),
  blog_handle text check (blog_handle is null or char_length(blog_handle) <= 255),
  -- pending: waiting for the worker. sending: claimed. done: the shop has it.
  -- not_allowed: the shop said this connection may not write blog posts.
  -- failed: see error; sent again only by a person's press.
  status text not null default 'pending'
    check (status in ('pending', 'sending', 'done', 'not_allowed', 'failed')),
  error text check (error is null or char_length(error) <= 500),
  -- What was sent, worked out from the article (`blogFingerprint`), so a
  -- page can say "changed since it went" without asking the shop.
  sent_fingerprint text check (sent_fingerprint is null or char_length(sent_fingerprint) <= 64),
  sent_at timestamptz,
  requested_by uuid references auth.users (id) on delete set null,
  requested_at timestamptz not null default now(),
  claimed_at timestamptz,
  finished_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index help_blog_posts_article_idx on public.help_blog_posts (article_id)
  where article_id is not null;
create index help_blog_posts_tenant_idx on public.help_blog_posts (tenant_id, requested_at desc);
create index help_blog_posts_open_idx on public.help_blog_posts (status, requested_at)
  where status in ('pending', 'sending');

alter table public.help_blog_posts enable row level security;
revoke all on public.help_blog_posts from public, anon, authenticated, service_role;
grant select on public.help_blog_posts to authenticated, service_role;
create policy "members read their help_blog_posts" on public.help_blog_posts
  for select to authenticated
  using (tenant_id in (select private.user_tenant_ids()));
create policy "only people with the tool read it" on public.help_blog_posts as restrictive
  for select to authenticated
  using (tenant_id in (select private.tool_tenant_ids(array['helpdesk']::text[])));
create trigger tool_write_guard before insert or update or delete on public.help_blog_posts
  for each row execute function private.tool_write_guard('helpdesk');

-- "Send to your blog": owners and admins, for the articles named (each
-- published one is sent as it is now; one that isn't published any more is
-- hidden, if it ever went). One already on its way is left to finish.
-- Returns how many were queued.
create function public.send_help_articles_to_blog(p_tenant_id uuid, p_article_ids uuid[])
returns int
language plpgsql security definer set search_path = ''
as $$
declare
  a record;
  v_queued int := 0;
begin
  perform private.require_manager(p_tenant_id);
  perform private.require_tool(p_tenant_id, 'helpdesk');
  if not private.shop_can_write_content(p_tenant_id) then
    raise exception 'Your shop hasn''t given permission to write blog posts' using errcode = '42501';
  end if;
  if coalesce(cardinality(p_article_ids), 0) > 500 then
    raise exception 'Too many articles at once' using errcode = '22023';
  end if;
  for a in
    select m.id, m.title, m.public_state, p.id as post_id, p.status, p.shop_article_id
    from public.manual_articles m
    left join public.help_blog_posts p on p.article_id = m.id
    where m.tenant_id = p_tenant_id and m.id = any (coalesce(p_article_ids, '{}'))
  loop
    continue when a.status = 'sending';
    -- Never on the blog and not published here: nothing to do.
    continue when a.public_state <> 'published' and a.shop_article_id is null;
    if a.post_id is null then
      insert into public.help_blog_posts (tenant_id, article_id, title, want, requested_by)
      values (p_tenant_id, a.id, a.title, 'show', (select auth.uid()));
    else
      update public.help_blog_posts p
      set want = case when a.public_state = 'published' then 'show' else 'hide' end,
          status = 'pending', error = null, title = a.title,
          requested_by = (select auth.uid()), requested_at = now(),
          claimed_at = null, finished_at = null
      where p.id = a.post_id;
    end if;
    v_queued := v_queued + 1;
  end loop;
  return v_queued;
end;
$$;
revoke all on function public.send_help_articles_to_blog(uuid, uuid[]) from public, anon;
grant execute on function public.send_help_articles_to_blog(uuid, uuid[]) to authenticated;

-- A deleted article's post is hidden, not left showing words nobody here can
-- change any more. Only for a shop that may write blog posts; otherwise the
-- row stays as it was and says what went last.
create function private.hide_deleted_article_post()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if private.shop_can_write_content(old.tenant_id) then
    update public.help_blog_posts p
    set want = 'hide', status = 'pending', error = null,
        requested_by = (select auth.uid()), requested_at = now(),
        claimed_at = null, finished_at = null
    where p.article_id = old.id and p.shop_article_id is not null and p.status <> 'sending';
  end if;
  return old;
end;
$$;
revoke all on function private.hide_deleted_article_post() from public;
create trigger manual_articles_hide_blog_post
  before delete on public.manual_articles
  for each row execute function private.hide_deleted_article_post();

-- Hands the worker the posts to send, each once. A claim nobody finished in
-- 15 minutes is marked failed: the person can press again, and the worker
-- finds the post before making one, so nothing is doubled.
create function public.claim_help_blog_posts(p_limit int default 10)
returns table (
  id uuid, tenant_id uuid, article_id uuid, want text,
  shop_article_id text, shop_handle text, blog_handle text, can_write boolean
)
language plpgsql security definer set search_path = ''
as $$
#variable_conflict use_column
begin
  update public.help_blog_posts p
  set status = 'failed', finished_at = now(),
      error = 'We lost touch part-way through. Press "Send to your blog" again: we look for the post first, so it won''t be doubled'
  where p.status = 'sending' and p.claimed_at < now() - interval '15 minutes';

  return query
  with due as (
    select p.id from public.help_blog_posts p
    where p.status = 'pending'
    order by p.requested_at, p.id
    limit greatest(1, least(coalesce(p_limit, 10), 50))
    for update skip locked
  ), taken as (
    update public.help_blog_posts p
    set status = 'sending', claimed_at = now()
    from due where p.id = due.id
    returning p.id, p.tenant_id, p.article_id, p.want, p.shop_article_id, p.shop_handle,
              p.blog_handle
  )
  select taken.id, taken.tenant_id, taken.article_id, taken.want, taken.shop_article_id,
         taken.shop_handle, taken.blog_handle, private.shop_can_write_content(taken.tenant_id)
  from taken;
end;
$$;

-- What happened. The post's id and address are kept whenever the shop gave
-- them (a post found or made stays known even if a later step failed).
create function public.finish_help_blog_post(
  p_id uuid,
  p_outcome text,
  p_error text default null,
  p_shop_article_id text default null,
  p_shop_handle text default null,
  p_blog_handle text default null,
  p_fingerprint text default null,
  p_title text default null
)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if p_outcome is null or p_outcome not in ('done', 'not_allowed', 'failed') then
    raise exception 'Unknown outcome' using errcode = '22023';
  end if;
  update public.help_blog_posts p
  set status = p_outcome, finished_at = now(),
      error = case when p_outcome = 'done' then null else left(p_error, 500) end,
      shop_article_id = coalesce(left(p_shop_article_id, 80), p.shop_article_id),
      shop_handle = coalesce(left(p_shop_handle, 255), p.shop_handle),
      blog_handle = coalesce(left(p_blog_handle, 255), p.blog_handle),
      sent_fingerprint = case when p_outcome = 'done' then left(p_fingerprint, 64)
                              else p.sent_fingerprint end,
      sent_at = case when p_outcome = 'done' then now() else p.sent_at end,
      title = coalesce(left(p_title, 160), p.title)
  where p.id = p_id and p.status = 'sending';
end;
$$;

do $$
declare
  fn text;
begin
  foreach fn in array array[
    'public.claim_help_blog_posts(int)',
    'public.finish_help_blog_post(uuid, text, text, text, text, text, text, text)'
  ]
  loop
    execute format('revoke all on function %s from public, anon, authenticated', fn);
    execute format('grant execute on function %s to service_role', fn);
  end loop;
end;
$$;
