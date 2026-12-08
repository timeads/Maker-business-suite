-- Platform admin: everyone with an account, for /admin/people.
--
-- Reads auth.users (email, when they signed up, last sign-in) and which
-- workspaces each person belongs to, with their role. Nothing from inside a
-- workspace: no customers, orders, messages or settings. Like every admin_*
-- function it checks the caller itself and is called with the admin's own
-- session.

-- Newest accounts first. `p_query` matches anywhere in the email, as typed
-- (no wildcards of its own). At most 200 a page; `total` is how many match
-- in all, so the page can say there are more.
create function public.admin_list_people(
  p_query text default null,
  p_limit int default 100,
  p_offset int default 0
)
returns table (
  user_id uuid,
  email text,
  signed_up_at timestamptz,
  last_sign_in_at timestamptz,
  is_platform_admin boolean,
  workspaces jsonb,
  total int
)
language plpgsql stable security definer set search_path = ''
as $$
#variable_conflict use_column
declare
  v_query text := nullif(btrim(coalesce(p_query, '')), '');
  v_limit int := least(greatest(coalesce(p_limit, 100), 1), 200);
  v_offset int := greatest(coalesce(p_offset, 0), 0);
begin
  perform private.require_platform_admin();
  return query
  with found as (
    select u.id, u.email::text as email, u.created_at, u.last_sign_in_at
    from auth.users u
    where v_query is null
       or strpos(lower(coalesce(u.email::text, '')), lower(v_query)) > 0
  )
  select
    f.id,
    f.email,
    f.created_at,
    f.last_sign_in_at,
    exists (select 1 from private.platform_admins a where a.user_id = f.id),
    coalesce((
      select jsonb_agg(
               jsonb_build_object(
                 'tenant_id', t.id, 'name', t.name, 'slug', t.slug, 'role', m.role,
                 'joined_at', m.created_at)
               order by m.created_at, t.name)
        from public.memberships m join public.tenants t on t.id = m.tenant_id
       where m.user_id = f.id
    ), '[]'::jsonb),
    (count(*) over ())::int
  from found f
  order by f.created_at desc nulls last, f.email
  limit v_limit offset v_offset;
end;
$$;

revoke all on function public.admin_list_people(text, int, int)
  from public, anon, authenticated, service_role;
grant execute on function public.admin_list_people(text, int, int) to authenticated;
