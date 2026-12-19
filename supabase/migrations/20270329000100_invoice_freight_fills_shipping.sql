-- The freight on a supplier's emailed invoice becomes its order's shipping by
-- itself (the owner's choice), so nobody has to press a button per invoice.
--
-- Only where that is safe: the invoice is tied to the order, the reader found
-- the freight and wasn't unsure of the invoice (not "to check"), the order is
-- still open, and its shipping is still empty (0.00). A shipping figure
-- anyone typed is never changed, and the first invoice's freight stays if a
-- second one comes. `use_invoice_shipping` is still there for the rest.

create or replace function public.note_email_invoice_links(p_tenant_id uuid, p_links jsonb)
returns int
language plpgsql security definer set search_path = ''
as $$
declare
  v_count int := 0;
  v_link record;
  v_entry public.supplier_ledger;
begin
  if p_tenant_id is null or jsonb_typeof(coalesce(p_links, '[]'::jsonb)) <> 'array'
     or jsonb_array_length(coalesce(p_links, '[]'::jsonb)) > 50 then
    raise exception 'Those links are not valid' using errcode = '22023';
  end if;
  for v_link in
    select left(btrim(coalesce(x.external_key, '')), 200) as external_key,
           x.purchase_order_id,
           case when x.shipping between 0 and 100000000 then round(x.shipping, 2) end as shipping
    from jsonb_to_recordset(coalesce(p_links, '[]'::jsonb))
      as x(external_key text, purchase_order_id uuid, shipping numeric)
  loop
    continue when v_link.external_key = '';
    update public.supplier_ledger l
    set purchase_order_id = coalesce(l.purchase_order_id, (
          select po.id from public.purchase_orders po
          where po.id = v_link.purchase_order_id
            and po.tenant_id = l.tenant_id
            and po.supplier_id = l.supplier_id)),
        shipping_amount = coalesce(l.shipping_amount, v_link.shipping)
    where l.tenant_id = p_tenant_id
      and l.external_key = v_link.external_key
      and l.type = 'invoice'
      and l.source in ('email', 'upload')
    returning l.* into v_entry;
    continue when not found;
    v_count := v_count + 1;

    if v_entry.purchase_order_id is not null and v_entry.shipping_amount is not null
       and v_entry.shipping_amount > 0 and not v_entry.needs_review then
      update public.purchase_orders po
      set shipping_cost = v_entry.shipping_amount
      where po.id = v_entry.purchase_order_id
        and po.tenant_id = p_tenant_id
        and po.status not in ('closed', 'cancelled')
        and coalesce(po.shipping_cost, 0) = 0;
    end if;
  end loop;
  return v_count;
end;
$$;
revoke all on function public.note_email_invoice_links(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.note_email_invoice_links(uuid, jsonb) to service_role;
