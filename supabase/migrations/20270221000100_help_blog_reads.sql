-- Reading the shop's blogs, to compare them with the help centre.
--
-- A business's earlier help desk published its articles to several blogs on
-- its shop, and the articles that came across from it brought their words
-- only: not which post each one was, not its pictures or tables. Before
-- anything is sent, a person needs to see what is already on the shop.
--
-- On an owner's or admin's press ("Read your blog"), the worker reads every
-- post of every blog on the shop (read-only) and files a copy here. The
-- comparison is worked out on read (`lib/helpdesk/help-centre/blog-compare.ts`)
-- and the sender uses the copy to find an article's post on any blog, so a
-- post on an older blog is updated where it is, never doubled on another.
-- Nothing here writes to the shop.

create function private.shop_can_read_content(p_tenant_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.connections c
    where c.tenant_id = p_tenant_id and c.provider = 'shopify' and c.status = 'active'
      and ('read_content' = any (c.scopes) or 'write_content' = any (c.scopes)));
$$;
revoke all on function private.shop_can_read_content(uuid) from public;

create table public.help_blog_reads (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  -- pending: waiting for the worker. reading: claimed. done / failed: finished.
  status text not null default 'pending'
    check (status in ('pending', 'reading', 'done', 'failed')),
  error text check (error is null or char_length(error) <= 500),
  blogs int check (blogs is null or blogs >= 0),
  posts int check (posts is null or posts >= 0),
  requested_by uuid references auth.users (id) on delete set null,
  requested_at timestamptz not null default now(),
  claimed_at timestamptz,
  finished_at timestamptz
);
create unique index help_blog_reads_open_idx on public.help_blog_reads (tenant_id)
  where status in ('pending', 'reading');
create index help_blog_reads_tenant_idx on public.help_blog_reads (tenant_id, requested_at desc);

create table public.help_blog_shop_posts (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  read_id uuid not null references public.help_blog_reads (id) on delete cascade,
  blog_handle text not null check (char_length(blog_handle) <= 255),
  blog_title text not null default '' check (char_length(blog_title) <= 255),
  shop_article_id text not null check (char_length(shop_article_id) <= 80),
  handle text not null check (char_length(handle) <= 255),
  title text not null default '' check (char_length(title) <= 255),
  body_html text not null default '' check (char_length(body_html) <= 500000),
  summary_html text not null default '' check (char_length(summary_html) <= 20000),
  tags text[] not null default '{}',
  published boolean not null default true,
  shop_updated_at timestamptz,
  read_at timestamptz not null default now(),
  unique (tenant_id, shop_article_id)
);
create index help_blog_shop_posts_read_idx on public.help_blog_shop_posts (read_id);

alter table public.help_blog_reads enable row level security;
alter table public.help_blog_shop_posts enable row level security;
revoke all on public.help_blog_reads from public, anon, authenticated, service_role;
revoke all on public.help_blog_shop_posts from public, anon, authenticated, service_role;
grant select on public.help_blog_reads to authenticated, service_role;
grant select on public.help_blog_shop_posts to authenticated, service_role;

create policy "members read their help_blog_reads" on public.help_blog_reads
  for select to authenticated
  using (tenant_id in (select private.user_tenant_ids()));
create policy "only people with the tool read it" on public.help_blog_reads as restrictive
  for select to authenticated
  using (tenant_id in (select private.tool_tenant_ids(array['helpdesk']::text[])));
create trigger tool_write_guard before insert or update or delete on public.help_blog_reads
  for each row execute function private.tool_write_guard('helpdesk');

create policy "members read their help_blog_shop_posts" on public.help_blog_shop_posts
  for select to authenticated
  using (tenant_id in (select private.user_tenant_ids()));
create policy "only people with the tool read it" on public.help_blog_shop_posts as restrictive
  for select to authenticated
  using (tenant_id in (select private.tool_tenant_ids(array['helpdesk']::text[])));
create trigger tool_write_guard before insert or update or delete on public.help_blog_shop_posts
  for each row execute function private.tool_write_guard('helpdesk');

-- "Read your blog": owners and admins. One read at a time; pressing again
-- while one is waiting gives that one.
create function public.request_help_blog_read(p_tenant_id uuid)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_id uuid;
begin
  perform private.require_manager(p_tenant_id);
  perform private.require_tool(p_tenant_id, 'helpdesk');
  if not private.shop_can_read_content(p_tenant_id) then
    raise exception 'Your shop hasn''t given permission to read blog posts' using errcode = '42501';
  end if;
  select r.id into v_id from public.help_blog_reads r
  where r.tenant_id = p_tenant_id and r.status in ('pending', 'reading');
  if v_id is not null then
    return v_id;
  end if;
  insert into public.help_blog_reads (tenant_id, requested_by)
  values (p_tenant_id, (select auth.uid()))
  returning id into v_id;
  return v_id;
end;
$$;
revoke all on function public.request_help_blog_read(uuid) from public, anon;
grant execute on function public.request_help_blog_read(uuid) to authenticated;

-- The worker's claim. A read never finished is failed, not run again.
create function public.claim_help_blog_reads(p_limit int)
returns table (id uuid, tenant_id uuid)
language plpgsql security definer set search_path = ''
as $$
begin
  update public.help_blog_reads r
  set status = 'failed', finished_at = now(),
      error = 'We lost touch part-way through. Press "Read your blog" again.'
  where r.status = 'reading' and r.claimed_at < now() - interval '15 minutes';

  return query
  update public.help_blog_reads r
  set status = 'reading', claimed_at = now()
  where r.id in (
    select p.id from public.help_blog_reads p
    where p.status = 'pending'
    order by p.requested_at
    limit greatest(1, least(coalesce(p_limit, 1), 10))
    for update skip locked)
  returning r.id, r.tenant_id;
end;
$$;
revoke all on function public.claim_help_blog_reads(int) from public, anon, authenticated;
grant execute on function public.claim_help_blog_reads(int) to service_role;

-- What the shop said, a page at a time, while the read is claimed. Keyed by
-- the shop's post id.
create function public.file_help_blog_shop_posts(p_read_id uuid, p_posts jsonb)
returns int
language plpgsql security definer set search_path = ''
as $$
declare
  v_tenant uuid;
  v_count int;
begin
  select r.tenant_id into v_tenant from public.help_blog_reads r
  where r.id = p_read_id and r.status = 'reading';
  if v_tenant is null then
    return 0;
  end if;
  if jsonb_typeof(p_posts) <> 'array' or jsonb_array_length(p_posts) > 250 then
    raise exception 'A page of posts is a list of at most 250' using errcode = '22023';
  end if;
  insert into public.help_blog_shop_posts as s (
    tenant_id, read_id, blog_handle, blog_title, shop_article_id, handle, title,
    body_html, summary_html, tags, published, shop_updated_at, read_at)
  select v_tenant, p_read_id,
         left(coalesce(p ->> 'blog_handle', ''), 255),
         left(coalesce(p ->> 'blog_title', ''), 255),
         p ->> 'id',
         left(coalesce(p ->> 'handle', ''), 255),
         left(coalesce(p ->> 'title', ''), 255),
         left(coalesce(p ->> 'body', ''), 500000),
         left(coalesce(p ->> 'summary', ''), 20000),
         coalesce(array(select left(t, 255) from jsonb_array_elements_text(
           case when jsonb_typeof(p -> 'tags') = 'array' then p -> 'tags' else '[]'::jsonb end) t
           limit 250), '{}'),
         coalesce((p ->> 'published')::boolean, true),
         (p ->> 'updated_at')::timestamptz,
         now()
  from jsonb_array_elements(p_posts) p
  where coalesce(p ->> 'id', '') <> '' and char_length(p ->> 'id') <= 80
  on conflict (tenant_id, shop_article_id) do update
  set read_id = excluded.read_id, blog_handle = excluded.blog_handle,
      blog_title = excluded.blog_title, handle = excluded.handle, title = excluded.title,
      body_html = excluded.body_html, summary_html = excluded.summary_html,
      tags = excluded.tags, published = excluded.published,
      shop_updated_at = excluded.shop_updated_at, read_at = excluded.read_at;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
revoke all on function public.file_help_blog_shop_posts(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.file_help_blog_shop_posts(uuid, jsonb) to service_role;

-- How the read went. Only a complete read takes away posts it no longer saw.
create function public.finish_help_blog_read(
  p_read_id uuid, p_outcome text, p_error text default null,
  p_blogs int default null, p_posts int default null)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_tenant uuid;
begin
  if p_outcome not in ('done', 'failed') then
    raise exception 'Unknown outcome' using errcode = '22023';
  end if;
  update public.help_blog_reads r
  set status = p_outcome, error = left(p_error, 500), finished_at = now(),
      blogs = p_blogs, posts = p_posts
  where r.id = p_read_id and r.status = 'reading'
  returning r.tenant_id into v_tenant;
  if v_tenant is not null and p_outcome = 'done' then
    delete from public.help_blog_shop_posts s
    where s.tenant_id = v_tenant and s.read_id <> p_read_id;
  end if;
end;
$$;
revoke all on function public.finish_help_blog_read(uuid, text, text, int, int) from public, anon, authenticated;
grant execute on function public.finish_help_blog_read(uuid, text, text, int, int) to service_role;
