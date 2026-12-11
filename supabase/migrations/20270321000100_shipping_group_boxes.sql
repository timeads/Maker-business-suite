-- Orders going out together can be split into boxes too. What a person set up
-- for the group on its page (boxes, sizes, weights, which items go where,
-- signature, service) is kept on the group, as one order's is kept on its
-- plan, so its packing slips come out one per box and Scan & pack opens a box
-- with only that box's items. Still nothing about who or where.

alter table public.shipping_groups add column saved_choice jsonb;

create function public.save_shipping_group_choice(
  p_tenant_id uuid,
  p_order_ids uuid[],
  p_choice jsonb
)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_ids uuid[];
  v_key text;
begin
  perform private.require_member(p_tenant_id);
  select coalesce(array_agg(d.x order by d.x), '{}') into v_ids
  from (select distinct x from unnest(coalesce(p_order_ids, '{}')) x where x is not null) d;
  if cardinality(v_ids) not between 2 and 10 then
    raise exception 'Pick two to ten orders' using errcode = 'P0001';
  end if;
  if (select count(*) from public.shipping_orders so
      where so.tenant_id = p_tenant_id and so.id = any (v_ids)) <> cardinality(v_ids) then
    raise exception 'Order not found' using errcode = 'P0002';
  end if;
  if p_choice is not null and (
       jsonb_typeof(p_choice) <> 'object'
       or jsonb_typeof(p_choice -> 'boxes') is distinct from 'array'
       or jsonb_array_length(p_choice -> 'boxes') not between 1 and 6
       or octet_length(p_choice::text) > 16000) then
    raise exception 'Not a saved choice' using errcode = '22023';
  end if;
  v_key := array_to_string(v_ids, ',');

  if p_choice is null then
    update public.shipping_groups g set saved_choice = null
    where g.tenant_id = p_tenant_id and g.order_key = v_key;
    return;
  end if;
  insert into public.shipping_groups as g (tenant_id, order_ids, order_key, saved_choice)
  values (p_tenant_id, v_ids, v_key, p_choice)
  on conflict (tenant_id, order_key) do update set saved_choice = excluded.saved_choice;
end;
$$;
revoke all on function public.save_shipping_group_choice(uuid, uuid[], jsonb) from public, anon;
grant execute on function public.save_shipping_group_choice(uuid, uuid[], jsonb) to authenticated;
