-- Bringing shipping history across, faster.
--
-- The import matched every row of the file against every one of the shop's
-- orders by name, which ran past the database's time limit on a real shop
-- (thousands of labels against thousands of orders). The orders are now read
-- once into a keyed table for the length of the call, and each row is matched
-- by the shop's id, then by the order's name, with one quick look-up each.
-- Nothing else about the import changes.

create or replace function public.import_shipping_history(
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

  -- The shop's orders, read once and keyed, so each row is one quick look-up
  -- (matching every row against every order by its name was too slow).
  drop table if exists pg_temp.shipping_import_orders;
  create temporary table shipping_import_orders on commit drop as
    select o.id, o.external_id, lower(ltrim(btrim(o.name), '#')) as name_key, o.processed_at
    from public.orders o
    where o.tenant_id = p_tenant_id;
  create index on pg_temp.shipping_import_orders (external_id);
  create index on pg_temp.shipping_import_orders (name_key);
  analyze pg_temp.shipping_import_orders;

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
      if v_ext is not null then
        select k.id into v_order from pg_temp.shipping_import_orders k
        where k.external_id = v_ext
        order by k.processed_at desc
        limit 1;
      end if;
      if v_order is null and v_name is not null then
        select k.id into v_order from pg_temp.shipping_import_orders k
        where k.name_key = lower(ltrim(btrim(v_name), '#'))
        order by k.processed_at desc
        limit 1;
      end if;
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
