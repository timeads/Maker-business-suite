-- Michaels Marketplace, third stage: orders in, confirmed, tracking back.
--
-- For a workspace that switches it on (config `michaels` / `settings`:
-- `jobs.bring_in`, `jobs.confirm`, `jobs.tracking`, and an `orders_from` time
-- that has passed), each look:
--   * finds each recent Michaels order in the shop (ours, or one another app
--     brought in: by its source identifier, tag or note) and links it. This
--     is only a read of the shop and happens whatever the switches say, so
--     the page shows which orders are already in the shop before anything is
--     switched on;
--   * brings an open order placed since `orders_from` that isn't in the shop
--     into it as a paid order, ONCE: `begin_michaels_import` claims it under
--     the order's row lock, the worker asks the shop once, and
--     `finish_michaels_import` writes down how it went. A claim never
--     finished, or an answer never heard, is `unsure` and never tried again
--     by itself: a person presses "Try again" (`retry_michaels_import`);
--   * confirms linked orders on Michaels (`note_michaels_confirms`);
--   * tells Michaels each new shipment the shop has for a linked order, once
--     per shop fulfilment (`michaels_shipments`, `begin_michaels_shipment` /
--     `finish_michaels_shipment`). A tracking number Michaels already has is
--     written down as already there and never sent.
--
-- The database decides whether any of it may happen (`michaels_orders_blocked`):
-- the same stops as stock (no listings yet, more than a tenth unmatched,
-- not connected and switched on), plus the cut-over time, each job's own
-- switch, and for bringing orders in, the shop's write_orders permission.
--
-- Nothing about a buyer is kept here either: the name and address go from
-- Michaels to the shop in the worker's memory and are never written down.

-- ---------------------------------------------------------------------------
-- Orders: what the shop has, and how bringing it in went
-- ---------------------------------------------------------------------------

alter table public.michaels_orders drop constraint michaels_orders_state_check;
alter table public.michaels_orders add constraint michaels_orders_state_check
  check (state in ('observed', 'linked', 'imported'));

alter table public.michaels_orders
  -- The shop's order, once found or made (an Admin API id and its "#1234").
  add column shop_order_id text
    check (shop_order_id is null or shop_order_id ~ '^gid://shopify/Order/[0-9]{1,20}$'),
  add column shop_order_name text
    check (shop_order_name is null or char_length(shop_order_name) <= 40),
  add column linked_at timestamptz,
  -- Bringing it in: claimed (asked the shop, no answer written yet), failed
  -- (the shop said no; nothing was made, so a later look may try again, up
  -- to three tries), unsure (no clear answer: never tried again by itself).
  add column import_state text
    check (import_state is null or import_state in ('claimed', 'failed', 'unsure')),
  add column import_tries int not null default 0 check (import_tries between 0 and 100),
  add column import_claimed_at timestamptz,
  add column import_error text check (import_error is null or char_length(import_error) <= 500),
  -- A person said "bring this one in" for an order placed before the start time.
  add column import_by_hand boolean not null default false,
  add column confirmed_at timestamptz,
  add column confirm_error text check (confirm_error is null or char_length(confirm_error) <= 500),
  -- What a person needs to look at, from the latest look that read the order.
  add column attention text check (attention is null or char_length(attention) <= 500),
  add column attention_at timestamptz;

create index michaels_orders_attention_idx
  on public.michaels_orders (tenant_id) where attention is not null;

-- ---------------------------------------------------------------------------
-- Shipments told to Michaels, one per shop fulfilment
-- ---------------------------------------------------------------------------

create table public.michaels_shipments (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  order_id uuid not null references public.michaels_orders (id) on delete cascade,
  shop_fulfillment_id text not null
    check (shop_fulfillment_id ~ '^gid://shopify/Fulfillment/[0-9]{1,20}$'),
  carrier text check (carrier is null or char_length(carrier) <= 40),
  tracking_number text check (tracking_number is null or char_length(tracking_number) <= 64),
  -- [{"order_item_id", "quantity"}]: what this shipment carried, by Michaels line.
  items jsonb not null default '[]'::jsonb check (jsonb_typeof(items) = 'array'),
  -- sending: asked Michaels, no answer written yet. sent: Michaels took it.
  -- already: Michaels had this tracking number before we asked (sent by
  -- another app), so nothing was sent. failed: Michaels said no (tried again
  -- by a later look, three tries in all). unsure: no clear answer, never sent
  -- again by itself.
  state text not null check (state in ('sending', 'sent', 'already', 'failed', 'unsure')),
  tries int not null default 1 check (tries between 0 and 100),
  error text check (error is null or char_length(error) <= 500),
  created_at timestamptz not null default now(),
  finished_at timestamptz,
  unique (tenant_id, shop_fulfillment_id)
);
create index michaels_shipments_order_idx on public.michaels_shipments (tenant_id, order_id);

alter table public.michaels_shipments enable row level security;
create policy "members read their michaels_shipments" on public.michaels_shipments
  for select to authenticated using (tenant_id in (select private.user_tenant_ids()));
create policy "only people with the tool read it" on public.michaels_shipments as restrictive
  for select to authenticated
  using (tenant_id in (select private.tool_tenant_ids(array['stock']::text[])));
create trigger tool_write_guard before insert or update or delete on public.michaels_shipments
  for each row execute function private.tool_write_guard('stock');
revoke all on public.michaels_shipments from public, anon, authenticated, service_role;
grant select on public.michaels_shipments to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- The switches
-- ---------------------------------------------------------------------------

-- Can the shop take new orders from this app?
create function private.shop_can_create_orders(p_tenant_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.connections c
    where c.tenant_id = p_tenant_id and c.provider = 'shopify' and c.status = 'active'
      and 'write_orders' = any (c.scopes));
$$;
revoke all on function private.shop_can_create_orders(uuid) from public;

-- The orders start time from the settings, or null when there is none or it
-- can't be read.
create function private.michaels_orders_from(p_body jsonb)
returns timestamptz
language plpgsql immutable set search_path = ''
as $$
begin
  if p_body ->> 'orders_from' is null then
    return null;
  end if;
  return (p_body ->> 'orders_from')::timestamptz;
exception when others then
  return null;
end;
$$;
revoke all on function private.michaels_orders_from(jsonb) from public;

-- Why one order job may not run for a workspace now, or null when it may.
-- p_job is 'bring_in', 'confirm' or 'tracking'. Answers:
--   no_scan / unmatched  as for stock: no listings yet, or more than a tenth
--                        unmatched
--   watch_only           Michaels isn't connected and switched on, or the
--                        orders start time is missing or still ahead
--   switched_off         that job's own switch is off (or reading orders is)
--   no_permission        bringing in only: the shop hasn't allowed new orders
create function public.michaels_orders_blocked(p_tenant_id uuid, p_job text)
returns text
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_total int;
  v_unmatched int;
  v_body jsonb;
  v_from timestamptz;
begin
  if p_job is null or p_job not in ('bring_in', 'confirm', 'tracking') then
    raise exception 'Unknown job' using errcode = '22023';
  end if;
  select count(*), count(*) filter (where l.stock_item_id is null)
  into v_total, v_unmatched
  from public.michaels_listings l where l.tenant_id = p_tenant_id;
  if v_total = 0 then
    return 'no_scan';
  end if;
  if v_unmatched * 10 > v_total then
    return 'unmatched';
  end if;
  if not private.michaels_on(p_tenant_id) then
    return 'watch_only';
  end if;
  select c.body into v_body from public.configs c
  where c.tenant_id = p_tenant_id and c.module = 'michaels' and c.key = 'settings';
  v_from := private.michaels_orders_from(v_body);
  if v_from is null or v_from > now() then
    return 'watch_only';
  end if;
  if v_body -> 'jobs' -> 'orders' = 'false'::jsonb
     or v_body -> 'jobs' -> p_job is distinct from 'true'::jsonb then
    return 'switched_off';
  end if;
  if p_job = 'bring_in' and not private.shop_can_create_orders(p_tenant_id) then
    return 'no_permission';
  end if;
  return null;
end;
$$;

-- ---------------------------------------------------------------------------
-- Linking an order to the shop's (a read of the shop: allowed in any mode)
-- ---------------------------------------------------------------------------

-- The shop has this order already. One the suite claimed and then found is
-- the suite's own ('imported'); anything else another app made ('linked').
-- Returns whether anything changed.
create function public.link_michaels_order(
  p_tenant_id uuid, p_run_id uuid, p_order_number text, p_shop_order_id text,
  p_shop_order_name text
)
returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v_order public.michaels_orders;
begin
  if not exists (
    select 1 from public.michaels_runs r
    where r.id = p_run_id and r.tenant_id = p_tenant_id and r.status = 'running'
  ) then
    raise exception 'That look is not underway' using errcode = 'P0002';
  end if;
  if p_shop_order_id is null or p_shop_order_id !~ '^gid://shopify/Order/[0-9]{1,20}$' then
    raise exception 'Bad shop order' using errcode = '22023';
  end if;
  select * into v_order from public.michaels_orders o
  where o.tenant_id = p_tenant_id and o.order_number = p_order_number for update;
  if not found or v_order.shop_order_id is not null then
    return false;
  end if;
  update public.michaels_orders o set
    shop_order_id = p_shop_order_id,
    shop_order_name = left(nullif(btrim(p_shop_order_name), ''), 40),
    linked_at = now(),
    state = case when v_order.import_state is not null then 'imported' else 'linked' end,
    import_state = null,
    import_error = null
  where o.id = v_order.id;
  return true;
end;
$$;

-- ---------------------------------------------------------------------------
-- Bringing an order in, once
-- ---------------------------------------------------------------------------

-- Asked right before the worker asks the shop to make an order. Returns null
-- and claims the order, or why not:
--   the job's blocked answer (see michaels_orders_blocked), or
--   in_shop      it is linked already
--   not_open     Michaels no longer has it waiting to ship
--   before_start placed before the orders start time, and no person said
--                to bring it in
--   claimed      an earlier try never wrote down its answer
--   unsure       an earlier try had no clear answer
--   tries        three tries the shop turned down
create function public.begin_michaels_import(p_tenant_id uuid, p_run_id uuid, p_order_number text)
returns text
language plpgsql security definer set search_path = ''
as $$
declare
  v_order public.michaels_orders;
  v_blocked text;
  v_from timestamptz;
begin
  if not exists (
    select 1 from public.michaels_runs r
    where r.id = p_run_id and r.tenant_id = p_tenant_id and r.status = 'running'
  ) then
    raise exception 'That look is not underway' using errcode = 'P0002';
  end if;
  select * into v_order from public.michaels_orders o
  where o.tenant_id = p_tenant_id and o.order_number = p_order_number for update;
  if not found then
    raise exception 'No such order' using errcode = 'P0002';
  end if;
  v_blocked := public.michaels_orders_blocked(p_tenant_id, 'bring_in');
  if v_blocked is not null then
    return v_blocked;
  end if;
  if v_order.shop_order_id is not null then
    return 'in_shop';
  end if;
  if v_order.status not in ('PENDING_CONFIRMATION', 'READY_TO_SHIP', 'PARTIAL_FULFILLED') then
    return 'not_open';
  end if;
  select private.michaels_orders_from(c.body) into v_from from public.configs c
  where c.tenant_id = p_tenant_id and c.module = 'michaels' and c.key = 'settings';
  if not v_order.import_by_hand and (v_order.placed_at is null or v_order.placed_at < v_from) then
    return 'before_start';
  end if;
  if v_order.import_state = 'claimed' then
    return 'claimed';
  end if;
  if v_order.import_state = 'unsure' then
    return 'unsure';
  end if;
  if v_order.import_state = 'failed' and v_order.import_tries >= 3 then
    return 'tries';
  end if;
  update public.michaels_orders o set
    import_state = 'claimed', import_claimed_at = now(), import_tries = o.import_tries + 1
  where o.id = v_order.id;
  return null;
end;
$$;

-- How asking the shop went: done (with the shop's order), failed (the shop
-- said no, nothing was made) or unsure (no clear answer).
create function public.finish_michaels_import(
  p_tenant_id uuid, p_order_number text, p_outcome text, p_shop_order_id text,
  p_shop_order_name text, p_error text
)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_order public.michaels_orders;
begin
  if p_outcome is null or p_outcome not in ('done', 'failed', 'unsure') then
    raise exception 'Unknown outcome' using errcode = '22023';
  end if;
  select * into v_order from public.michaels_orders o
  where o.tenant_id = p_tenant_id and o.order_number = p_order_number for update;
  if not found or v_order.import_state is distinct from 'claimed' then
    raise exception 'That order is not being brought in' using errcode = 'P0002';
  end if;
  if p_outcome = 'done' then
    if p_shop_order_id is null or p_shop_order_id !~ '^gid://shopify/Order/[0-9]{1,20}$' then
      raise exception 'Bad shop order' using errcode = '22023';
    end if;
    update public.michaels_orders o set
      shop_order_id = p_shop_order_id,
      shop_order_name = left(nullif(btrim(p_shop_order_name), ''), 40),
      linked_at = now(), state = 'imported',
      import_state = null, import_error = null, attention = null, attention_at = null
    where o.id = v_order.id;
  else
    update public.michaels_orders o set
      import_state = p_outcome,
      import_error = left(coalesce(nullif(btrim(p_error), ''), 'No reason given'), 500)
    where o.id = v_order.id;
  end if;
end;
$$;

-- A person's "Try again" (owners and admins): an order that was unsure, never
-- finished, turned down three times, or placed before the start time may be
-- brought in by the next look. The person has checked the shop first: the
-- next look still searches it before making anything.
create function public.retry_michaels_import(p_tenant_id uuid, p_order_number text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_order public.michaels_orders;
begin
  perform private.require_manager(p_tenant_id);
  select * into v_order from public.michaels_orders o
  where o.tenant_id = p_tenant_id and o.order_number = p_order_number for update;
  if not found then
    raise exception 'no_order' using errcode = 'P0001';
  end if;
  if v_order.shop_order_id is not null then
    raise exception 'in_shop' using errcode = 'P0001';
  end if;
  update public.michaels_orders o set
    import_state = null, import_tries = 0, import_error = null, import_by_hand = true
  where o.id = v_order.id;
  perform private.log_audit(p_tenant_id, 'michaels.import_retry', 'michaels_order',
                            left(p_order_number, 80));
end;
$$;

-- ---------------------------------------------------------------------------
-- Confirming on Michaels
-- ---------------------------------------------------------------------------

-- What a look's confirm call said, per order: [{"order_number", "error"}].
create function public.note_michaels_confirms(p_tenant_id uuid, p_run_id uuid, p_rows jsonb)
returns int
language plpgsql security definer set search_path = ''
as $$
declare
  v_count int;
begin
  if not exists (
    select 1 from public.michaels_runs r
    where r.id = p_run_id and r.tenant_id = p_tenant_id and r.status = 'running'
  ) then
    raise exception 'That look is not underway' using errcode = 'P0002';
  end if;
  if jsonb_typeof(coalesce(p_rows, '[]'::jsonb)) <> 'array'
     or jsonb_array_length(coalesce(p_rows, '[]'::jsonb)) > 2000 then
    raise exception 'Bad rows' using errcode = '22023';
  end if;
  update public.michaels_orders o set
    confirmed_at = case when r.error is null then now() else o.confirmed_at end,
    confirm_error = left(nullif(btrim(r.error), ''), 500)
  from jsonb_to_recordset(coalesce(p_rows, '[]'::jsonb)) as r(order_number text, error text)
  where o.tenant_id = p_tenant_id and o.order_number = r.order_number
    and o.shop_order_id is not null;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- ---------------------------------------------------------------------------
-- Tracking back to Michaels, once per shop fulfilment
-- ---------------------------------------------------------------------------

-- Asked right before telling Michaels about one shop fulfilment. Returns
-- {"id"} to go ahead (the shipment row, now 'sending'), or {"blocked"}: the
-- job's blocked answer, 'no_order' (not linked to the shop), or 'known'
-- (written down already: sent, already there, unsure, still sending, or
-- turned down three times; "state" and "tries" say which).
create function public.begin_michaels_shipment(
  p_tenant_id uuid, p_run_id uuid, p_order_number text, p_fulfillment_id text,
  p_carrier text, p_tracking text, p_items jsonb
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_order public.michaels_orders;
  v_blocked text;
  v_ship public.michaels_shipments;
  v_id uuid;
begin
  if not exists (
    select 1 from public.michaels_runs r
    where r.id = p_run_id and r.tenant_id = p_tenant_id and r.status = 'running'
  ) then
    raise exception 'That look is not underway' using errcode = 'P0002';
  end if;
  if p_fulfillment_id is null or p_fulfillment_id !~ '^gid://shopify/Fulfillment/[0-9]{1,20}$'
     or p_tracking is null or p_tracking !~ '^[0-9A-Za-z_-]{1,64}$'
     or jsonb_typeof(coalesce(p_items, 'null'::jsonb)) <> 'array' then
    raise exception 'Bad shipment' using errcode = '22023';
  end if;
  v_blocked := public.michaels_orders_blocked(p_tenant_id, 'tracking');
  if v_blocked is not null then
    return jsonb_build_object('blocked', v_blocked);
  end if;
  select * into v_order from public.michaels_orders o
  where o.tenant_id = p_tenant_id and o.order_number = p_order_number for update;
  if not found or v_order.shop_order_id is null then
    return jsonb_build_object('blocked', 'no_order');
  end if;
  select * into v_ship from public.michaels_shipments s
  where s.tenant_id = p_tenant_id and s.shop_fulfillment_id = p_fulfillment_id for update;
  if found then
    if v_ship.state <> 'failed' or v_ship.tries >= 3 then
      return jsonb_build_object('blocked', 'known', 'state', v_ship.state, 'tries', v_ship.tries);
    end if;
    update public.michaels_shipments s set
      state = 'sending', tries = s.tries + 1, carrier = left(p_carrier, 40),
      tracking_number = p_tracking, items = p_items, error = null, finished_at = null
    where s.id = v_ship.id;
    return jsonb_build_object('id', v_ship.id);
  end if;
  insert into public.michaels_shipments
    (tenant_id, order_id, shop_fulfillment_id, carrier, tracking_number, items, state)
  values
    (p_tenant_id, v_order.id, p_fulfillment_id, left(p_carrier, 40), p_tracking, p_items, 'sending')
  returning id into v_id;
  return jsonb_build_object('id', v_id);
end;
$$;

-- How telling Michaels went: sent, failed (Michaels said no) or unsure.
create function public.finish_michaels_shipment(
  p_tenant_id uuid, p_shipment_id uuid, p_outcome text, p_error text
)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if p_outcome is null or p_outcome not in ('sent', 'failed', 'unsure') then
    raise exception 'Unknown outcome' using errcode = '22023';
  end if;
  update public.michaels_shipments s set
    state = p_outcome, finished_at = now(),
    error = case when p_outcome = 'sent' then null
                 else left(coalesce(nullif(btrim(p_error), ''), 'No reason given'), 500) end
  where s.id = p_shipment_id and s.tenant_id = p_tenant_id and s.state = 'sending';
  if not found then
    raise exception 'That shipment is not being sent' using errcode = 'P0002';
  end if;
end;
$$;

-- Michaels already shows this fulfilment's tracking number. One we never
-- wrote down is 'already' (another app told Michaels); one we were unsure
-- about, or that failed, went after all ('sent'). Allowed in any mode: it
-- only writes down what Michaels shows.
create function public.note_michaels_shipment_seen(
  p_tenant_id uuid, p_run_id uuid, p_order_number text, p_fulfillment_id text,
  p_carrier text, p_tracking text
)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_order_id uuid;
begin
  if not exists (
    select 1 from public.michaels_runs r
    where r.id = p_run_id and r.tenant_id = p_tenant_id and r.status = 'running'
  ) then
    raise exception 'That look is not underway' using errcode = 'P0002';
  end if;
  if p_fulfillment_id is null or p_fulfillment_id !~ '^gid://shopify/Fulfillment/[0-9]{1,20}$' then
    raise exception 'Bad shipment' using errcode = '22023';
  end if;
  select o.id into v_order_id from public.michaels_orders o
  where o.tenant_id = p_tenant_id and o.order_number = p_order_number
    and o.shop_order_id is not null;
  if v_order_id is null then
    return;
  end if;
  insert into public.michaels_shipments as s
    (tenant_id, order_id, shop_fulfillment_id, carrier, tracking_number, state, tries, finished_at)
  values
    (p_tenant_id, v_order_id, p_fulfillment_id, left(p_carrier, 40),
     left(p_tracking, 64), 'already', 0, now())
  on conflict (tenant_id, shop_fulfillment_id) do update set
    state = case when s.state in ('unsure', 'failed', 'sending') then 'sent' else s.state end,
    error = case when s.state in ('unsure', 'failed', 'sending') then null else s.error end,
    finished_at = coalesce(s.finished_at, now());
end;
$$;

-- A person's "Send it again" (owners and admins) for a shipment we were
-- unsure about or that was turned down three times: the next look tries once
-- more, after checking Michaels doesn't already show its tracking number.
create function public.retry_michaels_shipment(p_tenant_id uuid, p_shipment_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.require_manager(p_tenant_id);
  update public.michaels_shipments s set state = 'failed', tries = 0
  where s.id = p_shipment_id and s.tenant_id = p_tenant_id and s.state in ('unsure', 'failed');
  if not found then
    raise exception 'no_shipment' using errcode = 'P0001';
  end if;
  perform private.log_audit(p_tenant_id, 'michaels.shipment_retry', 'michaels_shipment',
                            p_shipment_id::text);
end;
$$;

-- ---------------------------------------------------------------------------
-- What a person needs to look at
-- ---------------------------------------------------------------------------

-- The latest look's word on each order it read: p_seen is every order number
-- it read, p_flags [{"order_number", "words"}] the ones that need a person.
-- An order seen and not flagged is cleared, so the mark always says what the
-- latest look found.
create function public.flag_michaels_orders(
  p_tenant_id uuid, p_run_id uuid, p_seen text[], p_flags jsonb
)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.michaels_runs r
    where r.id = p_run_id and r.tenant_id = p_tenant_id and r.status = 'running'
  ) then
    raise exception 'That look is not underway' using errcode = 'P0002';
  end if;
  if jsonb_typeof(coalesce(p_flags, '[]'::jsonb)) <> 'array'
     or coalesce(cardinality(p_seen), 0) > 5000 then
    raise exception 'Bad rows' using errcode = '22023';
  end if;
  update public.michaels_orders o set attention = null, attention_at = null
  where o.tenant_id = p_tenant_id and o.order_number = any (coalesce(p_seen, '{}'))
    and o.attention is not null;
  update public.michaels_orders o set
    attention = left(f.words, 500),
    attention_at = case when o.attention is null then now() else o.attention_at end
  from (
    select distinct on (x.order_number) x.order_number, x.words
    from jsonb_to_recordset(coalesce(p_flags, '[]'::jsonb)) as x(order_number text, words text)
    where x.order_number is not null and nullif(btrim(x.words), '') is not null
    order by x.order_number
  ) f
  where o.tenant_id = p_tenant_id and o.order_number = f.order_number;
end;
$$;

do $$
declare
  fn text;
begin
  foreach fn in array array[
    'public.michaels_orders_blocked(uuid, text)',
    'public.link_michaels_order(uuid, uuid, text, text, text)',
    'public.begin_michaels_import(uuid, uuid, text)',
    'public.finish_michaels_import(uuid, text, text, text, text, text)',
    'public.note_michaels_confirms(uuid, uuid, jsonb)',
    'public.begin_michaels_shipment(uuid, uuid, text, text, text, text, jsonb)',
    'public.finish_michaels_shipment(uuid, uuid, text, text)',
    'public.note_michaels_shipment_seen(uuid, uuid, text, text, text, text)',
    'public.flag_michaels_orders(uuid, uuid, text[], jsonb)'
  ]
  loop
    execute format('revoke all on function %s from public, anon, authenticated', fn);
    execute format('grant execute on function %s to service_role', fn);
  end loop;
  foreach fn in array array[
    'public.retry_michaels_import(uuid, text)',
    'public.retry_michaels_shipment(uuid, uuid)'
  ]
  loop
    execute format('revoke all on function %s from public, anon', fn);
    execute format('grant execute on function %s to authenticated', fn);
  end loop;
end;
$$;
