-- Bringing in a design exported from Stitch's own site.
--
-- A person exports a screen from Stitch (its code, as an HTML file, or the
-- zip Stitch makes) and uploads it on Social → Emails. The page arrives as
-- text and is kept exactly like one the worker fetched: a `ready` design,
-- never sent or shown on our pages, only measured in the sandboxed frame and
-- turned into our own email model when the person keeps it. No Stitch key
-- is needed and the worker never touches it.

create function public.import_stitch_design(
  p_tenant_id uuid, p_brand_id uuid, p_html text, p_title text
)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_html text := coalesce(p_html, '');
  v_title text := left(btrim(regexp_replace(coalesce(p_title, ''), '\s+', ' ', 'g')), 160);
  v_id uuid;
begin
  perform private.require_member(p_tenant_id);
  perform private.require_tool(p_tenant_id, 'social');
  if char_length(v_html) < 40 or v_html !~* '<(html|body)\y' then
    raise exception 'not_a_page' using errcode = '22023';
  end if;
  if char_length(v_html) > 800000 then
    raise exception 'too_big' using errcode = '22023';
  end if;
  if p_brand_id is not null and not exists (
    select 1 from public.brands b
    where b.id = p_brand_id and b.tenant_id = p_tenant_id and b.archived_at is null
  ) then
    raise exception 'Brand not found' using errcode = 'P0002';
  end if;
  perform 1 from public.tenants t where t.id = p_tenant_id for update;
  if (select count(*) from public.stitch_designs d
      where d.tenant_id = p_tenant_id and d.created_at > now() - interval '1 day') >= 30 then
    raise exception 'too_many_today' using errcode = 'P0001';
  end if;
  insert into public.stitch_designs (
    tenant_id, brand_id, prompt, status, title, html, created_by, started_at, finished_at
  )
  values (
    p_tenant_id, p_brand_id, 'Brought in from a Stitch export', 'ready',
    v_title, v_html, auth.uid(), now(), now()
  )
  returning id into v_id;
  return v_id;
end;
$$;

revoke all on function public.import_stitch_design(uuid, uuid, text, text) from public, anon;
grant execute on function public.import_stitch_design(uuid, uuid, text, text) to authenticated;
