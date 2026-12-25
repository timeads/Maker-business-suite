-- "Stop taking online bookings … before a class starts" (config `bookings` /
-- `online_cutoff`, `{version: 1, minutes: 0..10080}`, Settings → Bookings).
-- 0, the default, changes nothing.
--
-- The database reads the setting itself, so no route can slip past it. Inside
-- the cut-off a workshop date:
--   * takes no booking from our booking pages or a website's forms (the
--     online-booking guard on `bookings`, which already refuses closed and
--     private dates);
--   * takes no waitlist place (`join_waitlist`);
--   * can't be moved into from a customer's own booking page
--     (`move_booking_by_token`);
--   * is left off our booking pages (`session_availability`);
--   * shows as closed in the website's class list (`public_class_feed`'s
--     `bookings_closed`, the same field and type as before).
-- The business still adds people by hand (`source = 'manual'`), shop orders
-- (`shop_order_id`) and Eventbrite (`source = 'eventbrite'`) close their own
-- sales, and appointments keep their own times.

create function private.booking_online_cutoff(p_tenant_id uuid)
returns interval
language sql stable security definer set search_path = ''
as $$
  select make_interval(mins => greatest(0, least(10080, coalesce((
    select case when jsonb_typeof(c.body -> 'minutes') = 'number'
                then (c.body ->> 'minutes')::numeric::int end
    from public.configs c
    where c.tenant_id = p_tenant_id and c.module = 'bookings' and c.key = 'online_cutoff'), 0))));
$$;
revoke all on function private.booking_online_cutoff(uuid) from public;

-- True when online booking for a date starting then has closed. With no
-- cut-off that is only a date already started.
create function private.online_booking_closed(p_tenant_id uuid, p_starts_at timestamptz)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select p_starts_at <= now() + private.booking_online_cutoff(p_tenant_id);
$$;
revoke all on function private.online_booking_closed(uuid, timestamptz) from public;

-- The guard for bookings from the public page, now with the cut-off. A paid
-- shop order is still never turned away, and only workshops have a cut-off.
create or replace function private.guard_online_booking()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.source = 'online' and new.shop_order_id is null then
    if exists (
      select 1 from public.sessions s
      where s.id = new.session_id and (s.bookings_closed or s.private)
    ) then
      raise exception 'This time is no longer available' using errcode = 'P0001';
    end if;
    if exists (
      select 1 from public.sessions s
      join public.services sv on sv.id = s.service_id
      where s.id = new.session_id and sv.kind = 'workshop'
        and private.online_booking_closed(s.tenant_id, s.starts_at)
    ) then
      raise exception 'online_closed' using errcode = 'P0001';
    end if;
  end if;
  return new;
end;
$$;

create or replace function public.join_waitlist(
  p_tenant_id uuid, p_session_id uuid, p_name text, p_email text, p_seats int
)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_session public.sessions;
begin
  select * into v_session from public.sessions s
  where s.id = p_session_id and s.tenant_id = p_tenant_id and s.cancelled_at is null
    and s.starts_at > now();
  if not found then
    raise exception 'Session not found' using errcode = 'P0002';
  end if;
  if private.online_booking_closed(p_tenant_id, v_session.starts_at) then
    raise exception 'online_closed' using errcode = 'P0001';
  end if;
  insert into public.waitlist (tenant_id, session_id, customer_name, customer_email, seats)
  values (p_tenant_id, p_session_id, btrim(p_name), lower(btrim(p_email)), p_seats)
  on conflict (session_id, customer_email) do update
    set seats = excluded.seats, customer_name = excluded.customer_name, notified_at = null;
end;
$$;
revoke all on function public.join_waitlist(uuid, uuid, text, text, int) from public, anon, authenticated;
grant execute on function public.join_waitlist(uuid, uuid, text, text, int) to service_role;

create or replace function public.move_booking_by_token(p_manage_token text, p_new_session_id uuid)
returns setof public.waitlist
language plpgsql security definer set search_path = ''
as $$
declare
  v_booking public.bookings;
  v_old public.sessions;
  v_new public.sessions;
begin
  select * into v_booking from public.bookings b
  where b.manage_token_hash = private.hash_token(p_manage_token);
  if not found or v_booking.status <> 'confirmed' then
    raise exception 'Booking not found' using errcode = 'P0002';
  end if;
  perform private.lock_seats(array[v_booking.session_id, p_new_session_id]);
  select * into v_old from public.sessions s where s.id = v_booking.session_id;
  select * into v_new from public.sessions s
  where s.id = p_new_session_id and s.tenant_id = v_booking.tenant_id;
  if not found or v_new.id = v_old.id or v_new.service_id <> v_old.service_id
     or v_new.cancelled_at is not null
     or v_new.starts_at <= now() or v_old.starts_at <= now() then
    raise exception 'That time is not available' using errcode = 'P0001';
  end if;
  if private.online_booking_closed(v_new.tenant_id, v_new.starts_at) then
    raise exception 'online_closed' using errcode = 'P0001';
  end if;
  if not private.has_room(v_new.id, v_booking.seats, v_booking.id) then
    raise exception 'full' using errcode = 'P0001';
  end if;
  update public.bookings b set session_id = v_new.id, reminder_sent_at = null, oversold = false
  where b.id = v_booking.id;
  return query
    update public.waitlist w set notified_at = now()
    where w.session_id = v_old.id and w.notified_at is null
    returning w.*;
end;
$$;

-- Our booking pages list only dates people can actually book. Appointments
-- don't use this list.
create or replace function public.session_availability(p_tenant_id uuid, p_service_id uuid)
returns table (session_id uuid, starts_at timestamptz, ends_at timestamptz, capacity int, seats_left int)
language sql stable security definer set search_path = ''
as $$
  select s.id, s.starts_at, s.ends_at, s.capacity, private.seats_left(s.id)
  from public.sessions s
  where s.tenant_id = p_tenant_id and s.service_id = p_service_id
    and s.cancelled_at is null and s.starts_at > now()
    and not s.private and not s.bookings_closed
    and not private.online_booking_closed(p_tenant_id, s.starts_at)
  order by s.starts_at;
$$;

-- The website's class list keeps a date inside the cut-off, marked closed, so
-- the site can say "Booking closed" exactly as for a date closed by hand.
create or replace function public.public_class_feed(p_tenant_id uuid)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select coalesce(jsonb_agg(row_to_json(d)::jsonb order by d.starts_at, d.session_id), '[]'::jsonb)
  from (
    select s.id as session_id,
           sv.slug as service_slug,
           sv.name as service_name,
           sv.description,
           sv.location,
           s.starts_at,
           s.ends_at,
           sv.price_cents,
           least(s.capacity, coalesce(g.capacity, s.capacity)) as capacity,
           private.seats_left(s.id) as seats_left,
           (s.bookings_closed or private.online_booking_closed(p_tenant_id, s.starts_at))
             as bookings_closed,
           el.event_id as eventbrite_event_id
    from public.sessions s
    join public.services sv on sv.id = s.service_id
    left join public.session_seat_groups g on g.id = s.seat_group_id
    left join public.eventbrite_listings el on el.session_id = s.id and el.tenant_id = s.tenant_id
    where sv.tenant_id = p_tenant_id and s.tenant_id = p_tenant_id
      and sv.active and sv.kind = 'workshop' and sv.shop_product_id is null
      and s.cancelled_at is null and not s.private
      and s.starts_at > now()
      and s.starts_at < now() + interval '400 days'
  ) d;
$$;
revoke all on function public.public_class_feed(uuid) from public, anon, authenticated;
grant execute on function public.public_class_feed(uuid) to service_role;
