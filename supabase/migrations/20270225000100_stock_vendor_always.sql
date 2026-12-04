-- An item's supplier is known from the shop: its product's vendor. The sync
-- already filed the items of each batch it read under their vendor, but an
-- item the sync hadn't read since that came in stayed "no supplier" and had
-- to be given one by hand. Now it is always so: any item with a vendor and
-- no supplier is filed under the supplier of that name (made if there isn't
-- one), now and whenever the item is written. A supplier chosen by hand is
-- never changed, and a supplier marked "not used any more" isn't brought back.

create or replace function private.stock_item_vendor_supplier()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_name text := nullif(left(btrim(new.vendor), 120), '');
  v_id uuid;
begin
  if new.supplier_id is not null or v_name is null then
    return new;
  end if;
  select s.id into v_id
  from public.suppliers s
  where s.tenant_id = new.tenant_id and s.name = v_name;
  if v_id is null then
    insert into public.suppliers (tenant_id, name)
    values (new.tenant_id, v_name)
    on conflict (tenant_id, name) do nothing
    returning id into v_id;
    if v_id is null then
      select s.id into v_id
      from public.suppliers s
      where s.tenant_id = new.tenant_id and s.name = v_name;
    end if;
  end if;
  if v_id is not null and exists (
    select 1 from public.suppliers s where s.id = v_id and s.archived_at is null
  ) then
    new.supplier_id := v_id;
  end if;
  return new;
end;
$$;
revoke all on function private.stock_item_vendor_supplier() from public, anon, authenticated;

drop trigger if exists stock_items_vendor_supplier on public.stock_items;
create trigger stock_items_vendor_supplier
  before insert or update of vendor, supplier_id on public.stock_items
  for each row execute function private.stock_item_vendor_supplier();

-- The items already here: a supplier for each vendor that has none, then
-- every unfiled item under its vendor.
insert into public.suppliers (tenant_id, name)
select distinct si.tenant_id, left(btrim(si.vendor), 120)
from public.stock_items si
where si.supplier_id is null and nullif(btrim(si.vendor), '') is not null
on conflict (tenant_id, name) do nothing;

update public.stock_items si
set supplier_id = s.id
from public.suppliers s
where si.supplier_id is null
  and nullif(btrim(si.vendor), '') is not null
  and s.tenant_id = si.tenant_id
  and s.name = left(btrim(si.vendor), 120)
  and s.archived_at is null;
