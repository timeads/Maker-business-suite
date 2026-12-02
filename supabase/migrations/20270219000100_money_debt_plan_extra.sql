-- Money: a plan that pays other debts can take extra payments.
--
-- A plan ("consolidated" debt) was always paid one fixed amount, so the
-- payoff plan never put extra money into it. Some plans let the business pay
-- more and finish sooner. `takes_extra` on `save_money_debt_plan` stores such
-- a plan as `plan = 'pool'` with its one payment as its minimum: the payoff
-- plan then pays it every month like any pool debt and sends extra money to
-- it in the chosen order. Without it, a plan stays `fixed`, as before. The
-- table rule holds that shape, so no other writer can make a plan a card. A plan
-- still takes no place in "your own order" (`private.money_debt_renumber`
-- leaves plans out), so in that order it comes after the numbered debts.
-- Owners and admins only, as everything about debts.

alter table public.money_debts drop constraint money_debts_plan_shape;
alter table public.money_debts
  add constraint money_debts_plan_shape check (
    (consolidated and balance_from is not null and source = 'person'
     and book_account_id is null and books_account is null and covered_by is null
     and (plan = 'fixed'
          -- Taking extra: its one payment is its minimum, never a share of its balance.
          or (plan = 'pool' and payment_cents is not null and minimum_cents = payment_cents
              and revolving_bp is null)))
    or (not consolidated and balance_from is null and plan_account_id is null)
  );

create or replace function public.save_money_debt_plan(p_tenant_id uuid, p_debt_id uuid, p_fields jsonb)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  f record;
  v_id uuid;
  v_name text;
  v_covers uuid[];
  v_bad text;
begin
  perform private.require_manager(p_tenant_id);
  if p_fields is null or jsonb_typeof(p_fields) <> 'object' then
    raise exception 'Send the plan''s details' using errcode = '22023';
  end if;
  select * into f from jsonb_to_record(p_fields) as x(
    name text, rate_bp integer, payment_cents bigint, due_day smallint, priority smallint,
    note text, status text, opening_cents bigint, balance_from text, plan_account_id uuid,
    takes_extra boolean);
  v_name := btrim(regexp_replace(coalesce(f.name, ''), '\s+', ' ', 'g'));
  if v_name = '' or char_length(v_name) > 80 then
    raise exception 'Give the plan a name' using errcode = '22023';
  end if;
  if f.balance_from is null or f.balance_from not in ('covered', 'account', 'typed') then
    raise exception 'Say where its balance comes from' using errcode = '22023';
  end if;
  if f.balance_from = 'account' and f.plan_account_id is null then
    raise exception 'Pick the account in your books its balance comes from' using errcode = '22023';
  end if;
  if f.payment_cents is null or f.payment_cents < 0 or f.payment_cents > 100000000000 then
    raise exception 'Give the plan''s monthly payment' using errcode = '22023';
  end if;
  if f.status is not null and f.status not in ('active', 'paused', 'closed') then
    raise exception 'That isn''t a status a debt can have' using errcode = '22023';
  end if;
  if p_fields ? 'covers' and jsonb_typeof(p_fields -> 'covers') <> 'array' then
    raise exception 'Say which debts it pays' using errcode = '22023';
  end if;
  select coalesce(array_agg(distinct value::uuid), '{}') into v_covers
  from jsonb_array_elements_text(coalesce(p_fields -> 'covers', '[]'::jsonb));
  if cardinality(v_covers) > 50 then
    raise exception 'A plan can pay up to 50 debts' using errcode = '22023';
  end if;

  if p_debt_id is null then
    insert into public.money_debts
      (tenant_id, name, kind, plan, status, rate_bp, minimum_cents, payment_cents, due_day,
       priority, opening_cents, note, source, consolidated, balance_from, plan_account_id,
       updated_by)
    values
      (p_tenant_id, v_name, 'other',
       case when coalesce(f.takes_extra, false) then 'pool' else 'fixed' end,
       coalesce(f.status, 'active'), f.rate_bp,
       case when coalesce(f.takes_extra, false) then f.payment_cents else 0 end,
       f.payment_cents, f.due_day, f.priority, f.opening_cents,
       nullif(left(btrim(coalesce(f.note, '')), 500), ''), 'person', true, f.balance_from,
       f.plan_account_id, auth.uid())
    returning id into v_id;
  else
    select d.id into v_id from public.money_debts d
    where d.id = p_debt_id and d.tenant_id = p_tenant_id and d.consolidated
    for update;
    if v_id is null then
      raise exception 'That plan isn''t here' using errcode = 'P0002';
    end if;
    update public.money_debts d
    set name = v_name, status = coalesce(f.status, d.status), rate_bp = f.rate_bp,
        -- Left out, it stays as it was.
        plan = case when f.takes_extra is null then d.plan
                    when f.takes_extra then 'pool' else 'fixed' end,
        minimum_cents = case
          when coalesce(f.takes_extra, d.plan = 'pool') then f.payment_cents else 0 end,
        payment_cents = f.payment_cents, due_day = f.due_day,
        priority = f.priority, opening_cents = f.opening_cents,
        note = nullif(left(btrim(coalesce(f.note, '')), 500), ''),
        balance_from = f.balance_from, plan_account_id = f.plan_account_id,
        updated_by = auth.uid(), updated_at = now()
    where d.id = v_id;
  end if;

  -- Every debt it pays, and every one it paid, locked in one order.
  perform 1 from public.money_debts d
  where d.tenant_id = p_tenant_id and (d.id = any (v_covers) or d.covered_by = v_id)
  order by d.id
  for update;

  select string_agg(d.name, ', ' order by d.name) into v_bad
  from public.money_debts d
  where d.id = any (v_covers) and d.tenant_id = p_tenant_id
    and d.covered_by is not null and d.covered_by <> v_id;
  if v_bad is not null then
    raise exception 'Already paid through another plan: %', v_bad using errcode = '22023';
  end if;
  if exists (select 1 from public.money_debts d
             where d.id = any (v_covers) and d.tenant_id = p_tenant_id and d.consolidated) then
    raise exception 'A plan can''t pay another plan' using errcode = '22023';
  end if;
  if (select count(*) from public.money_debts d
      where d.id = any (v_covers) and d.tenant_id = p_tenant_id and d.left_out_at is null)
     <> cardinality(v_covers) then
    raise exception 'One of those debts isn''t here' using errcode = 'P0002';
  end if;

  update public.money_debts d set covered_by = null
  where d.covered_by = v_id and not (d.id = any (v_covers));
  update public.money_debts d set covered_by = v_id
  where d.id = any (v_covers) and d.covered_by is distinct from v_id;
  return v_id;
end;
$$;
