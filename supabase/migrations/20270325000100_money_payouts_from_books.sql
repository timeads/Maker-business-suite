-- Money → Revenue: another shop's payouts read from the books as well as
-- from its payouts export. The revenue setting's `payout_deposits` names the
-- word a deposit's memo carries ("Superfluous", say: the workspace's data,
-- never a word in code), the other shop's name and the line. Each QuickBooks
-- sync reads the deposits whose memo carries it and hands them here.
--
-- A deposit is known by the books' own id (`payout_key` = 'books:<id>'), so
-- it is filed once and then follows the books (day and amounts), and its
-- line and name follow the setting. A payout that is already here from an
-- export (same amount paid to the bank, within five days) is that deposit:
-- it isn't added again. The other way round, an export brought in later
-- takes the place of the deposit it matches (the export knows the sales and
-- the fees). A payout taken away by hand is never brought back by a sync
-- (`money_payout_skips`).

create table public.money_payout_skips (
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  payout_key text not null check (char_length(payout_key) between 1 and 120),
  skipped_at timestamptz not null default now(),
  primary key (tenant_id, payout_key)
);
alter table public.money_payout_skips enable row level security;
create policy "members read their payout skips" on public.money_payout_skips
  for select to authenticated
  using (tenant_id in (select private.user_tenant_ids()));
create policy "only people with Money read it" on public.money_payout_skips as restrictive
  for select to authenticated
  using (tenant_id in (select private.tool_tenant_ids(array['dashboard'])));
create trigger tool_write_guard before insert or update or delete on public.money_payout_skips
  for each row execute function private.tool_write_guard('dashboard');
revoke all on public.money_payout_skips from public, anon, authenticated, service_role;
grant select on public.money_payout_skips to authenticated, service_role;

-- The setting, read where the database needs it: null unless it is whole
-- and its line is one of the workspace's lines.
create function private.money_payout_deposits(p_tenant_id uuid)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select c.body -> 'payout_deposits'
  from public.configs c
  where c.tenant_id = p_tenant_id and c.module = 'dashboard' and c.key = 'revenue'
    and jsonb_typeof(c.body -> 'payout_deposits') = 'object'
    and char_length(btrim(coalesce(c.body -> 'payout_deposits' ->> 'word', ''))) between 2 and 40
    and char_length(btrim(coalesce(c.body -> 'payout_deposits' ->> 'source', ''))) between 1 and 60
    and (c.body -> 'payout_deposits' ->> 'line') = any (private.money_line_ids(p_tenant_id))
$$;
revoke all on function private.money_payout_deposits(uuid) from public, anon, authenticated;

-- For the sync: the memo word, or null when the workspace hasn't set one.
create function public.payout_deposit_word(p_tenant_id uuid)
returns text
language sql stable security definer set search_path = ''
as $$
  select btrim(private.money_payout_deposits(p_tenant_id) ->> 'word')
$$;
revoke all on function public.payout_deposit_word(uuid) from public, anon, authenticated;
grant execute on function public.payout_deposit_word(uuid) to service_role;

-- Files the deposits a sync read. Rows: [{"external_id", "day",
-- "charges_cents", "fees_cents", "total_cents"}]. Returns counts.
create function public.file_book_payout_deposits(p_tenant_id uuid, p_rows jsonb)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_setting jsonb := private.money_payout_deposits(p_tenant_id);
  v_source text;
  v_line text;
  r record;
  v_key text;
  v_added int := 0;
  v_kept int := 0;
  v_matched int := 0;
  v_skipped int := 0;
  v_inserted boolean;
begin
  if v_setting is null then
    return jsonb_build_object('off', true);
  end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 5000 then
    raise exception 'Send at most 5,000 deposits' using errcode = '22023';
  end if;
  v_source := btrim(regexp_replace(v_setting ->> 'source', '\s+', ' ', 'g'));
  v_line := v_setting ->> 'line';

  for r in
    select x.external_id, x.day, x.charges_cents, coalesce(x.fees_cents, 0) as fees_cents,
           x.total_cents
    from jsonb_to_recordset(p_rows) as x(
      external_id text, day date, charges_cents bigint, fees_cents bigint, total_cents bigint)
  loop
    if r.external_id is null or r.external_id !~ '^[A-Za-z0-9_-]{1,60}$' or r.day is null
       or r.charges_cents is null or r.total_cents is null or r.total_cents <= 0
       or abs(r.charges_cents) > 100000000000 or abs(r.fees_cents) > 100000000000
       or r.total_cents > 100000000000 then
      v_skipped := v_skipped + 1;
      continue;
    end if;
    v_key := 'books:' || r.external_id;
    if exists (
      select 1 from public.money_payout_skips k
      where k.tenant_id = p_tenant_id and k.payout_key = v_key
    ) then
      v_skipped := v_skipped + 1;
      continue;
    end if;
    -- Already here from an export: the same money reaching the bank.
    if not exists (
      select 1 from public.money_payouts p
      where p.tenant_id = p_tenant_id and p.payout_key = v_key
    ) and exists (
      select 1 from public.money_payouts p
      where p.tenant_id = p_tenant_id and p.payout_key not like 'books:%'
        and p.total_cents = r.total_cents
        and p.payout_day between r.day - 5 and r.day + 5
    ) then
      v_matched := v_matched + 1;
      continue;
    end if;
    insert into public.money_payouts as p
      (tenant_id, source, line_id, payout_day, charges_cents, refunds_cents, fees_cents,
       total_cents, reference, payout_key, added_by)
    values
      (p_tenant_id, v_source, v_line, r.day, r.charges_cents, 0, r.fees_cents,
       r.total_cents, 'From your books', v_key, null)
    on conflict (tenant_id, payout_key) do update
      set source = excluded.source, line_id = excluded.line_id,
          payout_day = excluded.payout_day, charges_cents = excluded.charges_cents,
          fees_cents = excluded.fees_cents, total_cents = excluded.total_cents
    returning (xmax = 0) into v_inserted;
    if v_inserted then
      v_added := v_added + 1;
    else
      v_kept := v_kept + 1;
    end if;
  end loop;
  return jsonb_build_object('added', v_added, 'kept', v_kept, 'matched', v_matched,
                            'skipped', v_skipped);
end;
$$;
revoke all on function public.file_book_payout_deposits(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.file_book_payout_deposits(uuid, jsonb) to service_role;

-- An export now takes the place of a deposit it matches, and never adds the
-- same money twice. Otherwise as before.
create or replace function public.import_money_payouts(
  p_tenant_id uuid,
  p_source text,
  p_line text,
  p_rows jsonb
)
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  r record;
  v_source text := btrim(regexp_replace(coalesce(p_source, ''), '\s+', ' ', 'g'));
  v_new int := 0;
  v_key text;
  v_inserted boolean;
  v_books record;
begin
  if not private.has_tenant_role(p_tenant_id, array['owner', 'admin']::public.membership_role[]) then
    raise exception 'Only owners and admins can add payouts' using errcode = '42501';
  end if;
  if char_length(v_source) not between 1 and 60 then
    raise exception 'Give the other shop a name' using errcode = '22023';
  end if;
  if p_line is null or not (p_line = any (private.money_line_ids(p_tenant_id))) then
    raise exception 'Choose one of your lines' using errcode = '22023';
  end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array'
     or jsonb_array_length(p_rows) not between 1 and 2000 then
    raise exception 'Send between 1 and 2,000 payouts' using errcode = '22023';
  end if;

  for r in
    select x.day, x.charges_cents, coalesce(x.refunds_cents, 0) as refunds_cents,
           coalesce(x.fees_cents, 0) as fees_cents, x.total_cents,
           nullif(left(btrim(coalesce(x.reference, '')), 60), '') as reference
    from jsonb_to_recordset(p_rows) as x(
      day date, charges_cents bigint, refunds_cents bigint, fees_cents bigint,
      total_cents bigint, reference text)
  loop
    if r.day is null or r.charges_cents is null or r.total_cents is null
       or abs(r.charges_cents) > 100000000000 or abs(r.refunds_cents) > 100000000000
       or abs(r.fees_cents) > 100000000000 or abs(r.total_cents) > 100000000000 then
      raise exception 'A payout in the file isn''t complete' using errcode = '22023';
    end if;
    v_key := concat_ws('|', r.day::text, r.total_cents::text, coalesce(r.reference, ''));
    if not exists (
      select 1 from public.money_payouts p
      where p.tenant_id = p_tenant_id and p.payout_key = v_key
    ) then
      -- The same money read from the books: the export takes its place.
      select p.id, p.payout_key into v_books
      from public.money_payouts p
      where p.tenant_id = p_tenant_id and p.payout_key like 'books:%'
        and p.total_cents = r.total_cents
        and p.payout_day between r.day - 5 and r.day + 5
      order by abs(p.payout_day - r.day), p.payout_key
      limit 1;
      if v_books.id is not null then
        insert into public.money_payout_skips (tenant_id, payout_key)
        values (p_tenant_id, v_books.payout_key)
        on conflict do nothing;
        delete from public.money_payouts p where p.id = v_books.id;
      end if;
    end if;
    insert into public.money_payouts as p
      (tenant_id, source, line_id, payout_day, charges_cents, refunds_cents, fees_cents,
       total_cents, reference, payout_key, added_by)
    values
      (p_tenant_id, v_source, p_line, r.day, r.charges_cents, r.refunds_cents, r.fees_cents,
       r.total_cents, r.reference, v_key, (select auth.uid()))
    on conflict (tenant_id, payout_key) do update
      set source = excluded.source, line_id = excluded.line_id
    returning (xmax = 0) into v_inserted;
    if v_inserted and v_books.id is null then
      v_new := v_new + 1;
    end if;
    v_books := null;
  end loop;
  return v_new;
end;
$$;

-- Taking a payout away: one read from the books stays away.
create or replace function public.remove_money_payouts(p_tenant_id uuid, p_ids uuid[])
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  v_count int;
begin
  if not private.has_tenant_role(p_tenant_id, array['owner', 'admin']::public.membership_role[]) then
    raise exception 'Only owners and admins can take payouts away' using errcode = '42501';
  end if;
  if p_ids is null or cardinality(p_ids) not between 1 and 2000 then
    raise exception 'Choose the payouts to take away' using errcode = '22023';
  end if;
  insert into public.money_payout_skips (tenant_id, payout_key)
  select p.tenant_id, p.payout_key
  from public.money_payouts p
  where p.tenant_id = p_tenant_id and p.id = any (p_ids) and p.payout_key like 'books:%'
  on conflict do nothing;
  delete from public.money_payouts p
  where p.tenant_id = p_tenant_id and p.id = any (p_ids);
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
