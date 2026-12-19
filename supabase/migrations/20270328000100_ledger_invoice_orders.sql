-- A supplier's invoice read from email, tied to the order it is for.
--
-- An invoice that comes back in reply to an order (in the thread our app
-- emailed it in, or naming the order's reference) says which purchase order
-- it bills, and often a freight line. Until now neither was kept, so the
-- order page never showed the invoice and its shipping stayed at nothing.
--
--   * `supplier_ledger.purchase_order_id`: the order an emailed invoice is
--     for, only ever one of the same supplier's orders in the same workspace.
--   * `supplier_ledger.shipping_amount`: the freight printed on the invoice,
--     when the reader found one, or what a manager typed for it.
--
-- `file_email_entries` stays the only writer of an emailed entry. After it,
-- the worker hands what it worked out to `note_email_invoice_links` (service
-- role), which fills these two only where they are still empty. A manager
-- uses the freight as the order's shipping with `use_invoice_shipping`; it is
-- never set by itself.

alter table public.supplier_ledger
  add column purchase_order_id uuid references public.purchase_orders (id) on delete set null,
  add column shipping_amount numeric(14, 2)
    check (shipping_amount is null or shipping_amount between 0 and 100000000);

create index supplier_ledger_purchase_order_idx
  on public.supplier_ledger (purchase_order_id)
  where purchase_order_id is not null;

-- ---------------------------------------------------------------------------
-- What the worker worked out, written once.
-- ---------------------------------------------------------------------------

create function public.note_email_invoice_links(p_tenant_id uuid, p_links jsonb)
returns int
language plpgsql security definer set search_path = ''
as $$
declare
  v_count int := 0;
  v_row int;
  v_link record;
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
      and l.source in ('email', 'upload');
    get diagnostics v_row = row_count;
    v_count := v_count + v_row;
  end loop;
  return v_count;
end;
$$;
revoke all on function public.note_email_invoice_links(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.note_email_invoice_links(uuid, jsonb) to service_role;

-- ---------------------------------------------------------------------------
-- A manager's press: use the invoice's freight as the order's shipping.
-- With an amount, it is the manager's own figure for the freight (kept on the
-- invoice) for one the reader couldn't find. Returns the shipping now set.
-- ---------------------------------------------------------------------------

create function public.use_invoice_shipping(p_entry_id uuid, p_amount numeric default null)
returns numeric
language plpgsql security definer set search_path = ''
as $$
declare
  v_entry public.supplier_ledger;
  v_po public.purchase_orders;
  v_amount numeric;
begin
  select * into v_entry from public.supplier_ledger l
  where l.id = p_entry_id and l.tenant_id in (select private.user_tenant_ids())
  for update;
  if not found or v_entry.type <> 'invoice' or v_entry.purchase_order_id is null then
    raise exception 'Invoice not found' using errcode = 'P0002';
  end if;
  v_po := private.manager_po(v_entry.purchase_order_id);
  if v_po.status in ('closed', 'cancelled') then
    raise exception 'This order is finished' using errcode = 'P0001';
  end if;
  if p_amount is not null and (p_amount < 0 or p_amount > 100000000) then
    raise exception 'That amount is not valid' using errcode = '22023';
  end if;
  v_amount := round(coalesce(p_amount, v_entry.shipping_amount), 2);
  if v_amount is null then
    raise exception 'No shipping figure on this invoice' using errcode = 'P0001';
  end if;
  if p_amount is not null then
    update public.supplier_ledger l set shipping_amount = v_amount where l.id = v_entry.id;
  end if;
  update public.purchase_orders po set shipping_cost = v_amount where po.id = v_po.id;
  return v_amount;
end;
$$;
revoke all on function public.use_invoice_shipping(uuid, numeric) from public, anon;
grant execute on function public.use_invoice_shipping(uuid, numeric) to authenticated;

-- ---------------------------------------------------------------------------
-- Invoices already read: tie each to its order where that is plain. First
-- the order our app emailed in the same thread, else the one order of that
-- supplier whose reference the email's subject names. Never a guess between
-- two. Their words then say which order, so searching for it finds them.
-- ---------------------------------------------------------------------------

with by_thread as (
  select l.id, min(e.po_id::text)::uuid as po_id
  from public.supplier_ledger l
  join public.purchase_order_emails e
    on e.tenant_id = l.tenant_id and e.gmail_thread_id = l.mail_thread_id
  join public.purchase_orders po on po.id = e.po_id and po.supplier_id = l.supplier_id
  where l.type = 'invoice' and l.source = 'email' and l.purchase_order_id is null
    and l.mail_thread_id is not null
  group by l.id
  having count(distinct e.po_id) = 1
),
by_subject as (
  select l.id, min(po.id::text)::uuid as po_id
  from public.supplier_ledger l
  join public.stock_email_messages m
    on m.tenant_id = l.tenant_id and m.gmail_id = l.mail_message_id
  join public.purchase_orders po
    on po.tenant_id = l.tenant_id and po.supplier_id = l.supplier_id
   and char_length(po.reference) >= 6
   and strpos(upper(m.subject), upper(po.reference)) > 0
  where l.type = 'invoice' and l.source = 'email' and l.purchase_order_id is null
    and l.mail_message_id is not null
    and l.id not in (select id from by_thread)
  group by l.id
  having count(distinct po.id) = 1
),
found as (
  select id, po_id from by_thread
  union all
  select id, po_id from by_subject
)
update public.supplier_ledger l
set purchase_order_id = f.po_id,
    description = case
      when strpos(l.description, po.reference) > 0 then l.description
      else left(l.description || ', for order ' || po.reference, 500)
    end
from found f
join public.purchase_orders po on po.id = f.po_id
where l.id = f.id;
