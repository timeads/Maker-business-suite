-- Pickups have no shipping address, so the shop sync stored no name for them
-- and their packing slips printed none. The sync now takes the name from the
-- billing address when there is no shipping address. This fills in the
-- orders already stored, once, from the customer the order belongs to.
-- Only orders with neither a name nor an address are touched.

update public.shipping_orders so
set recipient = left(btrim(concat_ws(' ', btrim(c.first_name), btrim(c.last_name))), 200)
from public.orders o
join public.customers c
  on c.tenant_id = o.tenant_id
 and c.provider = o.provider
 and c.external_id = o.customer_external_id
where o.id = so.order_id
  and o.tenant_id = so.tenant_id
  and so.recipient is null
  and so.address1 is null
  and btrim(concat_ws(' ', btrim(c.first_name), btrim(c.last_name))) <> '';
