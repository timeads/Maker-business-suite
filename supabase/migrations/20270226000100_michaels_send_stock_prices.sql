-- Michaels Marketplace, second stage: stock and prices out.
--
-- A workspace that has switched Michaels to "live" (config `michaels` /
-- `settings`: `mode` = 'live' and a `live_from` time that has passed) has the
-- worker send each matched listing's stock and price to Michaels: only what
-- changed, plus a regular re-send. Orders, cancellations and returns are
-- still only watched; nothing here writes to the shop.
--
-- The database still decides whether anything may be sent:
--   * `michaels_send_blocked` keeps its stops (no listings yet; more than a
--     tenth unmatched) and now answers null, "free to send", only for a
--     workspace that is live, past its cut-over time, with Michaels connected;
--     anything else is still 'watch_only';
--   * `begin_michaels_send` asks it under the look's row lock and only then
--     marks the look as one that sends (watch_only = false); every send the
--     worker makes comes after that answer;
--   * `record_michaels_sends` writes down what went, only for a look that
--     began sending.

-- A look may now send. One that never asked still finishes 'watch_only'.
alter table public.michaels_runs drop constraint michaels_runs_watch_only_check;
alter table public.michaels_runs drop constraint michaels_runs_check;
alter table public.michaels_runs add constraint michaels_runs_finished_says_why
  check (status in ('queued', 'running') or send_blocked is not null or not watch_only);

create function private.michaels_run_says_why()
returns trigger
language plpgsql set search_path = ''
as $$
begin
  if new.status in ('done', 'failed') and new.send_blocked is null and new.watch_only then
    new.send_blocked := 'watch_only';
  end if;
  return new;
end;
$$;
create trigger michaels_runs_says_why
  before insert or update on public.michaels_runs
  for each row execute function private.michaels_run_says_why();

-- What was last sent for each listing, and the last refusal.
alter table public.michaels_listings
  add column last_qty_sent int,
  add column last_qty_sent_at timestamptz,
  add column last_price_sent numeric(14, 2),
  add column last_price_sent_at timestamptz,
  add column send_error text check (send_error is null or char_length(send_error) <= 500),
  add column send_error_at timestamptz;

-- The cut-over time from the settings, or null when there is none or it
-- can't be read.
create function private.michaels_live_from(p_body jsonb)
returns timestamptz
language plpgsql immutable set search_path = ''
as $$
begin
  if p_body ->> 'mode' is distinct from 'live' or p_body ->> 'live_from' is null then
    return null;
  end if;
  return (p_body ->> 'live_from')::timestamptz;
exception when others then
  return null;
end;
$$;
revoke all on function private.michaels_live_from(jsonb) from public;

-- Why nothing may be sent to Michaels for a workspace, worked out every time:
--   no_scan    there are no listings to go by yet
--   unmatched  more than a tenth of the listings have no item
--   watch_only the workspace is not live, its cut-over time hasn't come, or
--              Michaels isn't connected and switched on
-- null means free to send. Every send asks here first (begin_michaels_send).
create or replace function public.michaels_send_blocked(p_tenant_id uuid)
returns text
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_total int;
  v_unmatched int;
  v_from timestamptz;
begin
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
  select private.michaels_live_from(c.body) into v_from
  from public.configs c
  where c.tenant_id = p_tenant_id and c.module = 'michaels' and c.key = 'settings';
  if v_from is null or v_from > now() then
    return 'watch_only';
  end if;
  return null;
end;
$$;

-- Asked by the worker right before it sends anything for a look. Returns why
-- it may not (and the look stays watch-only), or null, and the look is marked
-- as one that sends.
create function public.begin_michaels_send(p_tenant_id uuid, p_run_id uuid)
returns text
language plpgsql security definer set search_path = ''
as $$
declare
  v_blocked text;
begin
  perform 1 from public.michaels_runs r
  where r.id = p_run_id and r.tenant_id = p_tenant_id and r.status = 'running'
  for update;
  if not found then
    raise exception 'That look is not underway' using errcode = 'P0002';
  end if;
  v_blocked := public.michaels_send_blocked(p_tenant_id);
  if v_blocked is null then
    update public.michaels_runs r set watch_only = false where r.id = p_run_id;
  end if;
  return v_blocked;
end;
$$;

-- What one look sent, by seller SKU:
--   [{"seller_sku", "kind": "stock" | "price", "value": "12" | "4.50",
--     "error": null | "words"}, ...]
-- A send that went is written down on every listing with that seller SKU and
-- clears its last refusal; a refusal is written down and leaves what was last
-- sent. Only for a look that began sending. Returns how many listings changed.
create function public.record_michaels_sends(p_tenant_id uuid, p_run_id uuid, p_rows jsonb)
returns int
language plpgsql security definer set search_path = ''
as $$
declare
  v_count int;
begin
  if not exists (
    select 1 from public.michaels_runs r
    where r.id = p_run_id and r.tenant_id = p_tenant_id and r.status = 'running'
      and not r.watch_only
  ) then
    raise exception 'That look is not sending' using errcode = 'P0002';
  end if;
  if jsonb_typeof(coalesce(p_rows, '[]'::jsonb)) <> 'array'
     or jsonb_array_length(coalesce(p_rows, '[]'::jsonb)) > 5000 then
    raise exception 'Bad rows' using errcode = '22023';
  end if;

  with sent as (
    select s.seller_sku, s.kind, s.value, left(nullif(btrim(s.error), ''), 500) as error
    from jsonb_to_recordset(coalesce(p_rows, '[]'::jsonb))
      as s(seller_sku text, kind text, value text, error text)
    where s.seller_sku is not null and s.kind in ('stock', 'price')
      and (s.error is not null or s.value ~ '^[0-9]{1,9}(\.[0-9]{1,2})?$')
  ),
  merged as (
    select seller_sku,
           max(value) filter (where kind = 'stock' and error is null) as qty,
           max(value) filter (where kind = 'price' and error is null) as price,
           string_agg(error, '; ') filter (where error is not null) as error
    from sent group by seller_sku
  )
  update public.michaels_listings l set
    last_qty_sent = coalesce(m.qty::int, l.last_qty_sent),
    last_qty_sent_at = case when m.qty is not null then now() else l.last_qty_sent_at end,
    last_price_sent = coalesce(round(m.price::numeric, 2), l.last_price_sent),
    last_price_sent_at = case when m.price is not null then now() else l.last_price_sent_at end,
    michaels_qty = coalesce(m.qty::int, l.michaels_qty),
    michaels_price = coalesce(round(m.price::numeric, 2), l.michaels_price),
    send_error = case when m.error is not null then left(m.error, 500) else null end,
    send_error_at = case when m.error is not null then now() else null end
  from merged m
  where l.tenant_id = p_tenant_id and l.seller_sku = m.seller_sku;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- Closes a look as before; a look that sent says nothing blocked it.
create or replace function public.finish_michaels_run(
  p_run_id uuid, p_status text, p_counts jsonb, p_changes jsonb, p_error text
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_run public.michaels_runs;
  v_blocked text;
  v_failed int;
  v_changes jsonb;
begin
  if p_status is null or p_status not in ('done', 'failed') then
    raise exception 'Unknown status' using errcode = '22023';
  end if;
  select * into v_run from public.michaels_runs r
  where r.id = p_run_id and r.status = 'running' for update;
  if not found then
    raise exception 'That look is not underway' using errcode = 'P0002';
  end if;
  v_blocked := public.michaels_send_blocked(v_run.tenant_id);
  if v_blocked is null and v_run.watch_only then
    v_blocked := 'watch_only';
  end if;
  select coalesce(jsonb_agg(e.value order by e.ordinality), '[]'::jsonb) into v_changes
  from jsonb_array_elements(
    case when jsonb_typeof(p_changes) = 'array' then p_changes else '[]'::jsonb end
  ) with ordinality as e(value, ordinality)
  where e.ordinality <= 500 and jsonb_typeof(e.value) = 'object';

  update public.michaels_runs r
  set status = p_status, finished_at = now(),
      counts = case when jsonb_typeof(p_counts) = 'object' then p_counts else '{}'::jsonb end,
      changes = v_changes, send_blocked = v_blocked,
      error = left(nullif(btrim(p_error), ''), 1000)
  where r.id = v_run.id;

  select count(*) into v_failed from public.michaels_runs r
  where r.tenant_id = v_run.tenant_id and r.status = 'failed'
    and r.created_at > coalesce(
      (select max(d.created_at) from public.michaels_runs d
       where d.tenant_id = v_run.tenant_id and d.status = 'done'),
      '-infinity'::timestamptz);
  return jsonb_build_object('send_blocked', v_blocked, 'failed_in_row', v_failed);
end;
$$;

do $$
declare
  fn text;
begin
  foreach fn in array array[
    'public.michaels_send_blocked(uuid)',
    'public.begin_michaels_send(uuid, uuid)',
    'public.record_michaels_sends(uuid, uuid, jsonb)',
    'public.finish_michaels_run(uuid, text, jsonb, jsonb, text)'
  ]
  loop
    execute format('revoke all on function %s from public, anon, authenticated', fn);
    execute format('grant execute on function %s to service_role', fn);
  end loop;
end;
$$;
