-- Changing a shipment made by hand: who it's going to, the address, phone,
-- email and note, only while nothing has gone and no label is bought or
-- being bought for it (the same rule as removing one). Prices asked for the
-- old address are let go, so nothing can be bought against them; the page
-- asks again. Anyone on the team can, as anyone can make one.
create function public.update_manual_shipment(
  p_id uuid,
  p_ship_to jsonb,
  p_note text default ''
)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_order public.shipping_orders := private.member_shipping_order(p_id);
  v_to jsonb := coalesce(p_ship_to, '{}'::jsonb);
  v_country text := upper(btrim(coalesce(v_to ->> 'country_code', 'US')));
  v_field text := null;
begin
  perform private.require_tool(v_order.tenant_id, 'shipping');
  if v_order.provider <> 'manual' then
    raise exception 'Only a shipment made by hand can be changed here' using errcode = '22023';
  end if;

  -- Hold the order while we look, so a purchase can't start in between.
  perform 1 from public.shipping_orders so where so.id = v_order.id for update;
  if exists (select 1 from public.shipments s
             where s.shipping_order_id = v_order.id and s.voided_at is null)
     or exists (select 1 from public.shipping_label_quotes q
                where (q.shipping_order_id = v_order.id or v_order.id = any (q.rider_ids))
                  and q.status not in ('quoted', 'released')) then
    raise exception 'A label or parcel is already on this one, so the address stays' using errcode = 'P0001';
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

  update public.shipping_orders so set
    recipient = left(btrim(v_to ->> 'recipient'), 200),
    company = nullif(left(btrim(coalesce(v_to ->> 'company', '')), 200), ''),
    address1 = left(btrim(v_to ->> 'address1'), 200),
    address2 = nullif(left(btrim(coalesce(v_to ->> 'address2', '')), 200), ''),
    city = left(btrim(v_to ->> 'city'), 100),
    region = nullif(left(upper(btrim(coalesce(v_to ->> 'region', ''))), 60), ''),
    postal_code = left(upper(btrim(v_to ->> 'postal_code')), 20),
    country_code = v_country,
    phone = nullif(left(btrim(coalesce(v_to ->> 'phone', '')), 40), ''),
    email = nullif(left(btrim(coalesce(v_to ->> 'email', '')), 200), ''),
    note = nullif(left(btrim(coalesce(p_note, '')), 500), '')
  where so.id = v_order.id;

  update public.shipping_label_quotes q set status = 'released'
  where q.shipping_order_id = v_order.id and q.status = 'quoted';
end;
$$;
revoke all on function public.update_manual_shipment(uuid, jsonb, text) from public, anon;
grant execute on function public.update_manual_shipment(uuid, jsonb, text) to authenticated;
