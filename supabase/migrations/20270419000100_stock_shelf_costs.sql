-- Cost on the shelf, and changing an item's cost in the shop.
--
-- * `stock_items.weight_grams`: what one weighs in the shop, read by the sync
--   (a shop fact, like the count), written only by `set_stock_item_weights`.
--   An order's shipping is shared among its items by it
--   (`lib/stock/landed.ts`, worked out on read; nothing derived is stored).
-- * `stock_cost_updates`: an owner's or admin's press "Update these costs in
--   your shop", one row per item: what the shop had, what it was asked to
--   take, and how it went. Begun as the person (`begin_stock_cost_updates`,
--   under a request key, so a second press finds the first) and finished by
--   the server (`finish_stock_cost_update`, service role). Setting a cost is
--   the same however many times it is asked, so a try that went wrong can be
--   pressed again. Read by owners and admins only, like every cost.

alter table public.stock_items
  add column weight_grams integer check (weight_grams is null or weight_grams between 1 and 10000000);

create function public.set_stock_item_weights(p_tenant_id uuid, p_provider text, p_items jsonb)
returns int
language plpgsql security definer set search_path = ''
as $$
declare
  v_count int;
begin
  update public.stock_items si
  set weight_grams = case when i.grams between 1 and 10000000 then i.grams end
  from jsonb_to_recordset(coalesce(p_items, '[]'::jsonb)) as i(external_id text, grams int)
  where si.tenant_id = p_tenant_id and si.provider = p_provider
    and si.external_id = i.external_id
    and si.weight_grams is distinct from
        (case when i.grams between 1 and 10000000 then i.grams end);
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
revoke all on function public.set_stock_item_weights(uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.set_stock_item_weights(uuid, text, jsonb) to service_role;

create table public.stock_cost_updates (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  request_key text not null check (char_length(request_key) between 8 and 80),
  stock_item_id uuid not null references public.stock_items (id) on delete cascade,
  inventory_item_id text not null check (char_length(inventory_item_id) between 1 and 200),
  from_cost numeric(12, 2),
  to_cost numeric(12, 2) not null check (to_cost >= 0 and to_cost < 10000000),
  -- Where the new figure came from, in words ("KA-202612-AC79E0-wool,
  -- shipping shared by weight").
  basis text not null default '' check (char_length(basis) <= 300),
  status text not null default 'sending' check (status in ('sending', 'done', 'failed')),
  problem text not null default '' check (char_length(problem) <= 300),
  requested_by uuid references auth.users (id) on delete set null,
  requested_at timestamptz not null default now(),
  finished_at timestamptz,
  unique (tenant_id, request_key, stock_item_id)
);
create index stock_cost_updates_item_idx
  on public.stock_cost_updates (tenant_id, stock_item_id, requested_at desc);

alter table public.stock_cost_updates enable row level security;
revoke all on public.stock_cost_updates from public, anon, authenticated, service_role;
grant select on public.stock_cost_updates to authenticated, service_role;
create policy "owners and admins read it" on public.stock_cost_updates for select to authenticated
  using (private.has_tenant_role(tenant_id, array['owner', 'admin']::public.membership_role[]));
create policy "only people with the tool read it" on public.stock_cost_updates as restrictive
  for select to authenticated
  using (tenant_id in (select private.tool_tenant_ids(array['stock']::text[])));
create trigger tool_write_guard before insert or update or delete on public.stock_cost_updates
  for each row execute function private.tool_write_guard('stock');

-- An owner or admin asks for new costs in the shop. p_items:
-- [{stock_item_id, cost, basis}]. Only this workspace's shop items that the
-- shop can be asked about (an inventory item id). The same key again hands
-- back the rows of the first press and starts nothing new. Returns the rows
-- still to send.
create function public.begin_stock_cost_updates(p_tenant_id uuid, p_key text, p_items jsonb)
returns table (id uuid, stock_item_id uuid, inventory_item_id text, to_cost numeric, status text)
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.require_manager(p_tenant_id);
  if p_key is null or char_length(p_key) not between 8 and 80 then
    raise exception 'A request key is needed' using errcode = '22023';
  end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) not between 1 and 200 then
    raise exception 'Pick between 1 and 200 items' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.stock_cost_updates u
    where u.tenant_id = p_tenant_id and u.request_key = p_key
  ) then
    insert into public.stock_cost_updates
      (tenant_id, request_key, stock_item_id, inventory_item_id, from_cost, to_cost, basis,
       requested_by)
    select p_tenant_id, p_key, si.id, si.inventory_item_id, si.unit_cost,
           round(i.cost, 2), left(coalesce(i.basis, ''), 300), (select auth.uid())
    from jsonb_to_recordset(p_items) as i(stock_item_id uuid, cost numeric, basis text)
    join public.stock_items si on si.id = i.stock_item_id and si.tenant_id = p_tenant_id
    where si.inventory_item_id is not null and i.cost >= 0 and i.cost < 10000000
    on conflict do nothing;
  end if;
  return query
    select u.id, u.stock_item_id, u.inventory_item_id, u.to_cost, u.status
    from public.stock_cost_updates u
    where u.tenant_id = p_tenant_id and u.request_key = p_key and u.status = 'sending';
end;
$$;
revoke all on function public.begin_stock_cost_updates(uuid, text, jsonb) from public, anon;
grant execute on function public.begin_stock_cost_updates(uuid, text, jsonb) to authenticated;

-- How one went. On 'done' the item's shop cost is what the shop now says
-- (`p_cost`), so pages show it before the next sync reads it again.
create function public.finish_stock_cost_update(
  p_tenant_id uuid,
  p_id uuid,
  p_status text,
  p_problem text default '',
  p_cost numeric default null
)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_row public.stock_cost_updates;
begin
  if p_status not in ('done', 'failed') then
    raise exception 'done or failed' using errcode = '22023';
  end if;
  update public.stock_cost_updates u
  set status = p_status, problem = left(coalesce(p_problem, ''), 300), finished_at = now()
  where u.id = p_id and u.tenant_id = p_tenant_id and u.status = 'sending'
  returning * into v_row;
  if v_row.id is not null and p_status = 'done' then
    update public.stock_items si
    set unit_cost = coalesce(round(p_cost, 2), v_row.to_cost)
    where si.id = v_row.stock_item_id and si.tenant_id = p_tenant_id;
  end if;
end;
$$;
revoke all on function public.finish_stock_cost_update(uuid, uuid, text, text, numeric)
  from public, anon, authenticated;
grant execute on function public.finish_stock_cost_update(uuid, uuid, text, text, numeric)
  to service_role;
