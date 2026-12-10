-- Shipments made by hand: a parcel that isn't for a shop order (a gift, a
-- replacement, a sample, something sold elsewhere). It is a to-ship row like
-- any other, with `provider = 'manual'` and no shop order behind it, so it is
-- priced and bought on its own order page through the same stored quote as
-- every label: nothing new can buy a label.
--
-- It never reaches the shop: there is no shop order to tell, so a parcel sent
-- for one is never queued for the shop (a guard on `shipments`), and with no
-- order behind it nothing about it counts as a sale.

alter table public.shipping_orders alter column order_id drop not null;
alter table public.shipping_orders
  add constraint shipping_orders_by_hand
    check ((order_id is null) = (provider = 'manual'));

-- One press, one shipment: the form's request key is kept as its external id.
create unique index shipping_orders_by_hand_key
  on public.shipping_orders (tenant_id, external_id) where provider = 'manual';

-- Makes one. The whole team can, as anyone can record a parcel. The address is
-- what a person typed; items are what goes in it (at least one line).
create function public.create_manual_shipment(
  p_tenant_id uuid,
  p_request_key uuid,
  p_ship_to jsonb,
  p_items jsonb,
  p_note text default ''
)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_id uuid;
  v_items jsonb;
  v_units int;
  v_number int;
  v_to jsonb := coalesce(p_ship_to, '{}'::jsonb);
  v_country text := upper(btrim(coalesce(v_to ->> 'country_code', 'US')));
  v_field text := null;
begin
  if p_tenant_id is null or p_tenant_id not in (select private.user_tenant_ids()) then
    raise exception 'Workspace not found' using errcode = 'P0002';
  end if;
  perform private.require_tool(p_tenant_id, 'shipping');
  if p_request_key is null then
    raise exception 'A request key is needed' using errcode = '22023';
  end if;

  select so.id into v_id from public.shipping_orders so
  where so.tenant_id = p_tenant_id and so.provider = 'manual'
    and so.external_id = 'manual:' || p_request_key::text;
  if found then
    return v_id;
  end if;

  v_field := case
    when btrim(coalesce(v_to ->> 'recipient', '')) = '' then 'who it''s going to'
    when btrim(coalesce(v_to ->> 'address1', '')) = '' then 'the street address'
    when btrim(coalesce(v_to ->> 'city', '')) = '' then 'the city'
    when btrim(coalesce(v_to ->> 'postal_code', '')) = '' then 'the ZIP or postcode'
    when v_country !~ '^[A-Z]{2}$' then 'the country'
    when v_country = 'US' and btrim(coalesce(v_to ->> 'region', '')) = '' then 'the state'
  end;
  if v_field is not null then
    raise exception 'Add % before saving', v_field using errcode = '22023';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
           'line_id', 'h' || e.n,
           'title', left(btrim(e.i ->> 'title'), 200),
           'variant', null, 'sku', null,
           'qty', least(greatest((e.i ->> 'qty')::int, 1), 10000),
           'left', least(greatest((e.i ->> 'qty')::int, 1), 10000)) order by e.n), '[]'::jsonb)
  into v_items
  from jsonb_array_elements(case when jsonb_typeof(p_items) = 'array' then p_items else '[]' end)
       with ordinality as e(i, n)
  where e.n <= 50 and btrim(coalesce(e.i ->> 'title', '')) <> ''
    and coalesce(e.i ->> 'qty', '1') ~ '^[0-9]{1,6}$';
  if jsonb_array_length(v_items) = 0 then
    v_items := '[{"line_id":"h1","title":"Parcel","variant":null,"sku":null,"qty":1,"left":1}]';
  end if;
  select sum((i ->> 'left')::int) into v_units from jsonb_array_elements(v_items) i;

  -- Numbered H1001, H1002, … per workspace: readable, and a slip's code with
  -- no "-" or "/" in it, which Scan & pack would read as a box.
  perform pg_advisory_xact_lock(hashtextextended('manual_shipment:' || p_tenant_id::text, 0));
  select coalesce(max(substring(so.name from '^H([0-9]+)$')::int), 1000) + 1 into v_number
  from public.shipping_orders so
  where so.tenant_id = p_tenant_id and so.provider = 'manual';

  insert into public.shipping_orders
    (tenant_id, order_id, provider, external_id, name, placed_at, recipient, company,
     address1, address2, city, region, postal_code, country_code, phone, email, note,
     items, units_left, paid)
  values
    (p_tenant_id, null, 'manual', 'manual:' || p_request_key::text, 'H' || v_number, now(),
     left(btrim(v_to ->> 'recipient'), 200),
     nullif(left(btrim(coalesce(v_to ->> 'company', '')), 200), ''),
     left(btrim(v_to ->> 'address1'), 200),
     nullif(left(btrim(coalesce(v_to ->> 'address2', '')), 200), ''),
     left(btrim(v_to ->> 'city'), 100),
     nullif(left(upper(btrim(coalesce(v_to ->> 'region', ''))), 60), ''),
     left(upper(btrim(v_to ->> 'postal_code')), 20),
     v_country,
     nullif(left(btrim(coalesce(v_to ->> 'phone', '')), 40), ''),
     nullif(left(btrim(coalesce(v_to ->> 'email', '')), 200), ''),
     nullif(left(btrim(coalesce(p_note, '')), 500), ''),
     v_items, v_units, true)
  returning id into v_id;
  return v_id;
end;
$$;
revoke all on function public.create_manual_shipment(uuid, uuid, jsonb, jsonb, text)
  from public, anon;
grant execute on function public.create_manual_shipment(uuid, uuid, jsonb, jsonb, text)
  to authenticated;

-- Takes away one made by mistake, only while nothing has gone and no label
-- is bought or being bought for it. Its prices and saved choices go with it.
create function public.remove_manual_shipment(p_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_order public.shipping_orders := private.member_shipping_order(p_id);
begin
  perform private.require_tool(v_order.tenant_id, 'shipping');
  if v_order.provider <> 'manual' then
    raise exception 'Only a shipment made by hand can be removed' using errcode = '22023';
  end if;
  if exists (select 1 from public.shipments s
             where s.shipping_order_id = v_order.id and s.voided_at is null)
     or exists (select 1 from public.shipping_label_quotes q
                where (q.shipping_order_id = v_order.id or v_order.id = any (q.rider_ids))
                  and q.status not in ('quoted', 'released')) then
    raise exception 'A label or parcel is already on this one, so it stays' using errcode = 'P0001';
  end if;
  delete from public.shipping_orders so where so.id = v_order.id;
end;
$$;
revoke all on function public.remove_manual_shipment(uuid) from public, anon;
grant execute on function public.remove_manual_shipment(uuid) to authenticated;

-- A parcel for a shipment made by hand is never queued for the shop, however
-- it is recorded: there is no shop order to tell.
create function private.shipments_by_hand_stay_home()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.shipping_order_id is not null and exists (
    select 1 from public.shipping_orders so
    where so.id = new.shipping_order_id and so.provider = 'manual') then
    new.shop_status := 'skipped';
  end if;
  return new;
end;
$$;
revoke all on function private.shipments_by_hand_stay_home() from public;

create trigger shipments_by_hand_stay_home
  before insert or update of shop_status on public.shipments
  for each row execute function private.shipments_by_hand_stay_home();
