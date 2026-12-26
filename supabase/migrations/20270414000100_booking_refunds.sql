-- Refund when cancelling a booking (Bookings → a date → Details → Cancel).
--
-- A booking paid online through Stripe can be refunded from the cancel
-- screen, or afterwards with "Refund", on the business's own connected
-- account. Stripe is asked by the server; these columns only write down what
-- Stripe answered:
--   * refunded_cents / refunded_at / stripe_refund_id: a refund went through
--     (from our press, or one made in the Stripe dashboard and heard about
--     through `charge.refunded`);
--   * refund_problem / refund_problem_at: the last time Stripe said no, in
--     plain words, cleared once a refund goes through;
--   * refund_tries: how many refusals there have been. The server builds
--     Stripe's idempotency key from the booking and this count, so a double
--     press can never refund twice, while a try after a refusal is a new ask.
--
-- Nothing here is writable by clients: the three functions are for the
-- service role only, called by the server action and the worker after
-- they've checked who is asking. Members read the facts, never the payment
-- intent itself (`paid_online` says whether there is one).

alter table public.bookings
  add column refunded_cents int check (refunded_cents is null or refunded_cents > 0),
  add column refunded_at timestamptz,
  add column stripe_refund_id text check (char_length(stripe_refund_id) <= 255),
  add column refund_tries int not null default 0 check (refund_tries >= 0),
  add column refund_problem text check (char_length(refund_problem) <= 300),
  add column refund_problem_at timestamptz,
  add column paid_online boolean generated always as (stripe_payment_intent_id is not null) stored,
  add constraint bookings_refund_together check ((refunded_cents is null) = (refunded_at is null));

grant select (refunded_cents, refunded_at, refund_problem, refund_problem_at, paid_online)
  on public.bookings to authenticated;

-- `charge.refunded` finds its booking by payment intent.
create index bookings_payment_intent on public.bookings (tenant_id, stripe_payment_intent_id)
  where stripe_payment_intent_id is not null;

-- ---------------------------------------------------------------------------
-- A refund we asked Stripe for went through. True the first time only.
-- ---------------------------------------------------------------------------
create function public.record_booking_refund(
  p_tenant_id uuid,
  p_booking_id uuid,
  p_refund_id text,
  p_cents int
)
returns boolean
language plpgsql security definer set search_path = ''
as $$
begin
  if p_cents is null or p_cents <= 0 then
    raise exception 'A refund needs an amount' using errcode = '22023';
  end if;
  update public.bookings b
  set refunded_cents = p_cents, refunded_at = now(), stripe_refund_id = p_refund_id,
      refund_problem = null, refund_problem_at = null
  where b.id = p_booking_id and b.tenant_id = p_tenant_id
    and b.stripe_payment_intent_id is not null
    and b.refunded_at is null;
  return found;
end;
$$;

-- ---------------------------------------------------------------------------
-- Stripe said no. Kept in plain words until a refund goes through; counts the
-- try so the next press is a fresh ask. Nothing is recorded as refunded.
-- ---------------------------------------------------------------------------
create function public.note_booking_refund_problem(
  p_tenant_id uuid,
  p_booking_id uuid,
  p_problem text
)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  update public.bookings b
  set refund_tries = b.refund_tries + 1,
      refund_problem = left(coalesce(nullif(btrim(p_problem), ''), 'Stripe said no.'), 300),
      refund_problem_at = now()
  where b.id = p_booking_id and b.tenant_id = p_tenant_id
    and b.refunded_at is null;
end;
$$;

-- ---------------------------------------------------------------------------
-- A refund seen on a business's Stripe account (`charge.refunded`), made by
-- us or in the Stripe dashboard. Matched by the connected account and the
-- payment intent, never by anything the event says about our ids.
-- Answers recorded, already (the larger amount is kept) or not_ours.
-- ---------------------------------------------------------------------------
create function public.record_stripe_refund(
  p_account text,
  p_payment_intent text,
  p_refund_id text,
  p_refunded_cents int
)
returns text
language plpgsql security definer set search_path = ''
as $$
declare
  v_booking public.bookings;
begin
  if coalesce(p_account, '') = '' or coalesce(p_payment_intent, '') = ''
     or coalesce(p_refunded_cents, 0) <= 0 then
    return 'not_ours';
  end if;
  select b.* into v_booking
  from public.bookings b
  join public.connections c
    on c.tenant_id = b.tenant_id and c.provider = 'stripe' and c.status = 'active'
   and c.external_account_id = p_account
  where b.stripe_payment_intent_id = p_payment_intent
  order by b.created_at
  limit 1
  for update of b;
  if not found then
    return 'not_ours';
  end if;
  if v_booking.refunded_at is not null then
    -- A second partial refund in the dashboard: keep the whole amount back.
    update public.bookings b
    set refunded_cents = greatest(b.refunded_cents, p_refunded_cents)
    where b.id = v_booking.id and b.refunded_cents < p_refunded_cents;
    return 'already';
  end if;
  update public.bookings b
  set refunded_cents = p_refunded_cents, refunded_at = now(),
      stripe_refund_id = coalesce(b.stripe_refund_id, p_refund_id),
      refund_problem = null, refund_problem_at = null
  where b.id = v_booking.id;
  return 'recorded';
end;
$$;

revoke all on function public.record_booking_refund(uuid, uuid, text, int) from public, anon, authenticated;
revoke all on function public.note_booking_refund_problem(uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.record_stripe_refund(text, text, text, int) from public, anon, authenticated;
grant execute on function public.record_booking_refund(uuid, uuid, text, int) to service_role;
grant execute on function public.note_booking_refund_problem(uuid, uuid, text) to service_role;
grant execute on function public.record_stripe_refund(text, text, text, int) to service_role;
