-- Link page clicks: how many times each link on a workspace's public link page
-- was tapped, one row per link per day. Only a count: nothing about who
-- tapped (no address, no cookie, no device). The public page sends each tap
-- through our own address (/links/<workspace>/go/<link>), which counts it with
-- `record_link_click` (service role only) and then goes on to the link as the
-- workspace saved it. The team reads the counts beside each link.

create table if not exists public.social_link_clicks (
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  link_id text not null check (link_id ~ '^[a-z0-9-]{1,40}$'),
  day date not null,
  clicks integer not null default 0 check (clicks >= 0),
  primary key (tenant_id, link_id, day)
);
alter table public.social_link_clicks enable row level security;
drop policy if exists "members read their link clicks" on public.social_link_clicks;
create policy "members read their link clicks" on public.social_link_clicks
  for select to authenticated
  using (tenant_id in (select private.user_tenant_ids()));
drop policy if exists "only people with the tool read it" on public.social_link_clicks;
create policy "only people with the tool read it" on public.social_link_clicks as restrictive
  for select to authenticated
  using (tenant_id in (select private.tool_tenant_ids(array['social']::text[])));
drop trigger if exists tool_write_guard on public.social_link_clicks;
create trigger tool_write_guard before insert or update or delete on public.social_link_clicks
  for each row execute function private.tool_write_guard('social');
revoke all on public.social_link_clicks from public, anon, authenticated, service_role;
grant select on public.social_link_clicks to authenticated, service_role;

-- Counts one tap on a link of a workspace's page, on that day in the
-- workspace's own timezone. The caller (the public route, service role) has
-- already checked the link is on the published page; a day's count stops at a
-- million so nothing can run away with it.
create or replace function public.record_link_click(p_tenant_id uuid, p_link_id text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_day date;
begin
  if p_link_id is null or p_link_id !~ '^[a-z0-9-]{1,40}$' then
    return;
  end if;
  select (now() at time zone coalesce(t.timezone, 'UTC'))::date into v_day
  from public.tenants t where t.id = p_tenant_id;
  if v_day is null then
    return;
  end if;
  insert into public.social_link_clicks (tenant_id, link_id, day, clicks)
  values (p_tenant_id, p_link_id, v_day, 1)
  on conflict (tenant_id, link_id, day) do update
    set clicks = least(public.social_link_clicks.clicks + 1, 1000000);
end;
$$;
revoke all on function public.record_link_click(uuid, text) from public, anon, authenticated;
grant execute on function public.record_link_click(uuid, text) to service_role;
