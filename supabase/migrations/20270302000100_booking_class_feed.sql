-- The class list a business's own website reads (`/api/book/classes`): every
-- workshop booked on our pages (not sold through the shop), with each coming
-- date that is public and not cancelled, for the next 400 days. Unlike the
-- shop's "Upcoming classes" list it keeps full and closed dates, so the site
-- can say "Sold out" (with a waitlist) or "Booking closed".
--
-- Places left are `private.seats_left`, the same figure `hold_booking` checks:
-- a shared room's limit and unexpired payment holds both count. The limit
-- shown is the most the date could ever hold: its own limit, or the shared
-- room's when that is smaller.
--
-- Only what the booking page shows anyway: names, words, place, times,
-- price, places. Nothing about anyone booked. Server only; the route names
-- the workspace (from its public slug) and checks its plan first.

create function public.public_class_feed(p_tenant_id uuid)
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
           s.bookings_closed,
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
