-- Money → Revenue: payouts from another shop the business runs (one whose
-- sales never reach the connected shop), brought in from that shop's own
-- payouts export and counted in one business line.
--
-- The file is read in the browser and sent as rows; nothing is fetched and
-- the file is never kept. Each payout counts on its payout day at what was
-- charged less what was refunded (`charges_cents + refunds_cents`, refunds
-- being negative), before the platform's fees; the fees and the amount paid
-- out are kept beside it so a person can check it against the bank.
--
-- A payout is known by the export's own facts (`payout_key`: day, total and
-- bank reference), so the same file, or a newer one that runs over it, adds
-- only what isn't here and never counts a payout twice. `source` is the
-- person's own name for the other shop ("Superfluous"); it is the
-- workspace's data, never a word in code.
--
-- Written only by `import_money_payouts` and `remove_money_payouts`, owners
-- and admins; the whole team with Money reads them.

create table public.money_payouts (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  source text not null check (char_length(source) between 1 and 60),
  line_id text not null check (line_id ~ '^[a-z0-9-]{1,40}$'),
  payout_day date not null,
  charges_cents bigint not null check (abs(charges_cents) <= 100000000000),
  refunds_cents bigint not null default 0 check (abs(refunds_cents) <= 100000000000),
  fees_cents bigint not null default 0 check (abs(fees_cents) <= 100000000000),
  total_cents bigint not null check (abs(total_cents) <= 100000000000),
  reference text check (char_length(reference) <= 60),
  payout_key text not null check (char_length(payout_key) between 1 and 120),
  added_by uuid references auth.users (id) on delete set null,
  added_at timestamptz not null default now(),
  unique (tenant_id, payout_key)
);
create index money_payouts_day_idx on public.money_payouts (tenant_id, payout_day);

alter table public.money_payouts enable row level security;
create policy "members read their payouts" on public.money_payouts
  for select to authenticated
  using (tenant_id in (select private.user_tenant_ids()));
create policy "only people with Money read it" on public.money_payouts as restrictive
  for select to authenticated
  using (tenant_id in (select private.tool_tenant_ids(array['dashboard'])));
create trigger tool_write_guard before insert or update or delete on public.money_payouts
  for each row execute function private.tool_write_guard('dashboard');
revoke all on public.money_payouts from public, anon, authenticated, service_role;
grant select on public.money_payouts to authenticated, service_role;

-- Adds the payouts in a file to a line, under the other shop's name. Rows:
-- [{"day": "YYYY-MM-DD", "charges_cents", "refunds_cents", "fees_cents",
--   "total_cents", "reference"}]. A payout already here (same day, total and
-- reference) is moved to this line and name and otherwise left alone.
-- Returns how many were new.
create function public.import_money_payouts(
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
    insert into public.money_payouts as p
      (tenant_id, source, line_id, payout_day, charges_cents, refunds_cents, fees_cents,
       total_cents, reference, payout_key, added_by)
    values
      (p_tenant_id, v_source, p_line, r.day, r.charges_cents, r.refunds_cents, r.fees_cents,
       r.total_cents, r.reference, v_key, (select auth.uid()))
    on conflict (tenant_id, payout_key) do update
      set source = excluded.source, line_id = excluded.line_id
    returning (xmax = 0) into v_inserted;
    if v_inserted then
      v_new := v_new + 1;
    end if;
  end loop;
  return v_new;
end;
$$;
revoke all on function public.import_money_payouts(uuid, text, text, jsonb) from public, anon;
grant execute on function public.import_money_payouts(uuid, text, text, jsonb) to authenticated;

-- Takes payouts away (a wrong file, a payout that wasn't the other shop's).
create function public.remove_money_payouts(p_tenant_id uuid, p_ids uuid[])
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
  delete from public.money_payouts p
  where p.tenant_id = p_tenant_id and p.id = any (p_ids);
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
revoke all on function public.remove_money_payouts(uuid, uuid[]) from public, anon;
grant execute on function public.remove_money_payouts(uuid, uuid[]) to authenticated;
