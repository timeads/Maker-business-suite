-- Shipping: bringing label history across from a spreadsheet, and a fuller
-- report on Sent.
--
-- History is only history. An imported label is a `shipments` row marked
-- `source = 'import'`, and a table rule pins everything that could reach the
-- shop: it is never waiting to be told to the shop (`shop_status` is always
-- 'skipped'), never waiting to be undone there (`shop_undo_status` 'none'),
-- never tied to an order in the to-ship queue (`shipping_order_id` null, so
-- nothing is taken off what is left to send), never part of a label we
-- bought (`label_provider`, `label_parcels`, `merged_with` null). The shop's
-- queues all start from those columns, so none of them can hand one out.
-- Imported rows are numbered downwards from -1, so the app's own parcel
-- numbers carry on as they were.
--
-- What an imported row carries that the report needs: what the shopper paid
-- for shipping (once per order), what the label would have cost at list
-- price, when the order was placed, what the shopper chose at checkout, how
-- many items and boxes, the state and country it went to, and whether it was
-- scanned when packed. The shop order is matched where it can be
-- (`shipments.order_id`); a row that matches nothing is kept all the same.
--
-- Every report (Sent, the To-ship strip and Money's shipping by month) reads
-- parcels through one helper, `private.shipping_labels`, so imported history
-- and the app's own parcels are added up the same way. An imported order that
-- the app has also sent a parcel for is left out of the sums: the app's own
-- record wins and nothing is counted twice.

-- ---------------------------------------------------------------------------
-- Columns
-- ---------------------------------------------------------------------------

alter table public.shipments
  add column source text not null default 'app' check (source in ('app', 'import')),
  -- 'redo:<order name>' or 'helpdesk:<earlier id>': what a second import is matched by.
  add column source_ref text check (source_ref is null or char_length(source_ref) between 3 and 220),
  -- The shop order an imported row was matched to. The app's own parcels reach
  -- their order through `shipping_order_id`.
  add column order_id uuid references public.orders (id) on delete set null,
  add column list_cost numeric(12, 2) check (list_cost is null or list_cost >= 0),
  -- What the shopper paid for shipping, from the file. Null: not known (the
  -- shop's own figure is used when the order was matched).
  add column shipping_paid numeric(12, 2) check (shipping_paid is null or shipping_paid >= 0),
  add column order_created_at timestamptz,
  add column requested_service text
    check (requested_service is null or char_length(requested_service) <= 120),
  add column item_count int check (item_count is null or item_count >= 0),
  add column dest_region text check (dest_region is null or char_length(dest_region) <= 60),
  add column dest_country text check (dest_country is null or char_length(dest_country) <= 2),
  add column boxes int check (boxes is null or boxes between 1 and 99),
  -- Packed at Scan & pack. Null on parcels from before this was kept.
  add column scan_verified boolean;
-- From here on a parcel is "not scanned" unless Scan & pack says it was.
alter table public.shipments alter column scan_verified set default false;

alter table public.shipments
  add constraint shipments_import_is_history check (
    source <> 'import' or (
      shop_status = 'skipped' and shop_undo_status = 'none'
      and shipping_order_id is null and merged_with is null
      and label_provider is null and label_parcels is null
      and source_ref is not null and number < 0));
alter table public.shipments
  add constraint shipments_app_has_no_ref check (source = 'import' or source_ref is null);

create unique index shipments_source_ref_idx on public.shipments (tenant_id, source_ref)
  where source_ref is not null;
create index shipments_order_id_idx on public.shipments (order_id) where order_id is not null;

-- ---------------------------------------------------------------------------
-- The record of what was imported
-- ---------------------------------------------------------------------------

create table public.shipping_imports (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  -- Which kind of file: Redo's shipping export, or the earlier app's labels.
  format text not null check (format in ('redo', 'helpdesk')),
  request_key uuid not null,
  file_name text not null default '' check (char_length(file_name) <= 200),
  counts jsonb not null check (jsonb_typeof(counts) = 'object'),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  unique (tenant_id, request_key)
);
create index shipping_imports_tenant_idx on public.shipping_imports (tenant_id, created_at desc);
alter table public.shipping_imports enable row level security;
create policy "managers read their shipping imports" on public.shipping_imports
  for select to authenticated
  using (private.has_tenant_role(tenant_id, array['owner', 'admin']::public.membership_role[]));
create policy "only people with the tool read it" on public.shipping_imports as restrictive
  for select to authenticated
  using (tenant_id in (select private.tool_tenant_ids(array['shipping']::text[])));
create trigger tool_write_guard before insert or update or delete on public.shipping_imports
  for each row execute function private.tool_write_guard('shipping');
revoke all on public.shipping_imports from public, anon, authenticated, service_role;
grant select on public.shipping_imports to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Every parcel, the app's and imported, in one shape for the reports
-- ---------------------------------------------------------------------------

-- One row per live (not undone) parcel. `carries_label` is false for an
-- order that rode in another order's parcel: it counts as an order sent, but
-- not as a label. `order_key` groups a parcel with the others of its order
-- (null for a parcel that isn't for an order). Run with the caller's rights,
-- so row-level security decides what a member sees.
create function private.shipping_labels(p_tenant_id uuid)
returns table (
  parcel_id uuid,
  source text,
  carries_label boolean,
  order_key text,
  shop_order_id uuid,
  order_name text,
  shipped_at timestamptz,
  cost numeric,
  list_cost numeric,
  labels int,
  carrier text,
  service text,
  requested_service text,
  region text,
  country text,
  scan_verified boolean,
  shipping_paid numeric,
  placed_at timestamptz
)
language sql stable set search_path = ''
as $$
  select s.id, 'app', s.merged_with is null,
         so.order_id::text, so.order_id, coalesce(so.name, s.order_name), s.shipped_at,
         s.cost, s.list_cost,
         greatest(1, coalesce(jsonb_array_length(s.label_parcels), 1)),
         s.carrier, s.service, so.shipping_method, so.region, so.country_code,
         s.scan_verified, so.shipping_paid, so.placed_at
  from public.shipments s
  left join public.shipping_orders so on so.id = s.shipping_order_id
  where s.tenant_id = p_tenant_id and s.voided_at is null and s.source = 'app'
  union all
  select s.id, 'import', true,
         coalesce(s.order_id::text, 'name:' || lower(ltrim(btrim(s.order_name), '#'))),
         s.order_id, s.order_name, s.shipped_at, s.cost, s.list_cost, coalesce(s.boxes, 1),
         s.carrier, s.service, s.requested_service, s.dest_region, s.dest_country,
         s.scan_verified, coalesce(s.shipping_paid, o.total_shipping),
         coalesce(s.order_created_at, o.processed_at)
  from public.shipments s
  left join public.orders o on o.id = s.order_id and o.tenant_id = p_tenant_id
  where s.tenant_id = p_tenant_id and s.voided_at is null and s.source = 'import'
    -- The app's own record of an order wins.
    and not (s.order_id is not null and exists (
      select 1 from public.shipments a
      join public.shipping_orders so2 on so2.id = a.shipping_order_id
      where a.tenant_id = p_tenant_id and a.source = 'app' and a.voided_at is null
        and so2.order_id = s.order_id));
$$;
revoke all on function private.shipping_labels(uuid) from public;
grant execute on function private.shipping_labels(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- The reports, now with imported history
-- ---------------------------------------------------------------------------

-- As before (the same keys, for Sent's older callers and the To-ship strip),
-- with imported history counted.
create or replace function public.shipping_report(p_tenant_id uuid, p_days integer default 30)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_since timestamptz := now() - make_interval(days => greatest(1, least(coalesce(p_days, 30), 366)));
  v_report jsonb;
begin
  perform private.require_member(p_tenant_id);
  perform private.require_tool(p_tenant_id, 'shipping');
  with live as (
    select * from private.shipping_labels(p_tenant_id)
  ), sent as (
    select * from live where live.shipped_at >= v_since and live.carries_label
  ), orders_sent as (
    select live.order_key, max(live.shipping_paid) as shipping_paid,
           min(live.placed_at) as placed_at, min(live.shipped_at) as first_sent
    from live where live.order_key is not null
    group by live.order_key
    having min(live.shipped_at) >= v_since
  ), totals as (
    select (select count(*) from sent) as parcels,
           (select count(*) from sent where sent.cost is not null) as priced,
           (select coalesce(sum(sent.cost), 0) from sent) as postage,
           (select count(*) from orders_sent) as orders,
           (select coalesce(sum(os.shipping_paid), 0) from orders_sent os) as collected,
           (select round(avg(extract(epoch from (os.first_sent - os.placed_at)) / 86400.0)::numeric, 1)
            from orders_sent os where os.first_sent >= os.placed_at) as avg_days
  ), places as (
    select sent.country, sent.region, count(*) as parcels
    from sent
    where sent.country is not null
    group by sent.country, sent.region
    order by count(*) desc, sent.country, sent.region
    limit 8
  )
  select jsonb_build_object(
    'days', greatest(1, least(coalesce(p_days, 30), 366)),
    'parcels', t.parcels, 'priced', t.priced, 'orders', t.orders,
    'postage', t.postage, 'collected', t.collected, 'margin', t.collected - t.postage,
    'avg_days', t.avg_days,
    'destinations', coalesce((select jsonb_agg(jsonb_build_object(
        'country', p.country, 'region', p.region, 'parcels', p.parcels)
        order by p.parcels desc, p.country, p.region) from places p), '[]'::jsonb))
  into v_report
  from totals t;
  if not private.can_see_costs(p_tenant_id) then
    v_report := v_report - 'postage' - 'collected' - 'margin' - 'priced';
  end if;
  return v_report;
end;
$$;

-- The fuller report on Sent, for any stretch of time: the stretch's figures
-- and the same length just before it, then week by week, by service, by
-- destination and the latest orders. Weeks start on Monday in the
-- workspace's timezone. Labels are boxes: a parcel bought as two boxes is
-- two labels. What anything cost (label spend, shipping collected, margin,
-- savings, "over paid") is only for those who see costs; everyone else gets
-- the counts.
create function public.shipping_dashboard(
  p_tenant_id uuid,
  p_from timestamptz,
  p_to timestamptz,
  p_timezone text default 'UTC'
)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_costs boolean;
  v_from timestamptz := p_from;
  v_to timestamptz := p_to;
  v_prev timestamptz;
  v_zone text := coalesce(nullif(p_timezone, ''), 'UTC');
  v_report jsonb;
begin
  perform private.require_member(p_tenant_id);
  perform private.require_tool(p_tenant_id, 'shipping');
  if v_from is null or v_to is null or v_to <= v_from or v_to - v_from > interval '400 days' then
    raise exception 'That stretch of time can''t be read' using errcode = '22023';
  end if;
  perform now() at time zone v_zone;
  v_prev := v_from - (v_to - v_from);
  v_costs := private.can_see_costs(p_tenant_id);

  with lab as materialized (
    select l.*,
           row_number() over (partition by l.order_key
                              order by l.carries_label desc, l.shipped_at, l.parcel_id) as nth
    from private.shipping_labels(p_tenant_id) l
  ), orders_all as (
    select l.order_key,
           min(l.shipped_at) as first_sent,
           max(l.shipping_paid) as paid,
           min(l.placed_at) as placed,
           sum(l.cost) as cost,
           count(l.cost) as costed,
           max(l.order_name) as order_name,
           max(l.requested_service) as chose,
           (array_agg(l.carrier order by l.shipped_at) filter (where l.carries_label))[1] as carrier,
           (array_agg(l.service order by l.shipped_at) filter (where l.carries_label))[1] as service,
           sum(l.labels) filter (where l.carries_label) as labels,
           bool_or(l.source = 'import') as imported
    from lab l
    where l.order_key is not null
    group by l.order_key
  ), labels_paid as (
    -- Each order's shipping paid sits on its first label, so it is counted once.
    select l.*, case when l.nth = 1 and l.carries_label then o.paid end as paid_here
    from lab l left join orders_all o on o.order_key = l.order_key
  ), periods as (
    select 'now' as k, v_from as a, v_to as b
    union all
    select 'before', v_prev, v_from
  ), label_totals as (
    select p.k,
           coalesce(sum(l.labels), 0) as labels,
           count(*) as parcels,
           coalesce(sum(l.labels) filter (where l.cost is not null), 0) as priced_labels,
           coalesce(sum(l.cost), 0) as spend,
           coalesce(sum(l.list_cost - l.cost) filter (
             where l.list_cost is not null and l.cost is not null), 0) as savings,
           count(*) filter (where l.list_cost is not null and l.cost is not null) as savings_known,
           count(l.scan_verified) as scan_known,
           count(*) filter (where l.scan_verified) as scan_yes
    from periods p
    join lab l on l.carries_label and l.shipped_at >= p.a and l.shipped_at < p.b
    group by p.k
  ), order_totals as (
    select p.k,
           count(*) as orders,
           count(o.paid) as paid_orders,
           coalesce(sum(o.paid), 0) as collected,
           round((avg(extract(epoch from (o.first_sent - o.placed)) / 3600.0)
                   filter (where o.placed is not null and o.first_sent >= o.placed))::numeric, 1)
             as hours,
           count(*) filter (where o.paid is not null and o.costed > 0) as compared,
           count(*) filter (where o.paid is not null and o.costed > 0 and o.cost > o.paid) as over_paid
    from periods p
    join orders_all o on o.first_sent >= p.a and o.first_sent < p.b
    group by p.k
  ), totals as (
    select p.k,
           jsonb_build_object(
             'labels', coalesce(lt.labels, 0),
             'parcels', coalesce(lt.parcels, 0),
             'orders', coalesce(ot.orders, 0),
             'hours', ot.hours,
             'scan_known', coalesce(lt.scan_known, 0),
             'scan_yes', coalesce(lt.scan_yes, 0))
           || case when v_costs then jsonb_build_object(
             'priced_labels', coalesce(lt.priced_labels, 0),
             'spend', coalesce(lt.spend, 0),
             'paid_orders', coalesce(ot.paid_orders, 0),
             'collected', coalesce(ot.collected, 0),
             'margin', coalesce(ot.collected, 0) - coalesce(lt.spend, 0),
             'savings', coalesce(lt.savings, 0),
             'savings_known', coalesce(lt.savings_known, 0),
             'compared', coalesce(ot.compared, 0),
             'over_paid', coalesce(ot.over_paid, 0)) else '{}'::jsonb end as figures
    from periods p
    left join label_totals lt on lt.k = p.k
    left join order_totals ot on ot.k = p.k
  ), weeks as (
    select w::date as week
    from generate_series(
      date_trunc('week', v_from at time zone v_zone),
      date_trunc('week', (v_to - interval '1 second') at time zone v_zone),
      interval '7 days') as w
  ), week_spend as (
    select date_trunc('week', l.shipped_at at time zone v_zone)::date as week,
           sum(l.labels) as labels, coalesce(sum(l.cost), 0) as spend
    from lab l
    where l.carries_label and l.shipped_at >= v_from and l.shipped_at < v_to
    group by 1
  ), week_collected as (
    select date_trunc('week', o.first_sent at time zone v_zone)::date as week,
           count(*) as orders, coalesce(sum(o.paid), 0) as collected
    from orders_all o
    where o.first_sent >= v_from and o.first_sent < v_to
    group by 1
  ), services as (
    select l.carrier, l.service,
           sum(l.labels) as labels,
           sum(l.labels) filter (where l.cost is not null) as priced_labels,
           coalesce(sum(l.cost), 0) as spend,
           coalesce(sum(l.paid_here), 0) as collected
    from labels_paid l
    where l.carries_label and l.shipped_at >= v_from and l.shipped_at < v_to
    group by l.carrier, l.service
  ), places as (
    select l.country, l.region,
           sum(l.labels) as labels,
           sum(l.labels) filter (where l.cost is not null) as priced_labels,
           coalesce(sum(l.cost), 0) as spend
    from lab l
    where l.carries_label and l.shipped_at >= v_from and l.shipped_at < v_to
      and l.country is not null
    group by l.country, l.region
    order by sum(l.labels) desc, l.country, l.region
    limit 10
  ), recent as (
    select o.* from orders_all o
    where o.first_sent >= v_from and o.first_sent < v_to
    order by o.first_sent desc, o.order_key
    limit 25
  )
  select jsonb_build_object(
    'from', v_from, 'to', v_to, 'before_from', v_prev,
    'now', (select t.figures from totals t where t.k = 'now'),
    'before', (select t.figures from totals t where t.k = 'before'),
    'weeks', coalesce((
      select jsonb_agg(jsonb_build_object('week', w.week, 'labels', coalesce(ws.labels, 0),
                                          'orders', coalesce(wc.orders, 0))
             || case when v_costs then jsonb_build_object(
                  'spend', coalesce(ws.spend, 0), 'collected', coalesce(wc.collected, 0))
                else '{}'::jsonb end
             order by w.week)
      from weeks w
      left join week_spend ws on ws.week = w.week
      left join week_collected wc on wc.week = w.week), '[]'::jsonb),
    'services', coalesce((
      select jsonb_agg(jsonb_build_object('carrier', s.carrier, 'service', s.service,
                                          'labels', s.labels)
             || case when v_costs then jsonb_build_object(
                  'priced_labels', coalesce(s.priced_labels, 0), 'spend', s.spend,
                  'collected', s.collected, 'margin', s.collected - s.spend)
                else '{}'::jsonb end
             order by s.labels desc, s.carrier, s.service)
      from services s), '[]'::jsonb),
    'destinations', coalesce((
      select jsonb_agg(jsonb_build_object('country', d.country, 'region', d.region,
                                          'labels', d.labels)
             || case when v_costs then jsonb_build_object(
                  'priced_labels', coalesce(d.priced_labels, 0), 'spend', d.spend)
                else '{}'::jsonb end
             order by d.labels desc, d.country, d.region)
      from places d), '[]'::jsonb),
    'recent', coalesce((
      select jsonb_agg(jsonb_build_object(
               'order_name', r.order_name, 'chose', r.chose, 'carrier', r.carrier,
               'service', r.service, 'labels', r.labels, 'shipped_at', r.first_sent,
               'imported', r.imported)
             || case when v_costs then jsonb_build_object(
                  'paid', r.paid, 'cost', case when r.costed > 0 then r.cost end,
                  'margin', case when r.costed > 0 and r.paid is not null
                                 then r.paid - r.cost end)
                else '{}'::jsonb end
             order by r.first_sent desc, r.order_key)
      from recent r), '[]'::jsonb))
  into v_report;
  return v_report;
end;
$$;
revoke all on function public.shipping_dashboard(uuid, timestamptz, timestamptz, text) from public, anon;
grant execute on function public.shipping_dashboard(uuid, timestamptz, timestamptz, text) to authenticated;

-- Money: as before, with imported history. An imported order counts once, in
-- the month its first label went, with what the file says the shopper paid
-- (else the shop's own figure); one that matched no shop order counts too.
create or replace function public.money_shipping_by_month(p_tenant_id uuid, p_from timestamp with time zone, p_to timestamp with time zone, p_timezone text)
 returns table(month date, orders bigint, collected_cents bigint, cost_cents bigint, costed bigint)
 language sql
 stable
 set search_path to ''
as $function$
  select gated.* from (
    with per_order as (
        select l.order_key,
               (array_agg(l.shop_order_id) filter (where l.shop_order_id is not null))[1] as order_id,
               bool_or(l.source = 'import') as imported,
               max(l.shipping_paid) filter (where l.source = 'import') as imported_paid,
               min(l.shipped_at) as first_at,
               round(coalesce(sum(l.cost), 0) * 100)::bigint as cost_cents,
               count(l.cost) as costed
        from private.shipping_labels(p_tenant_id) l
        where l.order_key is not null
        group by l.order_key
      )
      select date_trunc('month', po.first_at at time zone p_timezone)::date,
             count(*)::bigint,
             round(coalesce(sum(case when po.imported then coalesce(po.imported_paid, o.total_shipping)
                                     else o.total_shipping end), 0) * 100)::bigint,
             coalesce(sum(po.cost_cents), 0)::bigint,
             count(*) filter (where po.costed > 0)
      from per_order po
      left join public.orders o on o.id = po.order_id and o.tenant_id = p_tenant_id
      where po.first_at >= p_from and po.first_at < p_to
        and ((o.id is not null and o.cancelled_at is null and not o.is_test)
             or (o.id is null and po.imported))
      group by 1
      order by 1
  ) as gated
  where (select private.tool_open(p_tenant_id, 'dashboard'))
$function$;

-- ---------------------------------------------------------------------------
-- Scan & pack says a parcel was packed there
-- ---------------------------------------------------------------------------

-- Marks a parcel bought at the Scan & pack bench (and any order that rode in
-- it) as scanned when packed. Anyone on the team packs.
create function public.note_scan_packed(p_tenant_id uuid, p_number int)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_id uuid;
begin
  perform private.require_member(p_tenant_id);
  perform private.require_tool(p_tenant_id, 'shipping');
  select s.id into v_id from public.shipments s
  where s.tenant_id = p_tenant_id and s.number = p_number and s.source = 'app'
    and s.voided_at is null;
  if v_id is null then
    return;
  end if;
  update public.shipments s set scan_verified = true
  where s.tenant_id = p_tenant_id and (s.id = v_id or s.merged_with = v_id)
    and s.scan_verified is distinct from true;
end;
$$;
revoke all on function public.note_scan_packed(uuid, int) from public, anon;
grant execute on function public.note_scan_packed(uuid, int) to authenticated;

-- ---------------------------------------------------------------------------
-- Bringing the history in
-- ---------------------------------------------------------------------------

-- [{"ref", "order_name", "order_external_id", "carrier", "service",
--   "requested_service", "tracking", "boxes", "cost", "list_cost",
--   "shipping_paid", "order_created_at", "item_count", "dest_region",
--   "dest_country", "scan_verified", "shipped_at", "voided_at"}, ...]
-- One row per order for Redo's file (its boxes already added up by the app),
-- one per label for the earlier app's. Matched to what is here by `ref`, so
-- the same file again changes nothing and the two files never count an order
-- twice. Run for a look (`p_confirm` false) it does everything in a block
-- that is then undone and hands back the counts. Owners and admins only.
create function public.import_shipping_history(
  p_tenant_id uuid,
  p_rows jsonb,
  p_confirm boolean default false,
  p_request_key uuid default null,
  p_file_name text default '',
  p_format text default 'redo'
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_counts jsonb;
  v_new int := 0;
  v_changed int := 0;
  v_same int := 0;
  v_matched int := 0;
  v_voided int := 0;
  v_number int;
  e jsonb;
  v_ref text;
  v_name text;
  v_ext text;
  v_order uuid;
  v_old public.shipments;
  v_carrier text;
  v_service text;
  v_chose text;
  v_tracking text;
  v_shipped timestamptz;
  v_voided_at timestamptz;
  v_region text;
  v_country text;
begin
  perform private.require_manager(p_tenant_id);
  perform private.require_tool(p_tenant_id, 'shipping');
  if coalesce(p_format, '') not in ('redo', 'helpdesk') then
    raise exception 'That kind of file can''t be read' using errcode = '22023';
  end if;
  if jsonb_typeof(coalesce(p_rows, 'null'::jsonb)) <> 'array'
     or jsonb_array_length(p_rows) > 20000 then
    raise exception 'That file is too big to bring in at once' using errcode = '22023';
  end if;
  -- One import at a time per workspace; it also keeps the numbers in step.
  perform 1 from public.tenants t where t.id = p_tenant_id for update;
  if coalesce(p_confirm, false) then
    if p_request_key is null then
      raise exception 'A request key is needed' using errcode = '22023';
    end if;
    select i.counts || jsonb_build_object('repeated', true) into v_counts
    from public.shipping_imports i
    where i.tenant_id = p_tenant_id and i.request_key = p_request_key;
    if v_counts is not null then
      return v_counts;
    end if;
  end if;

  begin
    select least(coalesce(min(s.number), 0), 0) into v_number
    from public.shipments s where s.tenant_id = p_tenant_id;

    for e in select * from jsonb_array_elements(p_rows)
    loop
      v_ref := btrim(coalesce(e ->> 'ref', ''));
      v_carrier := left(btrim(coalesce(e ->> 'carrier', '')), 60);
      v_shipped := (e ->> 'shipped_at')::timestamptz;
      if v_ref !~ '^(redo|helpdesk):.{1,200}$' or v_carrier = '' or v_shipped is null then
        raise exception 'That row can''t be read' using errcode = '22023';
      end if;
      v_name := nullif(left(btrim(coalesce(e ->> 'order_name', '')), 200), '');
      v_ext := nullif(btrim(coalesce(e ->> 'order_external_id', '')), '');
      v_service := left(btrim(coalesce(e ->> 'service', '')), 80);
      v_chose := nullif(left(btrim(coalesce(e ->> 'requested_service', '')), 120), '');
      v_tracking := left(btrim(coalesce(e ->> 'tracking', '')), 120);
      v_voided_at := (e ->> 'voided_at')::timestamptz;
      v_region := nullif(upper(left(btrim(coalesce(e ->> 'dest_region', '')), 60)), '');
      v_country := nullif(upper(btrim(coalesce(e ->> 'dest_country', ''))), '');
      if v_country is not null and v_country !~ '^[A-Z]{2}$' then
        v_country := null;
      end if;

      -- The shop's order: by its own id, else by its name.
      v_order := null;
      select o.id into v_order from public.orders o
      where o.tenant_id = p_tenant_id
        and ((v_ext is not null and o.external_id = v_ext)
          or (v_name is not null and lower(ltrim(btrim(o.name), '#')) = lower(ltrim(v_name, '#'))))
      order by (v_ext is not null and o.external_id = v_ext) desc, o.processed_at desc
      limit 1;
      if v_order is not null then
        v_matched := v_matched + 1;
      end if;
      if v_voided_at is not null then
        v_voided := v_voided + 1;
      end if;

      select * into v_old from public.shipments s
      where s.tenant_id = p_tenant_id and s.source_ref = v_ref
      for update;
      if not found then
        v_number := v_number - 1;
        insert into public.shipments
          (tenant_id, number, source, source_ref, order_id, order_name, destination, carrier,
           service, tracking_number, cost, list_cost, shipping_paid, order_created_at,
           requested_service, item_count, dest_region, dest_country, boxes, scan_verified,
           shipped_at, voided_at, shop_status, created_by)
        values
          (p_tenant_id, v_number, 'import', v_ref, v_order, v_name,
           nullif(concat_ws(', ', v_region, v_country), ''), v_carrier, v_service, v_tracking,
           (e ->> 'cost')::numeric, (e ->> 'list_cost')::numeric,
           (e ->> 'shipping_paid')::numeric, (e ->> 'order_created_at')::timestamptz, v_chose,
           (e ->> 'item_count')::int, v_region, v_country, (e ->> 'boxes')::int,
           (e ->> 'scan_verified')::boolean, v_shipped, v_voided_at, 'skipped', auth.uid());
        v_new := v_new + 1;
      else
        update public.shipments s
        set order_id = v_order, order_name = v_name,
            destination = nullif(concat_ws(', ', v_region, v_country), ''),
            carrier = v_carrier, service = v_service, tracking_number = v_tracking,
            cost = (e ->> 'cost')::numeric, list_cost = (e ->> 'list_cost')::numeric,
            shipping_paid = (e ->> 'shipping_paid')::numeric,
            order_created_at = (e ->> 'order_created_at')::timestamptz,
            requested_service = v_chose, item_count = (e ->> 'item_count')::int,
            dest_region = v_region, dest_country = v_country, boxes = (e ->> 'boxes')::int,
            scan_verified = (e ->> 'scan_verified')::boolean, shipped_at = v_shipped,
            -- A label undone here stays undone; one the file says was voided is.
            voided_at = coalesce(s.voided_at, v_voided_at)
        where s.id = v_old.id
          and (s.order_id is distinct from v_order
            or s.order_name is distinct from v_name
            or s.carrier is distinct from v_carrier
            or s.service is distinct from v_service
            or s.tracking_number is distinct from v_tracking
            or s.cost is distinct from (e ->> 'cost')::numeric
            or s.list_cost is distinct from (e ->> 'list_cost')::numeric
            or s.shipping_paid is distinct from (e ->> 'shipping_paid')::numeric
            or s.order_created_at is distinct from (e ->> 'order_created_at')::timestamptz
            or s.requested_service is distinct from v_chose
            or s.item_count is distinct from (e ->> 'item_count')::int
            or s.dest_region is distinct from v_region
            or s.dest_country is distinct from v_country
            or s.boxes is distinct from (e ->> 'boxes')::int
            or s.scan_verified is distinct from (e ->> 'scan_verified')::boolean
            or s.shipped_at is distinct from v_shipped
            or (s.voided_at is null and v_voided_at is not null));
        if found then v_changed := v_changed + 1; else v_same := v_same + 1; end if;
      end if;
    end loop;

    v_counts := jsonb_build_object('new', v_new, 'changed', v_changed, 'same', v_same,
                                   'matched', v_matched, 'voided', v_voided);
    if not coalesce(p_confirm, false) then
      -- Only a look: undo everything this block did.
      raise exception 'look' using errcode = 'IMPLK';
    end if;
  exception when sqlstate 'IMPLK' then
    return v_counts || jsonb_build_object('repeated', false);
  end;

  insert into public.shipping_imports (tenant_id, format, request_key, file_name, counts, created_by)
  values (p_tenant_id, p_format, p_request_key, left(btrim(coalesce(p_file_name, '')), 200),
          v_counts, auth.uid());
  return v_counts || jsonb_build_object('repeated', false);
end;
$$;
revoke all on function public.import_shipping_history(uuid, jsonb, boolean, uuid, text, text)
  from public, anon;
grant execute on function public.import_shipping_history(uuid, jsonb, boolean, uuid, text, text)
  to authenticated;
