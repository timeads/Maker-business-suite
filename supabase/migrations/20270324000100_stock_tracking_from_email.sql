-- Stock: tracking numbers read from suppliers' shipping emails.
--
-- With supplier emails switched on (`stock` / `email_sources`), the daily
-- read also looks, with no model, through each supplier source's mail for
-- tracking numbers (`lib/stock/mail/tracking-email.ts`). A parcel it can tie
-- to one open order is put on that order by itself, with the supplier's
-- estimate as its expected day and, where the items clearly match, what's in
-- it; the rest wait for a person to pick the order or dismiss.
--
-- `stock_tracking_finds` remembers every parcel the read handled, keyed by
-- the message and tracking number, so one put on an order and later taken
-- off by hand is never put back. Only facts are kept: ids, the subject, the
-- supplier's own lines about what's in the parcel, never the message.

create table public.stock_tracking_finds (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  supplier_id uuid not null references public.suppliers (id) on delete cascade,
  message_id text not null check (char_length(message_id) between 1 and 200),
  thread_id text check (char_length(thread_id) <= 200),
  tracking text not null check (char_length(tracking) between 4 and 60),
  carrier text not null default '' check (char_length(carrier) <= 60),
  mode text check (mode in ('sea', 'air')),
  eta date,
  sent_at timestamptz,
  subject text not null default '' check (char_length(subject) <= 300),
  summary text not null default '' check (char_length(summary) <= 400),
  note text not null default '' check (char_length(note) <= 300),
  -- added: put on an order by itself. waiting: for a person. placed: a person
  -- picked the order. dismissed: not an order's parcel. skipped: nothing to do.
  state text not null check (state in ('added', 'waiting', 'placed', 'dismissed', 'skipped')),
  reason text not null default '' check (char_length(reason) <= 300),
  suggestions uuid[] not null default '{}',
  po_ids uuid[] not null default '{}',
  decided_by uuid references auth.users (id) on delete set null,
  decided_at timestamptz,
  created_at timestamptz not null default now(),
  unique (tenant_id, message_id, tracking)
);
create index stock_tracking_finds_waiting_idx
  on public.stock_tracking_finds (tenant_id, created_at desc) where state = 'waiting';

alter table public.stock_tracking_finds enable row level security;
create policy "members read their stock_tracking_finds" on public.stock_tracking_finds
  for select to authenticated
  using (tenant_id in (select private.user_tenant_ids()));
create policy "only people with the tool read it" on public.stock_tracking_finds as restrictive
  for select to authenticated
  using (tenant_id in (select private.tool_tenant_ids(array['stock']::text[])));
create trigger tool_write_guard before insert or update or delete on public.stock_tracking_finds
  for each row execute function private.tool_write_guard('stock');
revoke all on public.stock_tracking_finds from public, anon, authenticated, service_role;
grant select on public.stock_tracking_finds to authenticated, service_role;

-- Puts one parcel on one order (no-op when that number is already on it) and
-- says what's in it where the lines are the order's own. Returns the parcel.
create function private.stock_tracking_put(
  p_tenant_id uuid, p_po_id uuid, p_find public.stock_tracking_finds, p_lines jsonb
)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_id uuid;
  r record;
begin
  select s.id into v_id from public.purchase_order_shipments s
  where s.po_id = p_po_id and s.tracking = p_find.tracking and s.removed_at is null;
  if v_id is not null then
    return null;
  end if;
  insert into public.purchase_order_shipments
    (tenant_id, po_id, carrier, tracking, expected_on, note, created_by)
  values (p_tenant_id, p_po_id, p_find.carrier, p_find.tracking, p_find.eta, p_find.note, auth.uid())
  returning id into v_id;
  for r in
    select x.line_id, sum(x.quantity)::int as quantity
    from jsonb_to_recordset(coalesce(p_lines, '[]'::jsonb)) as x(line_id uuid, quantity int)
    join public.purchase_order_lines l on l.id = x.line_id and l.po_id = p_po_id
    where x.quantity between 1 and 1000000
    group by x.line_id
  loop
    insert into public.purchase_order_shipment_items (tenant_id, shipment_id, po_line_id, quantity)
    values (p_tenant_id, v_id, r.line_id, r.quantity)
    on conflict do nothing;
  end loop;
  return v_id;
end;
$$;
revoke all on function private.stock_tracking_put(uuid, uuid, public.stock_tracking_finds, jsonb) from public;

-- The worker's one writer: what a read found in one supplier's mail.
-- [{"message_id", "thread_id", "tracking", "carrier", "mode", "eta", "sent_at",
--   "subject", "summary", "note", "state", "reason", "suggestions": [po ids],
--   "adds": [{"po_id", "lines": [{"line_id", "quantity"}]}]}]
-- A parcel handled before is left alone. Orders must be this supplier's own.
create function public.file_stock_tracking(p_tenant_id uuid, p_supplier_id uuid, p_finds jsonb)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  f jsonb;
  a jsonb;
  v_find public.stock_tracking_finds;
  v_po uuid;
  v_put uuid;
  v_added int := 0;
  v_waiting int := 0;
  v_pos uuid[];
begin
  if not exists (
    select 1 from public.suppliers s where s.id = p_supplier_id and s.tenant_id = p_tenant_id
  ) then
    raise exception 'Supplier not found' using errcode = 'P0002';
  end if;
  if jsonb_typeof(p_finds) <> 'array' or jsonb_array_length(p_finds) > 500 then
    raise exception 'Send at most 500 finds' using errcode = '22023';
  end if;
  for f in select * from jsonb_array_elements(p_finds)
  loop
    insert into public.stock_tracking_finds as t
      (tenant_id, supplier_id, message_id, thread_id, tracking, carrier, mode, eta, sent_at,
       subject, summary, note, state, reason, suggestions)
    values (
      p_tenant_id, p_supplier_id, left(f ->> 'message_id', 200), left(f ->> 'thread_id', 200),
      upper(btrim(f ->> 'tracking')), left(coalesce(f ->> 'carrier', ''), 60),
      case when f ->> 'mode' in ('sea', 'air') then f ->> 'mode' end,
      case when f ->> 'eta' ~ '^\d{4}-\d{2}-\d{2}$' then (f ->> 'eta')::date end,
      (f ->> 'sent_at')::timestamptz,
      left(coalesce(f ->> 'subject', ''), 300), left(coalesce(f ->> 'summary', ''), 400),
      left(coalesce(f ->> 'note', ''), 300),
      case when f ->> 'state' in ('added', 'waiting', 'skipped') then f ->> 'state' else 'waiting' end,
      left(coalesce(f ->> 'reason', ''), 300),
      coalesce((
        select array_agg(po.id) from public.purchase_orders po
        where po.tenant_id = p_tenant_id and po.supplier_id = p_supplier_id
          and po.id::text in (select jsonb_array_elements_text(coalesce(f -> 'suggestions', '[]')))
      ), '{}')
    )
    on conflict (tenant_id, message_id, tracking) do nothing
    returning * into v_find;
    if v_find.id is null then
      continue;
    end if;
    if v_find.state = 'added' then
      v_pos := '{}';
      for a in select * from jsonb_array_elements(coalesce(f -> 'adds', '[]'))
      loop
        select po.id into v_po from public.purchase_orders po
        where po.tenant_id = p_tenant_id and po.supplier_id = p_supplier_id
          and po.id::text = a ->> 'po_id';
        if v_po is null then
          continue;
        end if;
        v_put := private.stock_tracking_put(p_tenant_id, v_po, v_find, a -> 'lines');
        v_pos := v_pos || v_po;
        if v_put is not null then
          v_added := v_added + 1;
        end if;
      end loop;
      if cardinality(v_pos) = 0 then
        update public.stock_tracking_finds set state = 'waiting',
          reason = 'the order it was meant for is gone'
        where id = v_find.id;
        v_waiting := v_waiting + 1;
      else
        update public.stock_tracking_finds set po_ids = v_pos where id = v_find.id;
      end if;
    elsif v_find.state = 'waiting' then
      v_waiting := v_waiting + 1;
    end if;
    v_find := null;
  end loop;
  return jsonb_build_object('added', v_added, 'waiting', v_waiting);
end;
$$;
revoke all on function public.file_stock_tracking(uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.file_stock_tracking(uuid, uuid, jsonb) to service_role;

-- A person picks the order for a waiting parcel (owners and admins).
create function public.place_stock_tracking(p_find_id uuid, p_po_id uuid)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_find public.stock_tracking_finds;
  v_po uuid;
  v_put uuid;
begin
  select * into v_find from public.stock_tracking_finds where id = p_find_id for update;
  if v_find.id is null then
    raise exception 'Tracking number not found' using errcode = 'P0002';
  end if;
  perform private.require_manager(v_find.tenant_id);
  if v_find.state <> 'waiting' then
    raise exception 'That tracking number has been dealt with already' using errcode = '22023';
  end if;
  select po.id into v_po from public.purchase_orders po
  where po.id = p_po_id and po.tenant_id = v_find.tenant_id;
  if v_po is null then
    raise exception 'Order not found' using errcode = 'P0002';
  end if;
  v_put := private.stock_tracking_put(v_find.tenant_id, v_po, v_find, '[]'::jsonb);
  update public.stock_tracking_finds
  set state = 'placed', po_ids = array[v_po], decided_by = auth.uid(), decided_at = now()
  where id = v_find.id;
  return v_put;
end;
$$;
revoke all on function public.place_stock_tracking(uuid, uuid) from public, anon;
grant execute on function public.place_stock_tracking(uuid, uuid) to authenticated;

-- Not an order's parcel (one sent straight to a customer): never asked again.
create function public.dismiss_stock_tracking(p_find_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_find public.stock_tracking_finds;
begin
  select * into v_find from public.stock_tracking_finds where id = p_find_id for update;
  if v_find.id is null then
    raise exception 'Tracking number not found' using errcode = 'P0002';
  end if;
  perform private.require_manager(v_find.tenant_id);
  if v_find.state <> 'waiting' then
    raise exception 'That tracking number has been dealt with already' using errcode = '22023';
  end if;
  update public.stock_tracking_finds
  set state = 'dismissed', decided_by = auth.uid(), decided_at = now()
  where id = v_find.id;
end;
$$;
revoke all on function public.dismiss_stock_tracking(uuid) from public, anon;
grant execute on function public.dismiss_stock_tracking(uuid) to authenticated;
