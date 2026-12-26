-- Your list: a workspace emails its own people (Social → Emails).
--
--   subscribers             who is on the list, how they joined and what they said yes to
--   email_list_settings     the sender, the postal address, the domain's state at Postmark,
--                           and "Add people who book to my list"
--   email_campaigns         one send of a designed email to an audience, now or later
--   email_campaign_sends    one row per person per campaign: the once-only record
--
-- Rules held here, not in code:
--   * Someone who unsubscribed, bounced or complained is never put back on the
--     list by anything automatic (a booking, a backfill, an import, a person's
--     typing). Only their own click on a confirmation link does that.
--   * A website sign-up is "pending" until its confirmation link is clicked.
--   * A campaign goes to each address at most once: its sends are unique per
--     campaign and address, handed out once, and a send we never heard back
--     about is "unsure" and never tried again by itself.
--   * A campaign can't be scheduled until the sending domain is verified and a
--     postal address is set; the worker checks again when it starts.
--   * Class news (one date's bookings) goes to that date's confirmed bookings
--     even if they unsubscribed from marketing, but never to an address that
--     bounced or complained.

-- ---------------------------------------------------------------------------
-- Settings
-- ---------------------------------------------------------------------------

create table public.email_list_settings (
  tenant_id uuid primary key references public.tenants (id) on delete cascade,
  sender_name text not null default '' check (char_length(sender_name) <= 80),
  sender_email text not null default ''
    check (sender_email = lower(sender_email) and char_length(sender_email) <= 254),
  reply_to text not null default ''
    check (reply_to = lower(reply_to) and char_length(reply_to) <= 254),
  -- CAN-SPAM: a real postal address in every marketing email.
  mailing_address text not null default '' check (char_length(mailing_address) <= 400),
  -- "Add people who book to my list". Off for every workspace to begin with.
  auto_add_bookers boolean not null default false,
  auto_add_changed_at timestamptz,
  -- Postmark's open and click tracking. Off unless a person turns them on.
  track_opens boolean not null default false,
  track_clicks boolean not null default false,
  -- The sending domain at Postmark. Written only by the server (service role)
  -- from what Postmark's API answered; never typed by a person.
  domain text not null default '' check (domain = lower(domain) and char_length(domain) <= 253),
  postmark_domain_id bigint,
  dkim_host text not null default '' check (char_length(dkim_host) <= 300),
  dkim_value text not null default '' check (char_length(dkim_value) <= 2000),
  return_path_host text not null default '' check (char_length(return_path_host) <= 300),
  return_path_value text not null default '' check (char_length(return_path_value) <= 300),
  dkim_verified boolean not null default false,
  return_path_verified boolean not null default false,
  domain_checked_at timestamptz,
  updated_at timestamptz not null default now()
);
alter table public.email_list_settings enable row level security;
create policy "members read their list settings" on public.email_list_settings
  for select to authenticated using (tenant_id in (select private.user_tenant_ids()));
create policy "only people with the tool read it" on public.email_list_settings as restrictive
  for select to authenticated
  using (tenant_id in (select private.tool_tenant_ids(array['social']::text[])));
create trigger tool_write_guard before insert or update or delete on public.email_list_settings
  for each row execute function private.tool_write_guard('social');
revoke all on public.email_list_settings from public, anon, authenticated, service_role;
grant select on public.email_list_settings to authenticated, service_role;

-- The row, made on first use.
create function private.email_list_settings_of(p_tenant_id uuid)
returns public.email_list_settings
language plpgsql security definer set search_path = ''
as $$
declare
  v_row public.email_list_settings;
begin
  select * into v_row from public.email_list_settings s where s.tenant_id = p_tenant_id;
  if not found then
    insert into public.email_list_settings (tenant_id) values (p_tenant_id)
    on conflict (tenant_id) do nothing;
    select * into v_row from public.email_list_settings s where s.tenant_id = p_tenant_id;
  end if;
  return v_row;
end;
$$;
revoke all on function private.email_list_settings_of(uuid) from public;

create function private.plain_email(p_value text)
returns text
language sql immutable set search_path = ''
as $$
  select case
    when lower(btrim(coalesce(p_value, ''))) ~ '^[^\s@,;<>"]+@[^\s@,;<>"]+\.[a-z]{2,}$'
     and char_length(btrim(p_value)) <= 254
    then lower(btrim(p_value))
  end
$$;
revoke all on function private.plain_email(text) from public;

-- Why campaigns can't go yet, or null when they can.
--   no_sender           no sender address
--   domain_unverified   the sender's domain isn't verified at Postmark (DKIM and Return-Path)
--   no_address          no postal address
create function private.email_sending_problem(p_tenant_id uuid)
returns text
language sql stable security definer set search_path = ''
as $$
  select case
    when s.tenant_id is null or s.sender_email = '' then 'no_sender'
    when s.domain = '' or split_part(s.sender_email, '@', 2) <> s.domain
      or not s.dkim_verified or not s.return_path_verified then 'domain_unverified'
    when btrim(s.mailing_address) = '' then 'no_address'
  end
  from (select p_tenant_id as id) t
  left join public.email_list_settings s on s.tenant_id = t.id
$$;
revoke all on function private.email_sending_problem(uuid) from public;

create function public.email_sending_problem(p_tenant_id uuid)
returns text
language plpgsql stable security definer set search_path = ''
as $$
begin
  if (select auth.uid()) is not null then
    perform private.require_tool(p_tenant_id, 'social');
  end if;
  return private.email_sending_problem(p_tenant_id);
end;
$$;
revoke all on function public.email_sending_problem(uuid) from public, anon;
grant execute on function public.email_sending_problem(uuid) to authenticated, service_role;

-- Sender, reply-to, postal address and tracking. Owners and admins. A new
-- sender domain clears what Postmark said about the old one.
create function public.save_email_list_settings(
  p_tenant_id uuid,
  p_sender_name text,
  p_sender_email text,
  p_reply_to text,
  p_mailing_address text,
  p_track_opens boolean default false,
  p_track_clicks boolean default false
)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_sender text := private.plain_email(p_sender_email);
  v_reply text := nullif(btrim(coalesce(p_reply_to, '')), '');
  v_old public.email_list_settings;
begin
  perform private.require_manager(p_tenant_id);
  perform private.require_tool(p_tenant_id, 'social');
  if coalesce(btrim(p_sender_email), '') <> '' and v_sender is null then
    raise exception 'bad_sender' using errcode = '22023';
  end if;
  if v_reply is not null and private.plain_email(v_reply) is null then
    raise exception 'bad_reply_to' using errcode = '22023';
  end if;
  v_old := private.email_list_settings_of(p_tenant_id);
  -- A campaign scheduled or on its way needs its postal address and its
  -- sender's domain: they can't be taken away under it.
  if exists (select 1 from public.email_campaigns c
             where c.tenant_id = p_tenant_id and c.status in ('scheduled', 'sending'))
     and (btrim(coalesce(p_mailing_address, '')) = ''
          or coalesce(split_part(v_sender, '@', 2), '') <> v_old.domain) then
    raise exception 'campaign_waiting' using errcode = 'P0001';
  end if;
  update public.email_list_settings s
  set sender_name = left(btrim(regexp_replace(coalesce(p_sender_name, ''), '[\r\n"<>]+', ' ', 'g')), 80),
      sender_email = coalesce(v_sender, ''),
      reply_to = coalesce(private.plain_email(v_reply), ''),
      mailing_address = left(btrim(coalesce(p_mailing_address, '')), 400),
      track_opens = coalesce(p_track_opens, false),
      track_clicks = coalesce(p_track_clicks, false),
      updated_at = now()
  where s.tenant_id = p_tenant_id;
  if coalesce(split_part(v_sender, '@', 2), '') <> v_old.domain and v_old.domain <> '' then
    update public.email_list_settings s
    set domain = '', postmark_domain_id = null, dkim_host = '', dkim_value = '',
        return_path_host = '', return_path_value = '', dkim_verified = false,
        return_path_verified = false, domain_checked_at = null
    where s.tenant_id = p_tenant_id;
  end if;
end;
$$;
revoke all on function public.save_email_list_settings(uuid, text, text, text, text, boolean, boolean)
  from public, anon;
grant execute on function public.save_email_list_settings(uuid, text, text, text, text, boolean, boolean)
  to authenticated;

-- Which workspace holds each sending domain on our Postmark account (a
-- domain there can send for anyone on the account, so it must be one
-- workspace's). A claim that has been verified (both records seen) is kept
-- for good, so the workspace can come back to it and nobody can take it
-- over. An unverified claim only holds for seven days, so nobody can sit on
-- someone else's domain: after that, whoever sets it up next takes it.
create table private.email_sending_domains (
  postmark_domain_id bigint primary key,
  domain text not null unique check (domain = lower(domain)),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  claimed_at timestamptz not null default now(),
  verified_at timestamptz
);

create function private.domain_claim_binding(p_claim private.email_sending_domains)
returns boolean
language sql stable set search_path = ''
as $$ select p_claim.verified_at is not null or p_claim.claimed_at > now() - interval '7 days' $$;
revoke all on function private.domain_claim_binding(private.email_sending_domains) from public;
revoke all on private.email_sending_domains from public, anon, authenticated;

-- Who holds a domain (by Postmark's id or by name), or null. Server only.
create function public.email_domain_claimant(p_domain text, p_postmark_domain_id bigint)
returns uuid
language sql stable security definer set search_path = ''
as $$
  select d.tenant_id from private.email_sending_domains d
  where (d.postmark_domain_id = p_postmark_domain_id or d.domain = lower(btrim(coalesce(p_domain, ''))))
    and private.domain_claim_binding(d)
  limit 1
$$;
revoke all on function public.email_domain_claimant(text, bigint) from public, anon, authenticated;
grant execute on function public.email_domain_claimant(text, bigint) to service_role;

-- What Postmark's API said about the sending domain. Server only: the app
-- checks the person is an owner or admin, asks Postmark, then writes this.
-- Refuses ('domain_taken') a domain another workspace holds (verified, or
-- set up in the last seven days); takes over a stale unverified claim.
create function public.note_email_domain(
  p_tenant_id uuid,
  p_domain text,
  p_postmark_domain_id bigint,
  p_dkim_host text,
  p_dkim_value text,
  p_return_path_host text,
  p_return_path_value text,
  p_dkim_verified boolean,
  p_return_path_verified boolean
)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_domain text := lower(btrim(coalesce(p_domain, '')));
  v_verified boolean := coalesce(p_dkim_verified, false) and coalesce(p_return_path_verified, false);
  v_claim private.email_sending_domains;
begin
  if p_postmark_domain_id is not null and v_domain <> '' then
    select * into v_claim from private.email_sending_domains d
    where d.postmark_domain_id = p_postmark_domain_id or d.domain = v_domain
    for update;
    if found and v_claim.tenant_id <> p_tenant_id and private.domain_claim_binding(v_claim) then
      raise exception 'domain_taken' using errcode = 'P0001';
    end if;
    if found then
      update private.email_sending_domains d
      set tenant_id = p_tenant_id,
          domain = v_domain,
          claimed_at = case when d.tenant_id = p_tenant_id then d.claimed_at else now() end,
          verified_at = case when v_verified then coalesce(d.verified_at, now())
                             when d.tenant_id = p_tenant_id then d.verified_at end
      where d.postmark_domain_id = v_claim.postmark_domain_id;
    else
      insert into private.email_sending_domains (postmark_domain_id, domain, tenant_id, verified_at)
      values (p_postmark_domain_id, v_domain, p_tenant_id, case when v_verified then now() end);
    end if;
  end if;
  perform private.email_list_settings_of(p_tenant_id);
  update public.email_list_settings s
  set domain = v_domain,
      postmark_domain_id = p_postmark_domain_id,
      dkim_host = left(coalesce(p_dkim_host, ''), 300),
      dkim_value = left(coalesce(p_dkim_value, ''), 2000),
      return_path_host = left(coalesce(p_return_path_host, ''), 300),
      return_path_value = left(coalesce(p_return_path_value, ''), 300),
      dkim_verified = coalesce(p_dkim_verified, false),
      return_path_verified = coalesce(p_return_path_verified, false),
      domain_checked_at = now(),
      updated_at = now()
  where s.tenant_id = p_tenant_id;
end;
$$;
revoke all on function public.note_email_domain(uuid, text, bigint, text, text, text, text, boolean, boolean)
  from public, anon, authenticated;
grant execute on function public.note_email_domain(uuid, text, bigint, text, text, text, text, boolean, boolean)
  to service_role;

-- ---------------------------------------------------------------------------
-- Subscribers
-- ---------------------------------------------------------------------------

create table public.subscribers (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  email text not null check (email = lower(email) and char_length(email) between 3 and 254),
  name text not null default '' check (char_length(name) <= 120),
  status text not null check (status in ('pending', 'subscribed', 'unsubscribed', 'bounced', 'complained')),
  source text not null check (source in ('website', 'booking', 'eventbrite', 'import', 'manual')),
  -- When and how they said yes. For a website sign-up, consent_at is the
  -- click on the confirmation link.
  consent_at timestamptz,
  consent_text text not null default '' check (char_length(consent_text) <= 500),
  confirmed_at timestamptz,
  confirm_sent_at timestamptz,
  unsubscribed_at timestamptz,
  tags text[] not null default '{}' check (cardinality(tags) <= 30),
  -- A line from the business about this person (e.g. from a spreadsheet).
  notes text not null default '' check (char_length(notes) <= 500),
  -- They unsubscribed from a class-news email (or asked Postmark to stop):
  -- no class news either, from then on.
  no_class_news boolean not null default false,
  -- Confirmation emails sent for this sign-up; at most three, ever, until
  -- they confirm.
  confirm_count integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, email)
);
create index subscribers_tenant_status_idx on public.subscribers (tenant_id, status);
create index subscribers_tags_idx on public.subscribers using gin (tags);
alter table public.subscribers enable row level security;
create policy "members read their list" on public.subscribers
  for select to authenticated using (tenant_id in (select private.user_tenant_ids()));
create policy "only people with the tool read it" on public.subscribers as restrictive
  for select to authenticated
  using (tenant_id in (select private.tool_tenant_ids(array['social']::text[])));
create trigger tool_write_guard before insert or update or delete on public.subscribers
  for each row execute function private.tool_write_guard('social');
revoke all on public.subscribers from public, anon, authenticated, service_role;
grant select on public.subscribers to authenticated, service_role;

-- Statuses that keep a person off the list until they say yes again themselves.
create function private.list_stopped(p_status text)
returns boolean
language sql immutable set search_path = ''
as $$ select p_status in ('unsubscribed', 'bounced', 'complained') $$;
revoke all on function private.list_stopped(text) from public;

create function private.clean_tags(p_tags text[])
returns text[]
language sql immutable set search_path = ''
as $$
  select coalesce(array_agg(t order by t), '{}')
  from (select distinct left(lower(btrim(regexp_replace(x, '\s+', ' ', 'g'))), 40) as t
        from unnest(coalesce(p_tags, '{}')) x) s
  where t <> ''
$$;
revoke all on function private.clean_tags(text[]) from public;

-- Adds someone who booked. Does nothing unless "Add people who book to my
-- list" is on. Never touches anyone already on the list, except a pending
-- website sign-up, whose booking counts as their yes. Never re-adds someone
-- who unsubscribed, bounced or complained.
create function private.list_add_booker(
  p_tenant_id uuid, p_email text, p_name text, p_source text, p_at timestamptz,
  p_text text default null)
returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v_email text := private.plain_email(p_email);
  v_text text := left(coalesce(p_text, case when p_source = 'eventbrite'
    then 'Booked a class through Eventbrite while "Add people who book to my list" was on.'
    else 'Booked a class online while "Add people who book to my list" was on; our booking pages say: "We''ll also send you occasional news. Unsubscribe any time."' end), 500);
begin
  if v_email is null or not exists (
      select 1 from public.email_list_settings s
      where s.tenant_id = p_tenant_id and s.auto_add_bookers) then
    return false;
  end if;
  insert into public.subscribers as s
    (tenant_id, email, name, status, source, consent_at, consent_text)
  values (p_tenant_id, v_email, left(btrim(coalesce(p_name, '')), 120), 'subscribed',
          case when p_source = 'eventbrite' then 'eventbrite' else 'booking' end,
          coalesce(p_at, now()), v_text)
  on conflict (tenant_id, email) do update
    set status = 'subscribed', consent_at = excluded.consent_at,
        consent_text = excluded.consent_text, updated_at = now(),
        name = case when s.name = '' then excluded.name else s.name end
    where s.status = 'pending';
  return found;
end;
$$;
revoke all on function private.list_add_booker(uuid, text, text, text, timestamptz, text) from public;

-- Which bookings put a person on the list: confirmed, made online (our pages
-- or the business's website) or through Eventbrite; not one added by hand,
-- not a shop order, not a shop's history, not one that asked for no emails.
create function private.booking_joins_list(p_booking public.bookings)
returns boolean
language sql stable set search_path = ''
as $$
  select p_booking.status = 'confirmed'
     and p_booking.source in ('online', 'eventbrite')
     and p_booking.shop_order_id is null
     and not p_booking.history_only
     and p_booking.email_opt_in
     and coalesce(p_booking.customer_email, '') <> ''
$$;
revoke all on function private.booking_joins_list(public.bookings) from public;

create function private.bookings_join_list()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if private.booking_joins_list(new)
     and (tg_op = 'INSERT' or old.status is distinct from 'confirmed') then
    begin
      perform private.list_add_booker(new.tenant_id, new.customer_email, new.customer_name,
                                      new.source, coalesce(new.confirmed_at, now()));
    exception when insufficient_privilege then
      -- A teammate without Social confirmed it: the booking still goes through.
      null;
    end;
  end if;
  return new;
end;
$$;
revoke all on function private.bookings_join_list() from public;
create trigger bookings_join_list after insert or update of status on public.bookings
  for each row execute function private.bookings_join_list();

-- How many people the backfill would add: distinct addresses from earlier
-- confirmed bookings that aren't on the list at all.
create function public.email_list_backfill_count(p_tenant_id uuid)
returns integer
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform private.require_manager(p_tenant_id);
  perform private.require_tool(p_tenant_id, 'social');
  return (
    select count(distinct private.plain_email(b.customer_email))::int
    from public.bookings b
    where b.tenant_id = p_tenant_id and private.booking_joins_list(b)
      and private.plain_email(b.customer_email) is not null
      and not exists (select 1 from public.subscribers s
                      where s.tenant_id = p_tenant_id
                        and s.email = private.plain_email(b.customer_email)
                        and s.status <> 'pending'));
end;
$$;
revoke all on function public.email_list_backfill_count(uuid) from public, anon;
grant execute on function public.email_list_backfill_count(uuid) to authenticated;

-- Turns "Add people who book to my list" on or off. Turning it on with
-- p_backfill adds everyone who booked before (the person saw the count
-- first). Returns how many were added.
create function public.set_email_list_auto_add(
  p_tenant_id uuid, p_on boolean, p_backfill boolean default false)
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  v_added int := 0;
  v_row record;
  v_who text := (select u.email from auth.users u where u.id = (select auth.uid()));
begin
  perform private.require_manager(p_tenant_id);
  perform private.require_tool(p_tenant_id, 'social');
  perform private.email_list_settings_of(p_tenant_id);
  update public.email_list_settings s
  set auto_add_bookers = coalesce(p_on, false), auto_add_changed_at = now(), updated_at = now()
  where s.tenant_id = p_tenant_id;
  if coalesce(p_on, false) and coalesce(p_backfill, false) then
    for v_row in
      select distinct on (private.plain_email(b.customer_email))
             b.customer_email, b.customer_name, b.source, coalesce(b.confirmed_at, b.created_at) as at
      from public.bookings b
      where b.tenant_id = p_tenant_id and private.booking_joins_list(b)
        and private.plain_email(b.customer_email) is not null
      order by private.plain_email(b.customer_email), coalesce(b.confirmed_at, b.created_at)
    loop
      if private.list_add_booker(p_tenant_id, v_row.customer_email, v_row.customer_name,
                                 v_row.source, v_row.at,
                                 'Booked a class before the list was switched on (' ||
                                 case when v_row.source = 'eventbrite' then 'through Eventbrite' else 'online' end ||
                                 '); added by ' || coalesce(v_who, 'a teammate') ||
                                 ' when turning on "Add people who book to my list".') then
        v_added := v_added + 1;
      end if;
    end loop;
  end if;
  return v_added;
end;
$$;
revoke all on function public.set_email_list_auto_add(uuid, boolean, boolean) from public, anon;
grant execute on function public.set_email_list_auto_add(uuid, boolean, boolean) to authenticated;

-- Adds one person by hand. The person adding must tick "They agreed to hear
-- from you". Someone who unsubscribed, bounced or complained is refused
-- ('they_stopped'): only they can sign up again. Returns the subscriber's id.
create function public.add_list_subscriber(
  p_tenant_id uuid, p_email text, p_name text, p_tags text[], p_consent boolean)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_email text := private.plain_email(p_email);
  v_row public.subscribers;
  v_id uuid;
  v_who text := (select u.email from auth.users u where u.id = (select auth.uid()));
begin
  perform private.require_manager(p_tenant_id);
  perform private.require_tool(p_tenant_id, 'social');
  if not coalesce(p_consent, false) then
    raise exception 'needs_consent' using errcode = '22023';
  end if;
  if v_email is null then
    raise exception 'bad_email' using errcode = '22023';
  end if;
  select * into v_row from public.subscribers s
  where s.tenant_id = p_tenant_id and s.email = v_email for update;
  if found and private.list_stopped(v_row.status) then
    raise exception 'they_stopped' using errcode = 'P0001';
  end if;
  if (select count(*) from public.subscribers s where s.tenant_id = p_tenant_id) >= 100000 then
    raise exception 'list_full' using errcode = 'P0001';
  end if;
  insert into public.subscribers as s
    (tenant_id, email, name, status, source, consent_at, consent_text, tags)
  values (p_tenant_id, v_email, left(btrim(coalesce(p_name, '')), 120), 'subscribed', 'manual',
          now(), left('Added by hand by ' || coalesce(v_who, 'a teammate')
                      || ', who ticked "They agreed to hear from you".', 500),
          private.clean_tags(p_tags))
  on conflict (tenant_id, email) do update
    set name = case when btrim(coalesce(p_name, '')) <> '' then left(btrim(p_name), 120) else s.name end,
        tags = private.clean_tags(s.tags || coalesce(p_tags, '{}')),
        status = 'subscribed',
        consent_at = case when s.status = 'pending' then excluded.consent_at else s.consent_at end,
        consent_text = case when s.status = 'pending' then excluded.consent_text else s.consent_text end,
        updated_at = now()
    where not private.list_stopped(s.status)
  returning s.id into v_id;
  if v_id is null then
    raise exception 'they_stopped' using errcode = 'P0001';
  end if;
  return v_id;
end;
$$;
revoke all on function public.add_list_subscriber(uuid, text, text, text[], boolean) from public, anon;
grant execute on function public.add_list_subscriber(uuid, text, text, text[], boolean) to authenticated;

-- Brings people across from a spreadsheet: p_rows is
-- [{email, name?, tags?: [text], notes?}]. Needs the same tick as adding by
-- hand AND where they agreed (p_consent_text, e.g. "Sign-up sheet at
-- classes, 2025"), kept as each new person's consent_text. Only NEW people
-- are written: someone already on the list is left exactly as they are, and
-- someone who unsubscribed, bounced or complained is never re-added. So the
-- same file again changes nothing. Nothing is ever sent. With p_dry_run
-- nothing is written and the same answer comes back, for the preview:
--   {added, unchanged, stopped: [{row, email, status}], bad: [{row, reason}], twice}
-- where row is the 1-based position in p_rows.
create function public.import_list_subscribers(
  p_tenant_id uuid, p_rows jsonb, p_tags text[], p_consent boolean, p_consent_text text,
  p_dry_run boolean)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_row jsonb;
  v_at int := 0;
  v_raw text;
  v_email text;
  v_status text;
  v_seen text[] := '{}';
  v_added int := 0;
  v_unchanged int := 0;
  v_stopped jsonb := '[]'::jsonb;
  v_bad jsonb := '[]'::jsonb;
  v_twice int := 0;
  v_where text := left(btrim(regexp_replace(coalesce(p_consent_text, ''), '\s+', ' ', 'g')), 300);
  v_who text := (select u.email from auth.users u where u.id = (select auth.uid()));
  v_tags text[];
begin
  perform private.require_manager(p_tenant_id);
  perform private.require_tool(p_tenant_id, 'social');
  if not coalesce(p_consent, false) then
    raise exception 'needs_consent' using errcode = '22023';
  end if;
  if v_where = '' then
    raise exception 'needs_consent_text' using errcode = '22023';
  end if;
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) > 5000 then
    raise exception 'too_many_rows' using errcode = '22023';
  end if;
  for v_row in select * from jsonb_array_elements(p_rows) loop
    v_at := v_at + 1;
    v_raw := btrim(coalesce(v_row ->> 'email', ''));
    if v_raw = '' then
      v_bad := v_bad || jsonb_build_object('row', v_at, 'reason', 'empty');
      continue;
    end if;
    v_email := private.plain_email(v_raw);
    if v_email is null then
      v_bad := v_bad || jsonb_build_object('row', v_at, 'reason', 'not_an_email');
      continue;
    end if;
    if v_email = any (v_seen) then
      v_twice := v_twice + 1;
      continue;
    end if;
    v_seen := v_seen || v_email;
    select s.status into v_status from public.subscribers s
    where s.tenant_id = p_tenant_id and s.email = v_email;
    if found and private.list_stopped(v_status) then
      v_stopped := v_stopped || jsonb_build_object('row', v_at, 'email', v_email, 'status', v_status);
      continue;
    elsif found then
      v_unchanged := v_unchanged + 1;
      continue;
    end if;
    v_added := v_added + 1;
    if coalesce(p_dry_run, true) then
      continue;
    end if;
    v_tags := private.clean_tags(coalesce(p_tags, '{}') || coalesce(
      (select array_agg(x) from jsonb_array_elements_text(
         case when jsonb_typeof(v_row -> 'tags') = 'array' then v_row -> 'tags' else '[]'::jsonb end) x),
      '{}'));
    insert into public.subscribers
      (tenant_id, email, name, status, source, consent_at, consent_text, tags, notes)
    values (p_tenant_id, v_email, left(btrim(coalesce(v_row ->> 'name', '')), 120), 'subscribed',
            'import', now(),
            left(v_where || ' (brought across from a spreadsheet by ' || coalesce(v_who, 'a teammate')
                 || ', who ticked "They agreed to hear from you")', 500),
            v_tags, left(btrim(coalesce(v_row ->> 'notes', '')), 500))
    on conflict (tenant_id, email) do nothing;
  end loop;
  if not coalesce(p_dry_run, true)
     and (select count(*) from public.subscribers s where s.tenant_id = p_tenant_id) > 100000 then
    raise exception 'list_full' using errcode = 'P0001';
  end if;
  return jsonb_build_object('added', v_added, 'unchanged', v_unchanged, 'stopped', v_stopped,
                            'bad', v_bad, 'twice', v_twice);
end;
$$;
revoke all on function public.import_list_subscribers(uuid, jsonb, text[], boolean, text, boolean) from public, anon;
grant execute on function public.import_list_subscribers(uuid, jsonb, text[], boolean, text, boolean) to authenticated;

-- Every tag in use, with how many people have it (p_subscribed_only: only
-- subscribed people), for the tag pickers.
create function public.email_list_tags(p_tenant_id uuid, p_subscribed_only boolean default false)
returns table (tag text, people integer)
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform private.require_tool(p_tenant_id, 'social');
  return query
  select t, count(*)::int
  from public.subscribers s, unnest(s.tags) t
  where s.tenant_id = p_tenant_id
    and (not coalesce(p_subscribed_only, false) or s.status = 'subscribed')
  group by t
  order by t
  limit 500;
end;
$$;
revoke all on function public.email_list_tags(uuid, boolean) from public, anon;
grant execute on function public.email_list_tags(uuid, boolean) to authenticated;

-- Adds and takes off tags for several people at once.
create function public.tag_list_subscribers(
  p_tenant_id uuid, p_ids uuid[], p_add text[], p_remove text[])
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  v_count int;
begin
  perform private.require_manager(p_tenant_id);
  perform private.require_tool(p_tenant_id, 'social');
  update public.subscribers s
  set tags = private.clean_tags(
        array(select t from unnest(private.clean_tags(s.tags || coalesce(p_add, '{}'))) t
              where t <> all (private.clean_tags(p_remove)))),
      updated_at = now()
  where s.tenant_id = p_tenant_id and s.id = any (coalesce(p_ids, '{}'));
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
revoke all on function public.tag_list_subscribers(uuid, uuid[], text[], text[]) from public, anon;
grant execute on function public.tag_list_subscribers(uuid, uuid[], text[], text[]) to authenticated;

-- Unsubscribes someone on their behalf (they asked by reply, say).
create function public.unsubscribe_list_subscriber(p_tenant_id uuid, p_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.require_manager(p_tenant_id);
  perform private.require_tool(p_tenant_id, 'social');
  update public.subscribers s
  set status = 'unsubscribed', unsubscribed_at = now(), updated_at = now()
  where s.tenant_id = p_tenant_id and s.id = p_id and s.status in ('pending', 'subscribed');
  if not found and not exists (select 1 from public.subscribers s
                               where s.tenant_id = p_tenant_id and s.id = p_id) then
    raise exception 'Not found' using errcode = 'P0002';
  end if;
end;
$$;
revoke all on function public.unsubscribe_list_subscriber(uuid, uuid) from public, anon;
grant execute on function public.unsubscribe_list_subscriber(uuid, uuid) to authenticated;

-- Takes someone off the list altogether. Someone who unsubscribed, bounced
-- or complained stays as they are ('they_stopped'), so nothing ever adds
-- them back by mistake.
create function public.remove_list_subscriber(p_tenant_id uuid, p_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_status text;
begin
  perform private.require_manager(p_tenant_id);
  perform private.require_tool(p_tenant_id, 'social');
  select s.status into v_status from public.subscribers s
  where s.tenant_id = p_tenant_id and s.id = p_id for update;
  if not found then
    raise exception 'Not found' using errcode = 'P0002';
  end if;
  if private.list_stopped(v_status) then
    raise exception 'they_stopped' using errcode = 'P0001';
  end if;
  delete from public.subscribers s where s.tenant_id = p_tenant_id and s.id = p_id;
end;
$$;
revoke all on function public.remove_list_subscriber(uuid, uuid) from public, anon;
grant execute on function public.remove_list_subscriber(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- The website sign-up and its confirmation (server only)
-- ---------------------------------------------------------------------------

-- A sign-up from the business's website form. Answers what to tell the
-- person ('check_email' or 'subscribed') and whether to send the
-- confirmation email now (at most once every ten minutes per address).
-- Never changes the status of someone already on the list: a pending
-- person stays pending, someone who stopped stays stopped until they click.
create function public.list_website_signup(
  p_tenant_id uuid, p_email text, p_name text, p_consent_text text)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_email text := private.plain_email(p_email);
  v_row public.subscribers;
  v_send boolean;
begin
  if v_email is null then
    raise exception 'bad_email' using errcode = '22023';
  end if;
  select * into v_row from public.subscribers s
  where s.tenant_id = p_tenant_id and s.email = v_email for update;
  if not found then
    if (select count(*) from public.subscribers s where s.tenant_id = p_tenant_id) >= 100000 then
      raise exception 'list_full' using errcode = 'P0001';
    end if;
    insert into public.subscribers (tenant_id, email, name, status, source, consent_text)
    values (p_tenant_id, v_email, left(btrim(coalesce(p_name, '')), 120), 'pending', 'website',
            left(coalesce(p_consent_text, ''), 500))
    returning * into v_row;
  end if;
  if v_row.status = 'subscribed' then
    return jsonb_build_object('status', 'subscribed', 'subscriber_id', v_row.id, 'send', false);
  end if;
  -- Never mail an address that bounced or complained; they're told the same.
  -- At most three confirmation emails per person, ever, ten minutes apart:
  -- a stranger can't use the form to fill someone's inbox.
  v_send := v_row.status not in ('bounced', 'complained')
    and v_row.confirm_count < 3
    and (v_row.confirm_sent_at is null or v_row.confirm_sent_at < now() - interval '10 minutes');
  if v_send then
    update public.subscribers s
    set confirm_sent_at = now(), confirm_count = s.confirm_count + 1
    where s.id = v_row.id;
  end if;
  return jsonb_build_object('status', 'check_email', 'subscriber_id', v_row.id, 'send', v_send);
end;
$$;
revoke all on function public.list_website_signup(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.list_website_signup(uuid, text, text, text) to service_role;

-- The click on a confirmation link (the link's signature and age are
-- checked by the server first). Their own click is the one thing that puts
-- someone who stopped back on the list.
create function public.list_confirm_subscriber(p_tenant_id uuid, p_subscriber_id uuid)
returns text
language plpgsql security definer set search_path = ''
as $$
declare
  v_row public.subscribers;
begin
  select * into v_row from public.subscribers s
  where s.tenant_id = p_tenant_id and s.id = p_subscriber_id for update;
  if not found then
    return 'gone';
  end if;
  if v_row.status = 'subscribed' then
    return 'already';
  end if;
  update public.subscribers s
  set status = 'subscribed', confirmed_at = now(), consent_at = now(),
      source = case when s.status = 'pending' then s.source else 'website' end,
      consent_text = case when s.consent_text = '' or s.status <> 'pending'
        then 'Signed up on the website and clicked the link in the confirmation email.'
        else s.consent_text end,
      unsubscribed_at = null, no_class_news = false, confirm_count = 0, updated_at = now()
  where s.id = v_row.id;
  return 'confirmed';
end;
$$;
revoke all on function public.list_confirm_subscriber(uuid, uuid) from public, anon, authenticated;
grant execute on function public.list_confirm_subscriber(uuid, uuid) to service_role;

-- ---------------------------------------------------------------------------
-- Campaigns
-- ---------------------------------------------------------------------------

create table public.email_campaigns (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  -- The designed email it was made from. The words and pictures sent are the
  -- copy taken when it was scheduled (html), so later edits don't change it.
  email_id uuid references public.emails (id) on delete set null,
  subject text not null check (char_length(btrim(subject)) between 1 and 200),
  preview_text text not null default '' check (char_length(preview_text) <= 200),
  -- {"kind": "all"} | {"kind": "booked"} | {"kind": "session", "session_id": uuid} | {"kind": "tag", "tag": text}
  audience jsonb not null,
  html text not null default '' check (octet_length(html) <= 1048576),
  status text not null default 'draft'
    check (status in ('draft', 'scheduled', 'sending', 'sent', 'canceled')),
  scheduled_at timestamptz,
  -- Who it is from, fixed when sending starts.
  from_name text not null default '',
  from_email text not null default '',
  reply_to text not null default '',
  -- A few plain words when it couldn't go (shown to the team).
  problem text not null default '' check (char_length(problem) <= 300),
  recipient_count integer,
  -- One press of "Send now" / "Schedule": a retried press finds this campaign
  -- instead of making a second one.
  request_key uuid,
  -- The worker leaves the campaign alone until then (the mail service refused
  -- a whole batch, or the workspace's Social tool isn't open).
  next_attempt_at timestamptz,
  started_at timestamptz,
  finished_at timestamptz,
  canceled_at timestamptz,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index email_campaigns_tenant_idx on public.email_campaigns (tenant_id, created_at desc);
create unique index email_campaigns_request_idx on public.email_campaigns (tenant_id, request_key)
  where request_key is not null;
create index email_campaigns_due_idx on public.email_campaigns (scheduled_at)
  where status in ('scheduled', 'sending');
alter table public.email_campaigns enable row level security;
create policy "members read their campaigns" on public.email_campaigns
  for select to authenticated using (tenant_id in (select private.user_tenant_ids()));
create policy "only people with the tool read it" on public.email_campaigns as restrictive
  for select to authenticated
  using (tenant_id in (select private.tool_tenant_ids(array['social']::text[])));
create trigger tool_write_guard before insert or update or delete on public.email_campaigns
  for each row execute function private.tool_write_guard('social');
revoke all on public.email_campaigns from public, anon, authenticated, service_role;
grant select on public.email_campaigns to authenticated, service_role;

create table public.email_campaign_sends (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  campaign_id uuid not null references public.email_campaigns (id) on delete cascade,
  -- Null for class news to someone who isn't on the list.
  subscriber_id uuid references public.subscribers (id) on delete set null,
  email text not null check (email = lower(email)),
  name text not null default '',
  -- queued -> sending -> sent | failed | unsure; skipped when they stopped
  -- before their turn came.
  status text not null default 'queued'
    check (status in ('queued', 'sending', 'sent', 'failed', 'unsure', 'skipped')),
  message_id text unique,
  detail text not null default '' check (char_length(detail) <= 300),
  -- Times it was handed out. Put back only when the mail service plainly
  -- took none of the batch; failed after three.
  tries integer not null default 0,
  claimed_at timestamptz,
  sent_at timestamptz,
  delivered_at timestamptz,
  bounced_at timestamptz,
  complained_at timestamptz,
  unsubscribed_at timestamptz,
  opened_at timestamptz,
  clicked_at timestamptz,
  created_at timestamptz not null default now(),
  -- The once-only rule: one send per campaign per address.
  unique (campaign_id, email)
);
create index email_campaign_sends_queue_idx on public.email_campaign_sends (campaign_id, status);
create index email_campaign_sends_tenant_idx on public.email_campaign_sends (tenant_id);
alter table public.email_campaign_sends enable row level security;
create policy "members read their campaign sends" on public.email_campaign_sends
  for select to authenticated using (tenant_id in (select private.user_tenant_ids()));
create policy "only people with the tool read it" on public.email_campaign_sends as restrictive
  for select to authenticated
  using (tenant_id in (select private.tool_tenant_ids(array['social']::text[])));
create trigger tool_write_guard before insert or update or delete on public.email_campaign_sends
  for each row execute function private.tool_write_guard('social');
revoke all on public.email_campaign_sends from public, anon, authenticated, service_role;
grant select on public.email_campaign_sends to authenticated, service_role;

-- A checked audience, or an exception.
create function private.email_audience_checked(p_tenant_id uuid, p_audience jsonb)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_kind text := p_audience ->> 'kind';
  v_session uuid;
  v_tag text;
begin
  if jsonb_typeof(p_audience) is distinct from 'object' then
    raise exception 'bad_audience' using errcode = '22023';
  end if;
  if v_kind in ('all', 'booked') then
    return jsonb_build_object('kind', v_kind);
  elsif v_kind = 'session' then
    begin
      v_session := (p_audience ->> 'session_id')::uuid;
    exception when others then
      raise exception 'bad_audience' using errcode = '22023';
    end;
    -- Class news is for a class that's on: not cancelled, from two weeks
    -- back to three months ahead (the picker offers the same).
    if not exists (select 1 from public.sessions s
                   where s.id = v_session and s.tenant_id = p_tenant_id
                     and s.cancelled_at is null
                     and s.starts_at between now() - interval '14 days' and now() + interval '90 days') then
      raise exception 'bad_audience' using errcode = '22023';
    end if;
    return jsonb_build_object('kind', 'session', 'session_id', v_session);
  elsif v_kind = 'tag' then
    v_tag := (private.clean_tags(array[p_audience ->> 'tag']))[1];
    if v_tag is null then
      raise exception 'bad_audience' using errcode = '22023';
    end if;
    return jsonb_build_object('kind', 'tag', 'tag', v_tag);
  end if;
  raise exception 'bad_audience' using errcode = '22023';
end;
$$;
revoke all on function private.email_audience_checked(uuid, jsonb) from public;

-- Who an audience is, right now: one row per address.
--   all      everyone subscribed
--   booked   subscribed people with a confirmed booking
--   tag      subscribed people with the tag
--   session  that date's confirmed bookings that take emails, subscribed or
--            not (class news), never an address that bounced, complained or
--            unsubscribed from an earlier class-news email
create function private.email_audience(p_tenant_id uuid, p_audience jsonb)
returns table (email text, name text, subscriber_id uuid)
language sql stable security definer set search_path = ''
as $$
  select s.email, s.name, s.id
  from public.subscribers s
  where s.tenant_id = p_tenant_id and s.status = 'subscribed'
    and (p_audience ->> 'kind') in ('all', 'booked', 'tag')
    and ((p_audience ->> 'kind') <> 'tag' or (p_audience ->> 'tag') = any (s.tags))
    and ((p_audience ->> 'kind') <> 'booked' or exists (
          select 1 from public.bookings b
          where b.tenant_id = p_tenant_id and b.status = 'confirmed'
            and b.customer_email = s.email))
  union all
  select distinct on (lower(b.customer_email))
         lower(b.customer_email), b.customer_name, s.id
  from public.bookings b
  left join public.subscribers s on s.tenant_id = p_tenant_id and s.email = lower(b.customer_email)
  where (p_audience ->> 'kind') = 'session'
    and b.tenant_id = p_tenant_id and b.status = 'confirmed'
    and b.session_id = (p_audience ->> 'session_id')::uuid
    and b.email_opt_in
    and private.plain_email(b.customer_email) is not null
    and coalesce(s.status, '') not in ('bounced', 'complained')
    and not coalesce(s.no_class_news, false)
$$;
revoke all on function private.email_audience(uuid, jsonb) from public;

-- How many people an audience is now (the live count in the send dialog).
create function public.email_audience_count(p_tenant_id uuid, p_audience jsonb)
returns integer
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform private.require_tool(p_tenant_id, 'social');
  return (select count(*)::int
          from private.email_audience(p_tenant_id, private.email_audience_checked(p_tenant_id, p_audience)));
end;
$$;
revoke all on function public.email_audience_count(uuid, jsonb) from public, anon;
grant execute on function public.email_audience_count(uuid, jsonb) to authenticated;

-- Makes or updates a draft campaign. Owners and admins. p_html is the copy of
-- the designed email to send (the server renders it from the email).
create function public.save_email_campaign(
  p_tenant_id uuid, p_campaign_id uuid, p_email_id uuid, p_subject text, p_preview_text text,
  p_audience jsonb, p_html text, p_request_key uuid default null)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_id uuid;
  v_audience jsonb;
begin
  perform private.require_manager(p_tenant_id);
  perform private.require_tool(p_tenant_id, 'social');
  v_audience := private.email_audience_checked(p_tenant_id, p_audience);
  if p_email_id is not null and not exists (
      select 1 from public.emails e where e.id = p_email_id and e.tenant_id = p_tenant_id) then
    raise exception 'Email not found' using errcode = 'P0002';
  end if;
  if char_length(btrim(coalesce(p_subject, ''))) = 0 then
    raise exception 'needs_subject' using errcode = '22023';
  end if;
  if coalesce(p_html, '') = '' or octet_length(p_html) > 1048576 then
    raise exception 'bad_html' using errcode = '22023';
  end if;
  if p_campaign_id is null and p_request_key is not null then
    select c.id into v_id from public.email_campaigns c
    where c.tenant_id = p_tenant_id and c.request_key = p_request_key;
    if v_id is not null then
      -- The same press again: that campaign, whatever became of it, but only
      -- if it is the same email to the same people with the same subject.
      if not exists (select 1 from public.email_campaigns c
                     where c.id = v_id and c.email_id is not distinct from p_email_id
                       and c.subject = left(btrim(p_subject), 200)
                       and c.audience = v_audience) then
        raise exception 'request_changed' using errcode = 'P0001';
      end if;
      return v_id;
    end if;
  end if;
  if p_campaign_id is null then
    if (select count(*) from public.email_campaigns c where c.tenant_id = p_tenant_id) >= 5000 then
      raise exception 'too_many_campaigns' using errcode = 'P0001';
    end if;
    insert into public.email_campaigns
      (tenant_id, email_id, subject, preview_text, audience, html, created_by, request_key)
    values (p_tenant_id, p_email_id, left(btrim(p_subject), 200),
            left(btrim(coalesce(p_preview_text, '')), 200), v_audience, p_html, auth.uid(),
            p_request_key)
    returning id into v_id;
    return v_id;
  end if;
  update public.email_campaigns c
  set email_id = p_email_id, subject = left(btrim(p_subject), 200),
      preview_text = left(btrim(coalesce(p_preview_text, '')), 200),
      audience = v_audience, html = p_html, problem = '', updated_at = now()
  where c.id = p_campaign_id and c.tenant_id = p_tenant_id and c.status = 'draft'
  returning c.id into v_id;
  if v_id is null then
    raise exception 'not_a_draft' using errcode = 'P0001';
  end if;
  return v_id;
end;
$$;
revoke all on function public.save_email_campaign(uuid, uuid, uuid, text, text, jsonb, text, uuid) from public, anon;
grant execute on function public.save_email_campaign(uuid, uuid, uuid, text, text, jsonb, text, uuid) to authenticated;

-- "Send now" (p_at null) or "Schedule". Refused until sending is set up.
-- A schedule in the past is refused; "now" is due at once.
create function public.schedule_email_campaign(p_tenant_id uuid, p_campaign_id uuid, p_at timestamptz)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_problem text;
begin
  perform private.require_manager(p_tenant_id);
  perform private.require_tool(p_tenant_id, 'social');
  v_problem := private.email_sending_problem(p_tenant_id);
  if v_problem is not null then
    raise exception '%', v_problem using errcode = 'P0001';
  end if;
  if p_at is not null and p_at < now() - interval '1 minute' then
    raise exception 'in_the_past' using errcode = '22023';
  end if;
  if p_at is not null and p_at > now() + interval '1 year' then
    raise exception 'too_far' using errcode = '22023';
  end if;
  update public.email_campaigns c
  set status = 'scheduled', scheduled_at = coalesce(p_at, now()), problem = '', updated_at = now()
  where c.id = p_campaign_id and c.tenant_id = p_tenant_id and c.status = 'draft';
  if not found then
    raise exception 'not_a_draft' using errcode = 'P0001';
  end if;
end;
$$;
revoke all on function public.schedule_email_campaign(uuid, uuid, timestamptz) from public, anon;
grant execute on function public.schedule_email_campaign(uuid, uuid, timestamptz) to authenticated;

-- Cancels a draft or a scheduled campaign that hasn't started.
create function public.cancel_email_campaign(p_tenant_id uuid, p_campaign_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.require_manager(p_tenant_id);
  perform private.require_tool(p_tenant_id, 'social');
  update public.email_campaigns c
  set status = 'canceled', canceled_at = now(), updated_at = now()
  where c.id = p_campaign_id and c.tenant_id = p_tenant_id and c.status in ('draft', 'scheduled');
  if not found then
    raise exception 'already_started' using errcode = 'P0001';
  end if;
end;
$$;
revoke all on function public.cancel_email_campaign(uuid, uuid) from public, anon;
grant execute on function public.cancel_email_campaign(uuid, uuid) to authenticated;

-- How a campaign went, for its page.
create function public.email_campaign_figures(p_tenant_id uuid, p_campaign_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  -- The server (service role, no signed-in person) reads any campaign's figures.
  if (select auth.uid()) is not null then
    perform private.require_tool(p_tenant_id, 'social');
  end if;
  return (
    select jsonb_build_object(
      'total', count(*),
      'waiting', count(*) filter (where x.status in ('queued', 'sending')),
      'sent', count(*) filter (where x.status = 'sent'),
      'failed', count(*) filter (where x.status = 'failed'),
      'unsure', count(*) filter (where x.status = 'unsure'),
      'skipped', count(*) filter (where x.status = 'skipped'),
      'delivered', count(*) filter (where x.delivered_at is not null),
      'bounced', count(*) filter (where x.bounced_at is not null),
      'complained', count(*) filter (where x.complained_at is not null),
      'unsubscribed', count(*) filter (where x.unsubscribed_at is not null),
      'opened', count(*) filter (where x.opened_at is not null),
      'clicked', count(*) filter (where x.clicked_at is not null))
    from public.email_campaign_sends x
    where x.tenant_id = p_tenant_id and x.campaign_id = p_campaign_id);
end;
$$;
revoke all on function public.email_campaign_figures(uuid, uuid) from public, anon;
grant execute on function public.email_campaign_figures(uuid, uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Sending (the worker; service role)
-- ---------------------------------------------------------------------------

-- Campaigns due to start, and ones part way through.
create function public.due_email_campaigns(p_limit integer default 5)
returns table (id uuid, tenant_id uuid, status text)
language sql stable security definer set search_path = ''
as $$
  select c.id, c.tenant_id, c.status
  from public.email_campaigns c
  where ((c.status = 'scheduled' and c.scheduled_at <= now()) or c.status = 'sending')
    and (c.next_attempt_at is null or c.next_attempt_at <= now())
  order by c.scheduled_at nulls first
  limit greatest(1, least(coalesce(p_limit, 5), 50))
$$;
revoke all on function public.due_email_campaigns(integer) from public, anon, authenticated;
grant execute on function public.due_email_campaigns(integer) to service_role;

-- The worker leaves a campaign alone for a while (its workspace's Social
-- tool isn't open, say), so it never crowds out the others.
create function public.hold_email_campaign(p_campaign_id uuid, p_seconds integer)
returns void
language sql security definer set search_path = ''
as $$
  update public.email_campaigns c
  set next_attempt_at = now() + make_interval(secs => greatest(60, least(coalesce(p_seconds, 3600), 86400)))
  where c.id = p_campaign_id and c.status in ('scheduled', 'sending')
$$;
revoke all on function public.hold_email_campaign(uuid, integer) from public, anon, authenticated;
grant execute on function public.hold_email_campaign(uuid, integer) to service_role;

-- Starts a due campaign: checks sending is still set up (else back to draft
-- with the problem), fixes the sender, and writes one queued send per
-- address in the audience as it is now. Safe to call twice: a campaign
-- already sending is left as it is, and the sends are unique.
-- Returns the campaign's status afterwards.
create function public.start_email_campaign(p_campaign_id uuid)
returns text
language plpgsql security definer set search_path = ''
as $$
declare
  v_c public.email_campaigns;
  v_s public.email_list_settings;
  v_problem text;
  v_count int;
begin
  select * into v_c from public.email_campaigns c where c.id = p_campaign_id for update;
  if not found then
    return 'gone';
  end if;
  if v_c.status <> 'scheduled' or v_c.scheduled_at > now() then
    return v_c.status;
  end if;
  v_problem := private.email_sending_problem(v_c.tenant_id);
  if v_problem is not null then
    update public.email_campaigns c
    set status = 'draft', problem = v_problem, updated_at = now()
    where c.id = v_c.id;
    return 'draft';
  end if;
  -- The audience is checked again: a class date cancelled or long past by
  -- now sends nothing.
  begin
    perform private.email_audience_checked(v_c.tenant_id, v_c.audience);
  exception when sqlstate '22023' then
    update public.email_campaigns c
    set status = 'draft', problem = 'class_date_gone', updated_at = now()
    where c.id = v_c.id;
    return 'draft';
  end;
  v_s := private.email_list_settings_of(v_c.tenant_id);
  insert into public.email_campaign_sends (tenant_id, campaign_id, subscriber_id, email, name)
  select v_c.tenant_id, v_c.id, a.subscriber_id, a.email, left(coalesce(a.name, ''), 120)
  from private.email_audience(v_c.tenant_id, v_c.audience) a
  on conflict (campaign_id, email) do nothing;
  select count(*) into v_count from public.email_campaign_sends x where x.campaign_id = v_c.id;
  update public.email_campaigns c
  set status = 'sending', started_at = now(), recipient_count = v_count,
      from_name = case when v_s.sender_name <> '' then v_s.sender_name
                       else (select t.name from public.tenants t where t.id = v_c.tenant_id) end,
      from_email = v_s.sender_email,
      reply_to = coalesce(nullif(v_s.reply_to, ''), v_s.sender_email),
      updated_at = now()
  where c.id = v_c.id;
  return 'sending';
end;
$$;
revoke all on function public.start_email_campaign(uuid) from public, anon, authenticated;
grant execute on function public.start_email_campaign(uuid) to service_role;

-- Hands out the next few sends of a sending campaign, each ONCE: they move
-- from queued to sending here, and nothing ever moves them back. Sends whose
-- person stopped since the campaign started are skipped (for class news,
-- only a bounce or complaint skips). A send handed out over 15 minutes ago
-- and never finished is marked unsure, never handed out again. When nothing
-- is left the campaign is marked sent.
create function public.claim_email_campaign_sends(p_campaign_id uuid, p_limit integer default 100)
returns table (id uuid, email text, name text, subscriber_id uuid)
language plpgsql security definer set search_path = ''
as $$
declare
  v_c public.email_campaigns;
begin
  select * into v_c from public.email_campaigns c where c.id = p_campaign_id for update;
  if not found or v_c.status <> 'sending' then
    return;
  end if;
  update public.email_campaign_sends x
  set status = 'unsure', detail = 'We never heard back from the mail service, so we won''t send it again.'
  where x.campaign_id = v_c.id and x.status = 'sending' and x.claimed_at < now() - interval '15 minutes';
  -- Matched by address, not subscriber_id: someone taken off the list
  -- altogether (their row deleted) is skipped too.
  update public.email_campaign_sends x
  set status = 'skipped', detail = 'They came off the list before it was their turn.'
  where x.campaign_id = v_c.id and x.status = 'queued'
    and (case when v_c.audience ->> 'kind' = 'session'
              then exists (select 1 from public.subscribers s
                           where s.tenant_id = x.tenant_id and s.email = x.email
                             and (s.status in ('bounced', 'complained') or s.no_class_news))
              else not exists (select 1 from public.subscribers s
                               where s.tenant_id = x.tenant_id and s.email = x.email
                                 and s.status = 'subscribed') end);
  return query
  with next as (
    select x.id from public.email_campaign_sends x
    where x.campaign_id = v_c.id and x.status = 'queued'
    order by x.created_at, x.id
    limit greatest(1, least(coalesce(p_limit, 100), 500))
    for update skip locked
  )
  update public.email_campaign_sends x
  set status = 'sending', claimed_at = now(), tries = x.tries + 1
  from next
  where x.id = next.id
  returning x.id, x.email, x.name, x.subscriber_id;
  if not found and not exists (
      select 1 from public.email_campaign_sends x
      where x.campaign_id = v_c.id and x.status in ('queued', 'sending')) then
    update public.email_campaigns c
    set status = 'sent', finished_at = now(), updated_at = now()
    where c.id = v_c.id;
  end if;
end;
$$;
revoke all on function public.claim_email_campaign_sends(uuid, integer) from public, anon, authenticated;
grant execute on function public.claim_email_campaign_sends(uuid, integer) to service_role;

-- Writes down how each handed-out send went:
-- p_results = [{"id": uuid, "outcome": "sent"|"failed"|"unsure"|"queued"|"refused", "message_id": text, "detail": text}].
-- Both "queued" and "refused" are ONLY for a batch the mail service plainly
-- took none of (an error for the whole request, or we never reached it):
--   queued   for a while (too fast, down for a moment, unreachable): put
--            back, no try counted, and the campaign waits five minutes;
--   refused  for good as far as we can tell (a bad key, a stream that isn't
--            there): put back with the try counted, failed after three, and
--            the campaign waits half an hour with the reason as its problem.
-- A send we asked about and never heard back on is "unsure", never resent.
-- Only a send still marked sending changes.
create function public.finish_email_campaign_sends(p_results jsonb)
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  v_count int;
begin
  if jsonb_typeof(p_results) is distinct from 'array' then
    raise exception 'bad_results' using errcode = '22023';
  end if;
  update public.email_campaign_sends x
  set status = case when r.outcome = 'refused' and x.tries >= 3 then 'failed'
                    when r.outcome = 'refused' then 'queued'
                    else r.outcome end,
      message_id = case when r.outcome = 'sent' then nullif(r.message_id, '') end,
      sent_at = case when r.outcome = 'sent' then now() end,
      claimed_at = case when r.outcome in ('queued', 'refused') then null else x.claimed_at end,
      -- A batch held up for a moment doesn't count against anyone.
      tries = case when r.outcome = 'queued' then greatest(x.tries - 1, 0) else x.tries end,
      detail = left(coalesce(r.detail, ''), 300)
  from jsonb_to_recordset(p_results) as r(id uuid, outcome text, message_id text, detail text)
  where x.id = r.id and x.status = 'sending'
    and r.outcome in ('sent', 'failed', 'unsure', 'queued', 'refused');
  get diagnostics v_count = row_count;
  -- ...and its campaign waits before trying again, saying why when it's
  -- more than a moment.
  update public.email_campaigns c
  set next_attempt_at = now() + case when w.refused then interval '30 minutes' else interval '5 minutes' end,
      problem = case when w.refused then left(coalesce(w.detail, ''), 300) else c.problem end,
      updated_at = now()
  from (select x.campaign_id, bool_or(r.outcome = 'refused') as refused,
               max(r.detail) filter (where r.outcome = 'refused') as detail
        from public.email_campaign_sends x
        join jsonb_to_recordset(p_results) as r(id uuid, outcome text, detail text) on r.id = x.id
        where r.outcome in ('queued', 'refused')
        group by x.campaign_id) w
  where c.id = w.campaign_id;
  return v_count;
end;
$$;
revoke all on function public.finish_email_campaign_sends(jsonb) from public, anon, authenticated;
grant execute on function public.finish_email_campaign_sends(jsonb) to service_role;

-- ---------------------------------------------------------------------------
-- Unsubscribing (public pages; server only, after checking the link)
-- ---------------------------------------------------------------------------

-- What the unsubscribe page shows for a send: the workspace's name and
-- whether this address is already off the list.
create function public.list_unsubscribe_info(p_send_id uuid)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'workspace', coalesce(nullif(c.from_name, ''), t.name),
    'unsubscribed', coalesce(private.list_stopped(s.status), false))
  from public.email_campaign_sends x
  join public.email_campaigns c on c.id = x.campaign_id
  join public.tenants t on t.id = x.tenant_id
  left join public.subscribers s on s.tenant_id = x.tenant_id and s.email = x.email
  where x.id = p_send_id
$$;
revoke all on function public.list_unsubscribe_info(uuid) from public, anon, authenticated;
grant execute on function public.list_unsubscribe_info(uuid) to service_role;

-- Unsubscribes the address a send went to. Someone who isn't on the list
-- (class news) is written down as unsubscribed, so a later booking never
-- adds them; unsubscribing from a class-news email also stops class news
-- (`no_class_news`). A bounce or complaint is left as it is. Safe to repeat.
create function public.list_unsubscribe_send(p_send_id uuid)
returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v_x public.email_campaign_sends;
  v_class boolean;
begin
  select * into v_x from public.email_campaign_sends x where x.id = p_send_id;
  if not found then
    return false;
  end if;
  -- Unsubscribing from a class-news email stops class news too.
  v_class := (select c.audience ->> 'kind' = 'session' from public.email_campaigns c
              where c.id = v_x.campaign_id);
  insert into public.subscribers as s
    (tenant_id, email, name, status, source, unsubscribed_at, no_class_news)
  values (v_x.tenant_id, v_x.email, v_x.name, 'unsubscribed', 'booking', now(),
          coalesce(v_class, false))
  on conflict (tenant_id, email) do update
    set status = case when s.status in ('pending', 'subscribed') then 'unsubscribed' else s.status end,
        unsubscribed_at = case when s.status in ('pending', 'subscribed') then now()
                               else s.unsubscribed_at end,
        no_class_news = s.no_class_news or excluded.no_class_news,
        updated_at = now();
  update public.email_campaign_sends x set unsubscribed_at = coalesce(x.unsubscribed_at, now())
  where x.id = v_x.id;
  return true;
end;
$$;
revoke all on function public.list_unsubscribe_send(uuid) from public, anon, authenticated;
grant execute on function public.list_unsubscribe_send(uuid) to service_role;

-- ---------------------------------------------------------------------------
-- Postmark's word on bounces, complaints, unsubscribes, deliveries, opens
-- and clicks on the broadcast stream: queued by the webhook, applied by the
-- worker. Each event once, by its id.
-- ---------------------------------------------------------------------------

create table private.postmark_list_events (
  id text primary key check (char_length(id) <= 300),
  payload jsonb not null check (pg_column_size(payload) <= 262144),
  received_at timestamptz not null default now(),
  applied_at timestamptz,
  attempts integer not null default 0,
  outcome text not null default ''
);
create index postmark_list_events_waiting_idx on private.postmark_list_events (received_at)
  where applied_at is null;
revoke all on private.postmark_list_events from public, anon, authenticated;

create function public.enqueue_postmark_list_event(p_id text, p_payload jsonb)
returns boolean
language plpgsql security definer set search_path = ''
as $$
begin
  if coalesce(p_id, '') = '' or jsonb_typeof(p_payload) is distinct from 'object' then
    raise exception 'bad_event' using errcode = '22023';
  end if;
  insert into private.postmark_list_events (id, payload) values (left(p_id, 300), p_payload)
  on conflict (id) do nothing;
  return found;
end;
$$;
revoke all on function public.enqueue_postmark_list_event(text, jsonb) from public, anon, authenticated;
grant execute on function public.enqueue_postmark_list_event(text, jsonb) to service_role;

-- Applies one event to the send it is about (found by Postmark's message
-- id, so the workspace comes from our own record, never from the payload)
-- and to that address on the list. Returns a few words for the log.
create function private.apply_postmark_list_event(p_payload jsonb)
returns text
language plpgsql security definer set search_path = ''
as $$
declare
  v_type text := p_payload ->> 'RecordType';
  v_x public.email_campaign_sends;
  v_new text;
begin
  select * into v_x from public.email_campaign_sends x
  where x.message_id = nullif(p_payload ->> 'MessageID', '');
  if not found then
    -- A send whose answer we lost has no message id: Postmark hands back our
    -- own send id (Metadata), trusted only for a send with no message id
    -- yet, to the same address.
    begin
      select * into v_x from public.email_campaign_sends x
      where x.id = (p_payload #>> '{Metadata,send}')::uuid and x.message_id is null
        and x.email = lower(btrim(coalesce(p_payload ->> 'Email', p_payload ->> 'Recipient', '')));
    exception when invalid_text_representation then
      return 'not ours';
    end;
    if not found then
      return 'not ours';
    end if;
  end if;
  if v_type = 'Delivery' then
    update public.email_campaign_sends x set delivered_at = coalesce(x.delivered_at, now())
    where x.id = v_x.id;
    return 'delivered';
  elsif v_type = 'Open' then
    update public.email_campaign_sends x set opened_at = coalesce(x.opened_at, now()) where x.id = v_x.id;
    return 'opened';
  elsif v_type = 'Click' then
    update public.email_campaign_sends x set clicked_at = coalesce(x.clicked_at, now()) where x.id = v_x.id;
    return 'clicked';
  elsif v_type = 'Bounce' then
    update public.email_campaign_sends x set bounced_at = coalesce(x.bounced_at, now()) where x.id = v_x.id;
    -- Only an address that will never work comes off the list; a full
    -- mailbox or a delay doesn't.
    if coalesce(p_payload ->> 'Type', '') not in ('HardBounce', 'BadEmailAddress', 'ManuallyDeactivated',
                                                  'SpamNotification') then
      return 'soft bounce';
    end if;
    v_new := 'bounced';
  elsif v_type = 'SpamComplaint' then
    update public.email_campaign_sends x set complained_at = coalesce(x.complained_at, now()) where x.id = v_x.id;
    v_new := 'complained';
  elsif v_type = 'SubscriptionChange' then
    -- Postmark taking an address back off its suppression list never puts
    -- anyone back on ours.
    if coalesce((p_payload ->> 'SuppressSending')::boolean, false) is not true then
      return 'ignored';
    end if;
    v_new := case p_payload ->> 'SuppressionReason'
      when 'HardBounce' then 'bounced'
      when 'SpamComplaint' then 'complained'
      else 'unsubscribed' end;
    if v_new = 'unsubscribed' then
      update public.email_campaign_sends x set unsubscribed_at = coalesce(x.unsubscribed_at, now())
      where x.id = v_x.id;
    end if;
  else
    return 'ignored';
  end if;
  -- Anyone Postmark stops sending to gets no class news either.
  insert into public.subscribers as s
    (tenant_id, email, name, status, source, unsubscribed_at, no_class_news)
  values (v_x.tenant_id, v_x.email, v_x.name, v_new, 'booking', now(), true)
  on conflict (tenant_id, email) do update
    set status = excluded.status,
        unsubscribed_at = coalesce(s.unsubscribed_at, now()),
        no_class_news = true,
        updated_at = now()
    -- A complaint outranks a bounce, which outranks an unsubscribe.
    where s.status in ('pending', 'subscribed')
       or (s.status = 'unsubscribed' and excluded.status in ('bounced', 'complained'))
       or (s.status = 'bounced' and excluded.status = 'complained');
  return v_new;
end;
$$;
revoke all on function private.apply_postmark_list_event(jsonb) from public;

-- The worker's call: applies waiting events, oldest first. One that fails is
-- tried again later, five times at most.
create function public.apply_postmark_list_events(p_limit integer default 100)
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  v_e private.postmark_list_events;
  v_count int := 0;
  v_outcome text;
begin
  for v_e in
    select * from private.postmark_list_events e
    where e.applied_at is null and e.attempts < 5
    order by e.received_at
    limit greatest(1, least(coalesce(p_limit, 100), 500))
    for update skip locked
  loop
    begin
      v_outcome := private.apply_postmark_list_event(v_e.payload);
      update private.postmark_list_events e
      set applied_at = now(), attempts = e.attempts + 1, outcome = left(v_outcome, 60)
      where e.id = v_e.id;
    exception when others then
      update private.postmark_list_events e
      set attempts = e.attempts + 1, outcome = left(sqlerrm, 60)
      where e.id = v_e.id;
    end;
    v_count := v_count + 1;
  end loop;
  if random() < 0.01 then
    delete from private.postmark_list_events e
    where e.applied_at is not null and e.applied_at < now() - interval '30 days';
  end if;
  return v_count;
end;
$$;
revoke all on function public.apply_postmark_list_events(integer) from public, anon, authenticated;
grant execute on function public.apply_postmark_list_events(integer) to service_role;
