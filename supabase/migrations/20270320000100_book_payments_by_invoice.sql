-- Stock: payments from the books found by an invoice number.
--
-- A payment the books recorded without a payee (a bank-feed ACH, say: "WF
-- Direct Pay-Payment- <supplier> 10070222") was left out, since payments
-- are matched on the payee's name. Now, when there is no payee or no
-- supplier goes by it, the memo is read for invoice numbers already on a
-- supplier's account: a number of five or more letters and digits, with at
-- least one digit, standing on its own in the memo. If every number found
-- belongs to one supplier, the payment is filed there; if none or more than
-- one, it stays out as before. Nothing else about filing changes.

create or replace function private.ledger_suppliers_in_memo(p_tenant_id uuid, p_memo text)
returns uuid[]
language sql stable security definer set search_path = ''
as $$
  select coalesce(array_agg(distinct l.supplier_id), '{}')
  from public.supplier_ledger l
  where l.tenant_id = p_tenant_id
    and l.type = 'invoice'
    and l.reference ~ '^[A-Za-z0-9-]{5,40}$'
    and l.reference ~ '[0-9]'
    and lower(coalesce(p_memo, '')) ~ ('(^|[^a-z0-9])' || lower(l.reference) || '($|[^a-z0-9])');
$$;
revoke all on function private.ledger_suppliers_in_memo(uuid, text) from public, anon, authenticated;

create or replace function public.import_book_payments(p_tenant_id uuid, p_provider text, p_rows jsonb)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  r record;
  v_supplier uuid;
  v_from date;
  v_key text;
  v_note text;
  v_added int := 0;
  v_changed int := 0;
  v_same int := 0;
  v_unmatched int := 0;
  v_before int := 0;
  v_typed int := 0;
  v_skipped int := 0;
  v_read int := 0;
  v_suppliers uuid[];
begin
  if p_provider is distinct from 'quickbooks' then
    raise exception 'Only the books connection files payments' using errcode = '22023';
  end if;
  if not public.book_payments_wanted(p_tenant_id, p_provider) then
    return jsonb_build_object('off', true);
  end if;
  if jsonb_typeof(coalesce(p_rows, '[]'::jsonb)) <> 'array'
     or jsonb_array_length(coalesce(p_rows, '[]'::jsonb)) > 5000 then
    raise exception 'Bad rows' using errcode = '22023';
  end if;

  for r in
    select nullif(btrim(i.external_id), '') as external_id,
           coalesce(nullif(btrim(i.kind), ''), 'txn') as kind,
           i.date as day, nullif(btrim(i.payee), '') as payee,
           round(i.amount, 2) as amount, left(btrim(coalesce(i.memo, '')), 300) as memo
    from jsonb_to_recordset(coalesce(p_rows, '[]'::jsonb)) as i(
      external_id text, kind text, date date, payee text, amount numeric, memo text)
  loop
    v_read := v_read + 1;
    if r.external_id is null or r.day is null or (r.payee is null and r.memo = '') or r.amount is null
       or r.amount <= 0 or r.amount > 100000000
       or r.kind !~ '^[A-Za-z]{1,30}$' or char_length(r.external_id) > 60 then
      v_unmatched := v_unmatched + 1;
      continue;
    end if;
    -- The name the books use for the supplier first, then the supplier's own name.
    v_supplier := null;
    if r.payee is not null then
      select s.id into v_supplier from public.suppliers s
      where s.tenant_id = p_tenant_id
        and (lower(btrim(coalesce(s.books_name, ''))) = lower(r.payee)
             or lower(btrim(s.name)) = lower(r.payee))
      order by (lower(btrim(coalesce(s.books_name, ''))) = lower(r.payee)) desc,
               (s.archived_at is null) desc, s.created_at
      limit 1;
    end if;
    -- No payee, or one no supplier goes by: an invoice number in the memo
    -- names the supplier, but only when every number found there is one
    -- supplier's own.
    if v_supplier is null and r.memo <> '' then
      v_suppliers := private.ledger_suppliers_in_memo(p_tenant_id, r.memo);
      if cardinality(v_suppliers) = 1 then
        v_supplier := v_suppliers[1];
      end if;
    end if;
    if v_supplier is null then
      v_unmatched := v_unmatched + 1;
      continue;
    end if;
    select min(l.entry_date) into v_from from public.supplier_ledger l
    where l.tenant_id = p_tenant_id and l.supplier_id = v_supplier
      and l.type in ('invoice', 'statement');
    if v_from is null or r.day < v_from then
      v_before := v_before + 1;
      continue;
    end if;
    v_key := 'qbo:' || r.kind || ':' || r.external_id;
    if exists (
      select 1 from public.supplier_ledger_skips k
      where k.tenant_id = p_tenant_id and k.supplier_id = v_supplier and k.external_key = v_key
    ) then
      v_skipped := v_skipped + 1;
      continue;
    end if;
    v_note := left('From your books (QuickBooks)'
      || case when r.memo <> '' then ' · ' || r.memo else '' end, 500);
    if exists (
      select 1 from public.supplier_ledger l
      where l.tenant_id = p_tenant_id and l.supplier_id = v_supplier and l.external_key = v_key
    ) then
      update public.supplier_ledger l
      set entry_date = r.day, amount = r.amount, description = v_note
      where l.tenant_id = p_tenant_id and l.supplier_id = v_supplier and l.external_key = v_key
        and (l.entry_date <> r.day or l.amount <> r.amount or l.description <> v_note);
      if found then v_changed := v_changed + 1; else v_same := v_same + 1; end if;
      continue;
    end if;
    -- Typed in by hand already, or told by the bank's own notice? The same
    -- amount within five days is the same payment.
    if exists (
      select 1 from public.supplier_ledger l
      where l.tenant_id = p_tenant_id and l.supplier_id = v_supplier and l.type = 'payment'
        and (l.external_key is null or l.reported_by = 'bank') and l.amount = r.amount
        and abs(l.entry_date - r.day) <= 5
    ) then
      v_typed := v_typed + 1;
      continue;
    end if;
    insert into public.supplier_ledger
      (tenant_id, supplier_id, type, entry_date, amount, description, source, external_key)
    values (p_tenant_id, v_supplier, 'payment', r.day, r.amount, v_note, 'books', v_key);
    v_added := v_added + 1;
  end loop;
  return jsonb_build_object(
    'read', v_read, 'added', v_added, 'changed', v_changed, 'same', v_same,
    'no_supplier', v_unmatched, 'before_account', v_before, 'typed_already', v_typed,
    'taken_off', v_skipped);
end;
$$;
