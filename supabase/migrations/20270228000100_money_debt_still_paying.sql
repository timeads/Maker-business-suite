-- Money → Debts: a debt already paid off when the plan starts frees its
-- payment for the others only when a person says that money still goes to
-- the debts ("I still put this payment toward my debts"). Off by default:
-- a debt the books show paid off long ago no longer adds money to the plan
-- that went back into the business. A debt paid off DURING the plan still
-- frees its payment as before (`runPlan`).
--
-- OWNERS AND ADMINS ONLY, like everything about debts. Written only through
-- `set_money_debt_still_paying`; the sync never writes it.

alter table public.money_debts
  add column still_paying boolean not null default false;

create function public.set_money_debt_still_paying(
  p_tenant_id uuid,
  p_debt_id uuid,
  p_on boolean
)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.require_manager(p_tenant_id);
  if p_on is null then
    raise exception 'Say whether it still goes to your debts' using errcode = '22023';
  end if;
  update public.money_debts d
  set still_paying = p_on
  where d.id = p_debt_id and d.tenant_id = p_tenant_id;
  if not found then
    raise exception 'That debt isn''t here' using errcode = 'P0002';
  end if;
end;
$$;
revoke all on function public.set_money_debt_still_paying(uuid, uuid, boolean) from public, anon;
grant execute on function public.set_money_debt_still_paying(uuid, uuid, boolean) to authenticated;
