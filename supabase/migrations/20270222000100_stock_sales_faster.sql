-- Stock's sales history, faster.
--
-- Matching an order line to its item by "same SKU, or, for an item with no
-- SKU, same product and option" as one OR made Postgres look the item up
-- once per order line. Here the two ways of matching are joined separately
-- and added together: the same rows (an item either has a SKU or not, so a
-- line can't be counted twice for one item), in a fraction of the time.
--
-- `stock_sales_by_day_packed` hands back the whole history in one answer, so
-- the Stock page no longer asks for it a thousand rows at a time (each ask
-- worked out the whole history again).

create or replace function public.stock_sales_by_day(p_tenant_id uuid, p_days integer default 365)
returns table(stock_item_id uuid, day date, units bigint)
language sql
stable
set search_path to ''
as $$
  with sold as (
    select l.sku, l.product_external_id, coalesce(l.variant_title, '') as variant,
           l.quantity, o.processed_at
    from public.order_lines l
    join public.orders o on o.id = l.order_id
    where l.tenant_id = p_tenant_id
      and o.tenant_id = p_tenant_id
      and o.cancelled_at is null and not o.is_test and l.quantity > 0
      and o.processed_at >= now() - make_interval(days => greatest(1, least(coalesce(p_days, 365), 800)))
  ), matched as (
    select si.id, s.quantity, s.processed_at
    from public.stock_items si
    join sold s on s.sku = si.sku
    where si.tenant_id = p_tenant_id and si.sku is not null
    union all
    select si.id, s.quantity, s.processed_at
    from public.stock_items si
    join sold s on s.product_external_id = si.product_external_id
      and s.variant = coalesce(si.variant_title, '')
    where si.tenant_id = p_tenant_id and si.sku is null
  )
  select m.id, (m.processed_at at time zone t.timezone)::date, sum(m.quantity)::bigint
  from matched m
  join public.tenants t on t.id = p_tenant_id
  group by 1, 2;
$$;

create or replace function public.stock_revenue_by_item(p_tenant_id uuid, p_days integer default 90)
returns table(stock_item_id uuid, revenue numeric)
language sql
stable
set search_path to ''
as $$
  with tz as (
    select t.timezone from public.tenants t where t.id = p_tenant_id
  ), sold as (
    select l.sku, l.product_external_id, coalesce(l.variant_title, '') as variant,
           l.quantity, l.unit_price
    from public.order_lines l
    join public.orders o on o.id = l.order_id
    cross join tz
    where l.tenant_id = p_tenant_id
      and o.tenant_id = p_tenant_id
      and o.cancelled_at is null and not o.is_test and l.quantity > 0
      and (o.processed_at at time zone tz.timezone)::date
          >= (now() at time zone tz.timezone)::date - greatest(1, least(coalesce(p_days, 90), 800))
  ), matched as (
    select si.id, s.quantity * s.unit_price as amount
    from public.stock_items si
    join sold s on s.sku = si.sku
    where si.tenant_id = p_tenant_id and si.sku is not null
    union all
    select si.id, s.quantity * s.unit_price
    from public.stock_items si
    join sold s on s.product_external_id = si.product_external_id
      and s.variant = coalesce(si.variant_title, '')
    where si.tenant_id = p_tenant_id and si.sku is null
  )
  select m.id, sum(m.amount)::numeric
  from matched m
  group by 1;
$$;

-- The whole history in one answer: [[item id, day, units], ...]. Read as the
-- member (not security definer), so row security decides what it sees, as
-- for the function it wraps.
create or replace function public.stock_sales_by_day_packed(p_tenant_id uuid, p_days integer default 365)
returns jsonb
language sql
stable
set search_path to ''
as $$
  select coalesce(
    jsonb_agg(jsonb_build_array(s.stock_item_id, s.day, s.units) order by s.day, s.stock_item_id),
    '[]'::jsonb
  )
  from public.stock_sales_by_day(p_tenant_id, p_days) s;
$$;

revoke all on function public.stock_sales_by_day_packed(uuid, int) from public, anon;
grant execute on function public.stock_sales_by_day_packed(uuid, int) to authenticated, service_role;
