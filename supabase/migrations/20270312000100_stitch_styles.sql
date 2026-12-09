-- Which Stitch style each brand's emails are drawn in (docs/stitch-emails.md).
--
-- Stitch draws with a "design system": colors, typefaces, corners and notes.
-- A brand either uses one the business made on Stitch's own site (picked by
-- an owner or admin from the account's list: `picked_*`), or, with nothing
-- picked, one we make from the brand kit (`kit_*`, written only by the worker,
-- remade when the kit changes: `kit_fingerprint`). Only Stitch's ids are kept
-- here, never a key.

create table public.stitch_styles (
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  brand_id uuid not null references public.brands (id) on delete cascade,
  picked_asset text check (picked_asset ~ '^assets/[A-Za-z0-9_-]{1,100}$'),
  -- The Stitch project the picked style lives in (null for one made for the whole account).
  picked_project text check (picked_project ~ '^[A-Za-z0-9_-]{1,100}$'),
  picked_label text not null default '' check (char_length(picked_label) <= 200),
  picked_by uuid references auth.users (id) on delete set null,
  kit_asset text check (kit_asset ~ '^assets/[A-Za-z0-9_-]{1,100}$'),
  kit_project text check (kit_project ~ '^[A-Za-z0-9_-]{1,100}$'),
  kit_fingerprint text not null default '' check (char_length(kit_fingerprint) <= 64),
  updated_at timestamptz not null default now(),
  primary key (tenant_id, brand_id)
);
alter table public.stitch_styles enable row level security;
create policy "members read their Stitch styles" on public.stitch_styles
  for select to authenticated using (tenant_id in (select private.user_tenant_ids()));
create policy "only people with the tool read it" on public.stitch_styles as restrictive
  for select to authenticated
  using (tenant_id in (select private.tool_tenant_ids(array['social']::text[])));
create trigger tool_write_guard before insert or update or delete on public.stitch_styles
  for each row execute function private.tool_write_guard('social');
revoke all on public.stitch_styles from public, anon, authenticated, service_role;
grant select on public.stitch_styles to authenticated, service_role;

-- An owner's or admin's pick from their Stitch account; no style named goes
-- back to the brand kit.
create function public.choose_stitch_style(
  p_tenant_id uuid, p_brand_id uuid, p_asset text, p_project text, p_label text
)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.require_manager(p_tenant_id);
  perform private.require_tool(p_tenant_id, 'social');
  if not exists (
    select 1 from public.brands b where b.id = p_brand_id and b.tenant_id = p_tenant_id
  ) then
    raise exception 'Brand not found' using errcode = 'P0002';
  end if;
  if p_asset is not null and p_asset !~ '^assets/[A-Za-z0-9_-]{1,100}$' then
    raise exception 'That isn''t a Stitch style' using errcode = '22023';
  end if;
  if p_project is not null and p_project !~ '^[A-Za-z0-9_-]{1,100}$' then
    raise exception 'That isn''t a Stitch project' using errcode = '22023';
  end if;
  insert into public.stitch_styles (tenant_id, brand_id, picked_asset, picked_project,
                                    picked_label, picked_by)
  values (p_tenant_id, p_brand_id, p_asset, case when p_asset is null then null else p_project end,
          case when p_asset is null then '' else left(coalesce(p_label, ''), 200) end,
          case when p_asset is null then null else auth.uid() end)
  on conflict (tenant_id, brand_id) do update
    set picked_asset = excluded.picked_asset, picked_project = excluded.picked_project,
        picked_label = excluded.picked_label, picked_by = excluded.picked_by,
        updated_at = now();
end;
$$;

-- The worker's note of the style it made from a brand kit.
create function public.note_stitch_kit_style(
  p_tenant_id uuid, p_brand_id uuid, p_asset text, p_project text, p_fingerprint text
)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.brands b where b.id = p_brand_id and b.tenant_id = p_tenant_id
  ) then
    raise exception 'Brand not found' using errcode = 'P0002';
  end if;
  insert into public.stitch_styles (tenant_id, brand_id, kit_asset, kit_project, kit_fingerprint)
  values (p_tenant_id, p_brand_id, p_asset, p_project, left(coalesce(p_fingerprint, ''), 64))
  on conflict (tenant_id, brand_id) do update
    set kit_asset = excluded.kit_asset, kit_project = excluded.kit_project,
        kit_fingerprint = excluded.kit_fingerprint, updated_at = now();
end;
$$;

revoke all on function public.choose_stitch_style(uuid, uuid, text, text, text) from public, anon;
grant execute on function public.choose_stitch_style(uuid, uuid, text, text, text) to authenticated;
revoke all on function public.note_stitch_kit_style(uuid, uuid, text, text, text)
  from public, anon, authenticated;
grant execute on function public.note_stitch_kit_style(uuid, uuid, text, text, text) to service_role;
