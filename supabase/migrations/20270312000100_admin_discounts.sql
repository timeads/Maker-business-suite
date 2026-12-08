-- Platform admin: a trace for every Stripe discount applied or removed from
-- /admin.
--
-- The discount itself lives only in Stripe (the subscription's `discounts`);
-- nothing here stores it. The admin page's server action calls
-- admin_log_discount BEFORE it asks Stripe for the change, and again with a
-- "_failed" action if Stripe refuses, so nothing changes in Stripe without a
-- row in private.admin_audit. Same guard as every other admin_* function:
-- it checks private.is_platform_admin() itself and refuses anyone else with
-- 42501. Granted to authenticated only.

create function public.admin_log_discount(
  p_tenant_id uuid,
  p_action text,
  p_coupon_id text,
  p_note text
)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_coupon text := nullif(btrim(coalesce(p_coupon_id, '')), '');
begin
  perform private.require_platform_admin();
  if p_action is null or p_action not in (
    'discount.applied', 'discount.apply_failed', 'discount.removed', 'discount.remove_failed'
  ) then
    raise exception 'Not a discount action' using errcode = '22023';
  end if;
  if coalesce(btrim(p_note), '') = '' then
    raise exception 'A note is needed' using errcode = '22023';
  end if;
  if char_length(btrim(p_note)) > 500 then
    raise exception 'The note is too long' using errcode = '22023';
  end if;
  -- Applying always names the coupon; removing names the one taken off when
  -- it is known.
  if v_coupon is null and p_action in ('discount.applied', 'discount.apply_failed') then
    raise exception 'A coupon is needed' using errcode = '22023';
  end if;
  if char_length(v_coupon) > 255 then
    raise exception 'That coupon id is too long' using errcode = '22023';
  end if;
  if not exists (select 1 from public.tenants t where t.id = p_tenant_id) then
    raise exception 'No such workspace' using errcode = '22023';
  end if;
  perform private.log_admin_action(
    p_tenant_id, p_action,
    case when v_coupon is null then '{}'::jsonb else jsonb_build_object('coupon_id', v_coupon) end,
    p_note);
end;
$$;

revoke all on function public.admin_log_discount(uuid, text, text, text)
  from public, anon, authenticated, service_role;
grant execute on function public.admin_log_discount(uuid, text, text, text) to authenticated;
