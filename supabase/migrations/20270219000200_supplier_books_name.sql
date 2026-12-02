-- Stock: the name a supplier goes by in the books.
--
-- Payments read from the books are filed on the supplier whose name matches
-- the books' payee. The books often name a supplier more formally than the
-- shop does ("Studio Supply Co., Ltd" against "Studio Supply"), so a
-- supplier can carry the name the books use (`books_name`), which is matched
-- first. Owners and admins set it on the supplier's Balances page
-- (`set_supplier_books_name`); nothing else writes it.

alter table public.suppliers
  add column books_name text
    check (books_name is null or char_length(btrim(books_name)) between 1 and 120);

create function public.set_supplier_books_name(
  p_tenant_id uuid,
  p_supplier_id uuid,
  p_books_name text
)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.require_manager(p_tenant_id);
  update public.suppliers s
  set books_name = nullif(btrim(regexp_replace(coalesce(p_books_name, ''), '\s+', ' ', 'g')), '')
  where s.id = p_supplier_id and s.tenant_id = p_tenant_id;
  if not found then
    raise exception 'Supplier not found' using errcode = 'P0002';
  end if;
end;
$$;

revoke all on function public.set_supplier_books_name(uuid, uuid, text) from public, anon;
grant execute on function public.set_supplier_books_name(uuid, uuid, text) to authenticated;

-- Payments read from the books, as before, matched on the books' name first.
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
    if r.external_id is null or r.day is null or r.payee is null or r.amount is null
       or r.amount <= 0 or r.amount > 100000000
       or r.kind !~ '^[A-Za-z]{1,30}$' or char_length(r.external_id) > 60 then
      v_unmatched := v_unmatched + 1;
      continue;
    end if;
    -- The name the books use for the supplier first, then the supplier's own name.
    select s.id into v_supplier from public.suppliers s
    where s.tenant_id = p_tenant_id
      and (lower(btrim(coalesce(s.books_name, ''))) = lower(r.payee)
           or lower(btrim(s.name)) = lower(r.payee))
    order by (lower(btrim(coalesce(s.books_name, ''))) = lower(r.payee)) desc,
             (s.archived_at is null) desc, s.created_at
    limit 1;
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
