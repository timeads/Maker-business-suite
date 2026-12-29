-- Two invoices from one supplier can carry one number (a supplier gives two
-- proformas the same day's number). Until now the second overwrote the first
-- ("newest copy wins"), and inside one email the reader kept only one. Now:
--
-- * file_email_entries: the same number on the same total is the same invoice
--   (as before); on a DIFFERENT total it is filed as its own bill, and every
--   bill under that number is marked to check. Nothing is overwritten.
-- * remove_ledger_entry: taking an emailed invoice off remembers its number AND
--   total ("ref:inv:<number>:<cents>"), so the other bill under that number can
--   still come in. Keys written before this (number only) still keep theirs out.
-- * set_ledger_invoice_order: a manager says which order an invoice bills, or
--   that it bills none. Only that supplier's own orders, never a cancelled one.

create or replace function public.file_email_entries(
  p_tenant_id uuid,
  p_message jsonb,
  p_entries jsonb,
  p_read_id uuid default null,
  p_pending_id uuid default null,
  p_confirm boolean default true,
  p_actor uuid default null
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  r record;
  v_row public.supplier_ledger;
  v_key text := nullif(p_message ->> 'message_key', '');
  v_route text := p_message ->> 'route';
  v_gmail text := nullif(p_message ->> 'gmail_id', '');
  v_thread text := nullif(p_message ->> 'thread_id', '');
  v_supplier uuid := nullif(p_message ->> 'supplier_id', '')::uuid;
  v_results jsonb := '[]'::jsonb;
  v_outcome text;
  v_detail text;
  v_id uuid;
  v_anchor date;
  v_date date;
  v_cents text;
  v_also text;
  v_ref text;
  v_note text;
  v_wrote int := 0;
  v_check int := 0;
  v_message_outcome text;
begin
  if jsonb_typeof(coalesce(p_entries, '[]'::jsonb)) <> 'array'
     or jsonb_array_length(coalesce(p_entries, '[]'::jsonb)) > 40 then
    raise exception 'Bad entries' using errcode = '22023';
  end if;
  if p_message is not null and (v_key is null or v_route not in ('gmail', 'forward')) then
    raise exception 'Bad message' using errcode = '22023';
  end if;
  if v_supplier is not null and not exists (
    select 1 from public.suppliers s where s.id = v_supplier and s.tenant_id = p_tenant_id
  ) then
    raise exception 'Supplier not found' using errcode = 'P0002';
  end if;
  if p_pending_id is not null and not exists (
    select 1 from public.stock_email_pending p
    where p.id = p_pending_id and p.tenant_id = p_tenant_id
      and p.message_key is not distinct from v_key
  ) then
    raise exception 'That message is not waiting' using errcode = 'P0002';
  end if;
  -- The same message a second time files nothing.
  if v_key is not null and p_pending_id is null and coalesce(p_confirm, true) and exists (
    select 1 from public.stock_email_messages m
    where m.tenant_id = p_tenant_id and m.message_key = v_key
  ) then
    return jsonb_build_object('repeated', true, 'outcome', null, 'results', '[]'::jsonb);
  end if;

  begin
    for r in
      select e.supplier_id, lower(e.type) as type, e.entry_date,
             case when lower(e.type) = 'statement' then 0 else round(coalesce(e.amount, 0), 2) end
               as amount,
             case when lower(e.type) = 'statement' then round(e.stated_balance, 2) end
               as stated_balance,
             nullif(left(btrim(coalesce(e.reference, '')), 80), '') as reference,
             left(btrim(coalesce(e.description, '')), 500) as description,
             e.external_key, coalesce(e.needs_review, false) as needs_review,
             nullif(left(btrim(coalesce(e.review_note, '')), 500), '') as review_note,
             e.reported_by
      from jsonb_to_recordset(coalesce(p_entries, '[]'::jsonb)) as e(
        supplier_id uuid, type text, entry_date date, amount numeric, stated_balance numeric,
        reference text, description text, external_key text, needs_review boolean,
        review_note text, reported_by text)
      -- Statements first: what they cover is then left out in the same go.
      order by (lower(e.type) = 'statement') desc, e.entry_date, e.external_key
    loop
      if r.type not in ('statement', 'invoice', 'payment') or r.entry_date is null
         or r.entry_date < date '2000-01-01' or r.entry_date > current_date + 1
         or (r.type <> 'statement' and (r.amount <= 0 or r.amount > 100000000))
         or (r.type = 'statement'
             and (r.stated_balance is null or abs(r.stated_balance) > 100000000))
         or (r.type = 'invoice' and r.reference is null)
         or r.external_key is null or char_length(r.external_key) > 120
         or (r.reported_by is not null
             and (r.type <> 'payment' or r.reported_by not in ('supplier', 'bank')))
         -- A key belongs to its message: nothing can be filed under another's.
         or (v_key is not null and left(r.external_key, char_length(v_key) + 6) <> 'mail:' || v_key || ':')
         or (v_key is null and r.external_key !~ '^upload:[0-9a-f]{16,64}:') then
        raise exception 'That entry is not valid' using errcode = '22023';
      end if;
      if not exists (
        select 1 from public.suppliers s where s.id = r.supplier_id and s.tenant_id = p_tenant_id
      ) then
        raise exception 'Supplier not found' using errcode = 'P0002';
      end if;
      -- One supplier's account at a time, so two reads can't both add the same thing.
      perform 1 from public.suppliers s where s.id = r.supplier_id for update;

      v_outcome := null;
      v_detail := null;
      v_id := null;
      v_ref := case when r.type = 'invoice' then private.ledger_ref_key(r.reference) end;
      v_cents := (round(r.amount * 100))::bigint::text;
      v_also := null;
      select max(l.entry_date) into v_anchor from public.supplier_ledger l
      where l.tenant_id = p_tenant_id and l.supplier_id = r.supplier_id and l.type = 'statement';

      if exists (
        select 1 from public.supplier_ledger_skips k
        where k.tenant_id = p_tenant_id and k.supplier_id = r.supplier_id
          and (k.external_key = r.external_key
               or (v_ref is not null and v_ref <> ''
                   and k.external_key in (left('ref:inv:' || v_ref, 120),
                                          left('ref:inv:' || v_ref || ':' || v_cents, 120))))
      ) then
        v_outcome := 'taken_off';
      elsif exists (
        select 1 from public.supplier_ledger l
        where l.tenant_id = p_tenant_id and l.supplier_id = r.supplier_id
          and l.external_key = r.external_key
      ) then
        v_outcome := 'same';
      elsif r.type = 'statement' then
        if exists (
          select 1 from public.supplier_ledger l
          where l.tenant_id = p_tenant_id and l.supplier_id = r.supplier_id
            and l.type = 'statement' and l.entry_date = r.entry_date
            and l.stated_balance = r.stated_balance
        ) then
          v_outcome := 'same';
        elsif v_anchor is not null and r.entry_date < v_anchor then
          v_outcome := 'older_statement';
          v_detail := v_anchor::text;
        end if;
      elsif r.type = 'invoice' then
        -- The same number on the same total is the same invoice, wherever it
        -- came from; it keeps the date it was first billed, so a copy sent
        -- again never moves past a statement that already counted it.
        select l.* into v_row from public.supplier_ledger l
        where l.tenant_id = p_tenant_id and l.supplier_id = r.supplier_id and l.type = 'invoice'
          and private.ledger_ref_key(l.reference) = v_ref and l.amount = r.amount
        order by l.created_at limit 1;
        v_date := least(r.entry_date, v_row.entry_date);
        if v_anchor is not null and v_date <= v_anchor then
          v_outcome := 'covered';
          v_detail := v_anchor::text;
        elsif v_row.id is not null then
          v_outcome := 'same';
          v_id := v_row.id;
        elsif exists (
          select 1 from public.supplier_ledger l
          where l.tenant_id = p_tenant_id and l.supplier_id = r.supplier_id and l.type = 'invoice'
            and private.ledger_ref_key(l.reference) = v_ref
        ) then
          -- The same number on a different total: some suppliers give two bills
          -- one number. Both are kept and both are to check; a person takes one
          -- off if it only replaced the other. Nothing is overwritten.
          v_also := left('Another invoice numbered ' || r.reference || ' is on the account for a '
            || 'different total. Both are kept: check they''re separate bills, and take one '
            || 'off if it only replaces the other.', 500);
          update public.supplier_ledger l
          set needs_review = true,
              review_note = left(coalesce(nullif(l.review_note, '') || ' ', '')
                || 'Another invoice numbered ' || r.reference || ' came in for '
                || r.amount::text || '. Both are kept: check they''re separate bills, and take '
                || 'one off if it only replaces the other.', 500)
          where l.tenant_id = p_tenant_id and l.supplier_id = r.supplier_id and l.type = 'invoice'
            and private.ledger_ref_key(l.reference) = v_ref
            and not l.needs_review;
          v_wrote := v_wrote + 1;
        end if;
      else
        if v_anchor is not null and r.entry_date <= v_anchor then
          v_outcome := 'covered';
          v_detail := v_anchor::text;
        elsif exists (
          select 1 from public.supplier_ledger l
          where l.tenant_id = p_tenant_id and l.supplier_id = r.supplier_id
            and l.type = 'payment' and l.amount = r.amount
            and (
              -- Written down by hand already: the same amount within five days.
              (l.source in ('manual', 'import') and abs(l.entry_date - r.entry_date) <= 5)
              -- Seen from our side twice: the bank's notice and the books.
              or (r.reported_by = 'bank' and l.source = 'books'
                  and abs(l.entry_date - r.entry_date) <= 5)
              -- The same notice arriving by another road, under another key.
              or (l.source in ('email', 'upload') and l.entry_date = r.entry_date
                  and l.reported_by is not distinct from r.reported_by))
        ) then
          v_outcome := 'have_already';
        end if;
      end if;

      if v_outcome is null then
        insert into public.supplier_ledger
          (tenant_id, supplier_id, type, entry_date, amount, stated_balance, reference,
           description, source, external_key, needs_review, review_note, reported_by,
           mail_route, mail_message_id, mail_thread_id, created_by)
        values
          (p_tenant_id, r.supplier_id, r.type, r.entry_date, r.amount, r.stated_balance,
           r.reference, r.description, case when v_key is null then 'upload' else 'email' end,
           r.external_key, r.needs_review or v_also is not null,
           case
             when r.needs_review and v_also is not null
               then left(coalesce(nullif(r.review_note, '') || ' ', '') || v_also, 500)
             when v_also is not null then v_also
             when r.needs_review then r.review_note
           end,
           r.reported_by, case when v_key is not null then v_route end,
           case when v_key is not null then v_gmail end,
           case when v_key is not null then v_thread end, p_actor)
        returning id into v_id;
        v_outcome := 'added';
        v_wrote := v_wrote + 1;
        if r.needs_review or v_also is not null then v_check := v_check + 1; end if;
      end if;
      v_results := v_results || jsonb_build_object(
        'external_key', r.external_key, 'outcome', v_outcome, 'detail', v_detail, 'id', v_id);
    end loop;

    v_message_outcome := case
      when v_check > 0 then 'to_check'
      when v_wrote > 0 then 'filed'
      when p_message -> 'pending' is not null and jsonb_typeof(p_message -> 'pending') = 'object'
        then 'unassigned'
      else 'skipped' end;

    if v_key is not null then
      if p_pending_id is not null then
        delete from public.stock_email_pending p
        where p.id = p_pending_id and p.tenant_id = p_tenant_id;
        update public.stock_email_messages m
        set outcome = v_message_outcome, supplier_id = v_supplier
        where m.tenant_id = p_tenant_id and m.message_key = v_key;
      else
        insert into public.stock_email_messages
          (tenant_id, message_key, route, gmail_id, thread_id, sent_at, sender, subject,
           supplier_id, outcome, notes, read_id)
        values
          (p_tenant_id, v_key, v_route, v_gmail, v_thread,
           nullif(p_message ->> 'sent_at', '')::timestamptz,
           left(coalesce(p_message ->> 'sender', ''), 200),
           left(coalesce(p_message ->> 'subject', ''), 300),
           v_supplier, v_message_outcome,
           coalesce(
             (select jsonb_agg(s.e) from (
                select e from jsonb_array_elements(
                  case when jsonb_typeof(p_message -> 'notes') = 'array'
                       then p_message -> 'notes' else '[]'::jsonb end) e limit 30) s),
             '[]'::jsonb),
           p_read_id)
        on conflict (tenant_id, message_key) do nothing;
        if v_message_outcome = 'unassigned' then
          insert into public.stock_email_pending
            (tenant_id, message_key, sent_day, sender, subject, documents)
          values
            (p_tenant_id, v_key, (p_message -> 'pending' ->> 'sent_day')::date,
             left(coalesce(p_message ->> 'sender', ''), 200),
             left(coalesce(p_message ->> 'subject', ''), 300),
             p_message -> 'pending' -> 'documents')
          on conflict (tenant_id, message_key) do nothing;
        end if;
      end if;
    end if;

    if not coalesce(p_confirm, true) then
      raise exception 'look' using errcode = 'MAILK';
    end if;
  exception when sqlstate 'MAILK' then
    null;
  end;
  return jsonb_build_object(
    'repeated', false, 'outcome', v_message_outcome, 'results', v_results);
end;
$$;

create or replace function public.remove_ledger_entry(p_tenant_id uuid, p_entry_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_row public.supplier_ledger;
  v_ref text;
begin
  perform private.require_manager(p_tenant_id);
  delete from public.supplier_ledger l where l.id = p_entry_id and l.tenant_id = p_tenant_id
  returning * into v_row;
  if not found then
    raise exception 'Entry not found' using errcode = 'P0002';
  end if;
  if v_row.external_key is not null then
    insert into public.supplier_ledger_skips (tenant_id, supplier_id, external_key, skipped_by)
    values (v_row.tenant_id, v_row.supplier_id, v_row.external_key, (select auth.uid()))
    on conflict do nothing;
  end if;
  v_ref := private.ledger_ref_key(v_row.reference);
  if v_row.source in ('email', 'upload') and v_row.type = 'invoice' and v_ref <> '' then
    insert into public.supplier_ledger_skips (tenant_id, supplier_id, external_key, skipped_by)
    values (v_row.tenant_id, v_row.supplier_id,
            left('ref:inv:' || v_ref || ':' || (round(v_row.amount * 100))::bigint::text, 120),
            (select auth.uid()))
    on conflict do nothing;
  end if;
end;
$$;

create or replace function public.set_ledger_invoice_order(
  p_tenant_id uuid,
  p_entry_id uuid,
  p_po_id uuid
)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_row public.supplier_ledger;
begin
  perform private.require_manager(p_tenant_id);
  select l.* into v_row from public.supplier_ledger l
  where l.id = p_entry_id and l.tenant_id = p_tenant_id
  for update;
  if not found or v_row.type <> 'invoice' then
    raise exception 'Invoice not found' using errcode = 'P0002';
  end if;
  if p_po_id is not null and not exists (
    select 1 from public.purchase_orders po
    where po.id = p_po_id and po.tenant_id = p_tenant_id
      and po.supplier_id = v_row.supplier_id and po.status <> 'cancelled'
  ) then
    raise exception 'That order isn''t one of this supplier''s' using errcode = 'P0002';
  end if;
  update public.supplier_ledger l set purchase_order_id = p_po_id where l.id = v_row.id;
end;
$$;
revoke all on function public.set_ledger_invoice_order(uuid, uuid, uuid) from public, anon;
grant execute on function public.set_ledger_invoice_order(uuid, uuid, uuid) to authenticated;
