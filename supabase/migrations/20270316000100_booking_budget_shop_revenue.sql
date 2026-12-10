-- The budget's money in from workshops sold through the shop, as the
-- business's earlier booking app counted it: every workshop item in the
-- shop's orders placed in the period (orders as the shop sync stored them),
-- after discounts, before tax; cancelled and test orders left out. Unlike the
-- earlier app, refunded places are taken off (the sync keeps what is still
-- sold). A workshop item is one whose product a workshop here is linked to
-- (`services.shop_product_id`); an item whose product was deleted counts when
-- its title holds a workshop's name, never a private class.
--
-- Bookings made on our own pages still count by what they paid; a booking
-- that came from a shop order is counted here instead, never twice (the page
-- leaves bookings with a shop order out of its own sum).
--
-- Owners and admins only, like the rest of the budget. Reads orders the
-- member may not be able to read themselves (Money is its own tool), so it
-- hands back totals only.

create function public.booking_shop_revenue(
  p_tenant_id uuid, p_from timestamptz, p_until timestamptz
)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v jsonb;
begin
  perform private.require_manager(p_tenant_id);
  perform private.require_tool(p_tenant_id, 'bookings');
  with workshops as (
    select sv.shop_product_id, lower(btrim(sv.name)) as name
    from public.services sv
    where sv.tenant_id = p_tenant_id and sv.kind = 'workshop'
  ),
  lines as (
    select o.id as order_id, l.quantity, l.unit_price
    from public.orders o
    join public.order_lines l on l.order_id = o.id and l.tenant_id = o.tenant_id
    where o.tenant_id = p_tenant_id
      and o.processed_at >= p_from and o.processed_at < p_until
      and o.cancelled_at is null and not o.is_test
      and (
        l.product_external_id in (
          select w.shop_product_id from workshops w where w.shop_product_id is not null)
        or (l.product_external_id is null
            and lower(l.title) not like '%private%'
            and exists (select 1 from workshops w
                        where w.name <> '' and position(w.name in lower(l.title)) > 0))
      )
  )
  select jsonb_build_object(
    'revenue_cents', coalesce(sum(round(x.quantity * x.unit_price * 100)), 0)::bigint,
    'seats', coalesce(sum(x.quantity), 0)::int,
    'orders', count(distinct x.order_id)::int)
  into v from lines x;
  return v;
end;
$$;
revoke all on function public.booking_shop_revenue(uuid, timestamptz, timestamptz)
  from public, anon;
grant execute on function public.booking_shop_revenue(uuid, timestamptz, timestamptz)
  to authenticated;
