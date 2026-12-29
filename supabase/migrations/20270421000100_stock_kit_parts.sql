-- What is inside a kit. A kit is its own shop variant with its own SKU, so a
-- kit sale counted only for the kit (hidden from planning) and the machine,
-- frame and cloth inside it got no credit. A manager writes the recipe down
-- here; every kit sale, past and future, then counts as demand for each part,
-- worked out on read (lib/stock/kits.ts, buildStockRows). Only the recipe is
-- stored, never the extra units. Nothing here touches a count, a receipt or
-- the shop: the shop's count stays the truth.
--
-- One level deep: a kit can't be a part, and a part can't have a recipe.
-- Hidden, archived and untracked items can have a recipe (kits usually are).

create table public.stock_kit_parts (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  kit_item_id uuid not null references public.stock_items (id) on delete cascade,
  part_item_id uuid not null references public.stock_items (id) on delete cascade,
  quantity int not null default 1 check (quantity between 1 and 1000),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  unique (kit_item_id, part_item_id),
  check (kit_item_id <> part_item_id)
);
create index stock_kit_parts_kit_idx on public.stock_kit_parts (tenant_id, kit_item_id);
create index stock_kit_parts_part_idx on public.stock_kit_parts (tenant_id, part_item_id);
create index stock_kit_parts_part_item_idx on public.stock_kit_parts (part_item_id);

alter table public.stock_kit_parts enable row level security;
create policy "members read their stock_kit_parts" on public.stock_kit_parts
  for select to authenticated
  using (tenant_id in (select private.user_tenant_ids()));
create policy "only people with the tool read it" on public.stock_kit_parts as restrictive
  for select to authenticated
  using (tenant_id in (select private.tool_tenant_ids(array['stock']::text[])));
create trigger tool_write_guard before insert or update or delete on public.stock_kit_parts
  for each row execute function private.tool_write_guard('stock');
-- Read by the team; written only through the function below.
revoke all on public.stock_kit_parts from public, anon, authenticated, service_role;
grant select on public.stock_kit_parts to authenticated, service_role;

-- Replaces a kit's whole recipe. p_parts: [{"item_id": uuid, "quantity": int}],
-- at most 20; an empty array removes it. Owners and admins only.
create function public.save_kit_parts(p_tenant_id uuid, p_kit_item_id uuid, p_parts jsonb)
returns int
language plpgsql security definer set search_path = ''
as $$
declare
  v_count int;
begin
  perform private.require_manager(p_tenant_id);
  if p_parts is null or jsonb_typeof(p_parts) <> 'array' then
    raise exception 'bad_parts' using errcode = '22023';
  end if;
  if jsonb_array_length(p_parts) > 20 then
    raise exception 'too_many_parts' using errcode = '54000';
  end if;
  -- One save at a time per workspace, so two at once can't make a nested kit.
  perform pg_advisory_xact_lock(hashtextextended('stock_kit_parts:' || p_tenant_id::text, 0));

  if not exists (
    select 1 from public.stock_items si where si.id = p_kit_item_id and si.tenant_id = p_tenant_id
  ) then
    raise exception 'item_not_found' using errcode = 'P0002';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_parts) e
    where jsonb_typeof(e) <> 'object'
       or coalesce(e ->> 'item_id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       or coalesce(e ->> 'quantity', '') !~ '^[0-9]{1,4}$'
       or (e ->> 'quantity')::int not between 1 and 1000
  ) then
    raise exception 'bad_parts' using errcode = '22023';
  end if;
  if (select count(distinct e ->> 'item_id') from jsonb_array_elements(p_parts) e)
     <> jsonb_array_length(p_parts) then
    raise exception 'duplicate_part' using errcode = '23505';
  end if;
  if exists (select 1 from jsonb_array_elements(p_parts) e
             where (e ->> 'item_id')::uuid = p_kit_item_id) then
    raise exception 'kit_in_itself' using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_parts) e
    where not exists (select 1 from public.stock_items si
                      where si.id = (e ->> 'item_id')::uuid and si.tenant_id = p_tenant_id)
  ) then
    raise exception 'item_not_found' using errcode = 'P0002';
  end if;
  if jsonb_array_length(p_parts) > 0 then
    -- One level deep.
    if exists (select 1 from public.stock_kit_parts k
               where k.tenant_id = p_tenant_id and k.part_item_id = p_kit_item_id) then
      raise exception 'kit_is_a_part' using errcode = '22023';
    end if;
    if exists (
      select 1 from jsonb_array_elements(p_parts) e
      join public.stock_kit_parts k
        on k.tenant_id = p_tenant_id and k.kit_item_id = (e ->> 'item_id')::uuid
    ) then
      raise exception 'part_is_a_kit' using errcode = '22023';
    end if;
  end if;

  delete from public.stock_kit_parts k
  where k.tenant_id = p_tenant_id and k.kit_item_id = p_kit_item_id;
  insert into public.stock_kit_parts (tenant_id, kit_item_id, part_item_id, quantity, created_by)
  select p_tenant_id, p_kit_item_id, (e ->> 'item_id')::uuid, (e ->> 'quantity')::int,
         (select auth.uid())
  from jsonb_array_elements(p_parts) e;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
revoke all on function public.save_kit_parts(uuid, uuid, jsonb) from public, anon;
grant execute on function public.save_kit_parts(uuid, uuid, jsonb) to authenticated;
