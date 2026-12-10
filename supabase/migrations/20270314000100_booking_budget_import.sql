-- Bringing a business's budget across from the booking app it used before:
-- its fixed monthly costs (with the months each applied), material rates by
-- the square foot, other income, each workshop's project size, and each
-- date's own costs (who taught it, a flat teaching fee, a different project
-- size). Owners and admins only, the same design as the other booking
-- imports (20270119000300_booking_imports.sql): a look first, done and
-- undone; once under a request key; matched against what is here, so the
-- same file again changes nothing.
--
-- The app has read and tidied each file (lib/bookings/import/budget.ts):
-- money in whole cents, months as the first of the month, each row with its
-- line in the file.

alter table public.booking_imports drop constraint booking_imports_kind_check;
alter table public.booking_imports add constraint booking_imports_kind_check
  check (kind in ('workshops', 'dates', 'bookings', 'fixed_costs', 'material_rates',
                  'other_income', 'workshop_sizes', 'date_costs'));

-- What each row was called in the earlier app, so a second import finds it.
alter table public.budget_fixed_costs
  add column import_ref text check (char_length(import_ref) between 1 and 100);
create unique index budget_fixed_costs_import_ref_idx
  on public.budget_fixed_costs (tenant_id, import_ref) where import_ref is not null;
alter table public.budget_material_rates
  add column import_ref text check (char_length(import_ref) between 1 and 100);
create unique index budget_material_rates_import_ref_idx
  on public.budget_material_rates (tenant_id, import_ref) where import_ref is not null;
alter table public.budget_other_income
  add column import_ref text check (char_length(import_ref) between 1 and 100);
create unique index budget_other_income_import_ref_idx
  on public.budget_other_income (tenant_id, import_ref) where import_ref is not null;

-- p_kind and its rows:
--  fixed_costs:    {line, ref, name, monthly_cents, from_month, to_month, active}
--  material_rates: {line, ref, name, centi_cents_per_sqft, active}
--  other_income:   {line, ref, label, amount_cents, received_on}
--  workshop_sizes: {line, workshop_ref, workshop, frame_width_in, frame_height_in}
--  date_costs:     {line, session_ref, teacher?, teaching_cents?, frame_width_in?, frame_height_in?}
--                  (a key left out leaves that cost as it is)
-- Rows are matched by the earlier app's id, else by what they say (a fixed
-- cost's name and first month, a rate's name, income's words, amount and
-- day), and only ever against rows no other import has claimed.
create function public.import_booking_budget(
  p_tenant_id uuid, p_kind text, p_request_key uuid, p_rows jsonb,
  p_file_name text default '', p_confirm boolean default false
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_done jsonb;
  v_new int := 0;
  v_changed int := 0;
  v_same int := 0;
  v_refused jsonb := '[]'::jsonb;
  v_counts jsonb;
  e jsonb;
  v_id uuid;
  v_ref text;
  v_before text;
  v_after text;
begin
  if p_kind not in ('fixed_costs', 'material_rates', 'other_income', 'workshop_sizes',
                    'date_costs') then
    raise exception 'Unknown kind of file' using errcode = '22023';
  end if;
  v_done := private.booking_import_begin(p_tenant_id, p_request_key, p_rows, p_confirm);
  if v_done is not null then
    return v_done;
  end if;
  begin
    for e in select * from jsonb_array_elements(p_rows)
    loop
      v_id := null;
      v_before := null;
      v_ref := nullif(left(btrim(coalesce(e ->> 'ref', '')), 100), '');

      if p_kind = 'fixed_costs' then
        if v_ref is not null then
          select f.id into v_id from public.budget_fixed_costs f
          where f.tenant_id = p_tenant_id and f.import_ref = v_ref;
        end if;
        if v_id is null then
          select f.id into v_id from public.budget_fixed_costs f
          where f.tenant_id = p_tenant_id and f.import_ref is null
            and lower(f.name) = lower(btrim(e ->> 'name'))
            and f.from_month = (e ->> 'from_month')::date
          order by f.created_at limit 1;
        end if;
        if v_id is null then
          insert into public.budget_fixed_costs
            (tenant_id, name, monthly_cents, from_month, to_month, active, import_ref)
          values (p_tenant_id, left(btrim(e ->> 'name'), 120), (e ->> 'monthly_cents')::int,
                  (e ->> 'from_month')::date, nullif(e ->> 'to_month', '')::date,
                  coalesce((e ->> 'active')::boolean, true), v_ref);
          v_new := v_new + 1;
          continue;
        end if;
        select row(f.name, f.monthly_cents, f.from_month, f.to_month, f.active, f.import_ref)::text
          into v_before from public.budget_fixed_costs f where f.id = v_id;
        update public.budget_fixed_costs f
        set name = left(btrim(e ->> 'name'), 120), monthly_cents = (e ->> 'monthly_cents')::int,
            from_month = (e ->> 'from_month')::date,
            to_month = nullif(e ->> 'to_month', '')::date,
            active = coalesce((e ->> 'active')::boolean, f.active),
            import_ref = coalesce(v_ref, f.import_ref)
        where f.id = v_id
        returning row(f.name, f.monthly_cents, f.from_month, f.to_month, f.active, f.import_ref)::text
          into v_after;

      elsif p_kind = 'material_rates' then
        if v_ref is not null then
          select m.id into v_id from public.budget_material_rates m
          where m.tenant_id = p_tenant_id and m.import_ref = v_ref;
        end if;
        if v_id is null then
          select m.id into v_id from public.budget_material_rates m
          where m.tenant_id = p_tenant_id and m.import_ref is null
            and lower(m.name) = lower(btrim(e ->> 'name'))
          order by m.created_at limit 1;
        end if;
        if v_id is null then
          insert into public.budget_material_rates
            (tenant_id, name, centi_cents_per_sqft, active, import_ref)
          values (p_tenant_id, left(btrim(e ->> 'name'), 120),
                  (e ->> 'centi_cents_per_sqft')::int,
                  coalesce((e ->> 'active')::boolean, true), v_ref);
          v_new := v_new + 1;
          continue;
        end if;
        select row(m.name, m.centi_cents_per_sqft, m.active, m.import_ref)::text
          into v_before from public.budget_material_rates m where m.id = v_id;
        update public.budget_material_rates m
        set name = left(btrim(e ->> 'name'), 120),
            centi_cents_per_sqft = (e ->> 'centi_cents_per_sqft')::int,
            active = coalesce((e ->> 'active')::boolean, m.active),
            import_ref = coalesce(v_ref, m.import_ref)
        where m.id = v_id
        returning row(m.name, m.centi_cents_per_sqft, m.active, m.import_ref)::text into v_after;

      elsif p_kind = 'other_income' then
        if v_ref is not null then
          select o.id into v_id from public.budget_other_income o
          where o.tenant_id = p_tenant_id and o.import_ref = v_ref;
        end if;
        if v_id is null then
          select o.id into v_id from public.budget_other_income o
          where o.tenant_id = p_tenant_id and o.import_ref is null
            and lower(o.label) = lower(btrim(e ->> 'label'))
            and o.amount_cents = (e ->> 'amount_cents')::int
            and o.received_on = (e ->> 'received_on')::date
          order by o.created_at limit 1;
        end if;
        if v_id is null then
          insert into public.budget_other_income
            (tenant_id, label, amount_cents, received_on, import_ref)
          values (p_tenant_id, left(btrim(e ->> 'label'), 120), (e ->> 'amount_cents')::int,
                  (e ->> 'received_on')::date, v_ref);
          v_new := v_new + 1;
          continue;
        end if;
        select row(o.label, o.amount_cents, o.received_on, o.import_ref)::text
          into v_before from public.budget_other_income o where o.id = v_id;
        update public.budget_other_income o
        set label = left(btrim(e ->> 'label'), 120), amount_cents = (e ->> 'amount_cents')::int,
            received_on = (e ->> 'received_on')::date,
            import_ref = coalesce(v_ref, o.import_ref)
        where o.id = v_id
        returning row(o.label, o.amount_cents, o.received_on, o.import_ref)::text into v_after;

      elsif p_kind = 'workshop_sizes' then
        if nullif(e ->> 'workshop_ref', '') is not null then
          select s.id into v_id from public.services s
          where s.tenant_id = p_tenant_id and s.kind = 'workshop'
            and s.import_ref = e ->> 'workshop_ref';
        end if;
        if v_id is null and nullif(btrim(coalesce(e ->> 'workshop', '')), '') is not null then
          select s.id into v_id from public.services s
          where s.tenant_id = p_tenant_id and s.kind = 'workshop'
            and lower(s.name) = lower(btrim(e ->> 'workshop'))
          order by s.created_at limit 1;
        end if;
        if v_id is null then
          v_refused := v_refused || private.import_refusal(e -> 'line',
            'No workshop here matches this one. Bring your workshops in first.');
          continue;
        end if;
        select row(s.frame_width_in, s.frame_height_in)::text
          into v_before from public.services s where s.id = v_id;
        update public.services s
        set frame_width_in = (e ->> 'frame_width_in')::numeric,
            frame_height_in = (e ->> 'frame_height_in')::numeric
        where s.id = v_id
        returning row(s.frame_width_in, s.frame_height_in)::text into v_after;

      else -- date_costs
        v_ref := nullif(left(btrim(coalesce(e ->> 'session_ref', '')), 100), '');
        if v_ref is not null then
          select s.id into v_id from public.sessions s
          where s.tenant_id = p_tenant_id and s.import_ref = v_ref;
          if v_id is null and v_ref ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
            -- A date that kept the earlier app's id.
            select s.id into v_id from public.sessions s
            where s.tenant_id = p_tenant_id and s.id = v_ref::uuid;
          end if;
        end if;
        if v_id is null then
          v_refused := v_refused || private.import_refusal(e -> 'line',
            'No date here matches this one. Bring your dates in first.');
          continue;
        end if;
        select row(c.teacher, c.teaching_cents, c.frame_width_in, c.frame_height_in)::text
          into v_before from public.session_costs c where c.session_id = v_id;
        insert into public.session_costs (session_id, tenant_id)
        values (v_id, p_tenant_id)
        on conflict (session_id) do nothing;
        update public.session_costs c
        set teacher = case when e ? 'teacher' then nullif(e ->> 'teacher', '') else c.teacher end,
            teaching_cents = case when e ? 'teaching_cents'
                                  then (e ->> 'teaching_cents')::int else c.teaching_cents end,
            frame_width_in = case when e ? 'frame_width_in'
                                  then (e ->> 'frame_width_in')::numeric else c.frame_width_in end,
            frame_height_in = case when e ? 'frame_height_in'
                                   then (e ->> 'frame_height_in')::numeric else c.frame_height_in end,
            updated_at = now()
        where c.session_id = v_id
        returning row(c.teacher, c.teaching_cents, c.frame_width_in, c.frame_height_in)::text
          into v_after;
        if v_before is null then
          -- A date with no costs of its own before: new, unless this sets nothing.
          if v_after = row(null::text, null::int, null::numeric, null::numeric)::text then
            v_same := v_same + 1;
          else
            v_new := v_new + 1;
          end if;
          continue;
        end if;
      end if;

      if v_before is distinct from v_after then
        v_changed := v_changed + 1;
      else
        v_same := v_same + 1;
      end if;
    end loop;
    v_counts := jsonb_build_object('new', v_new, 'changed', v_changed, 'same', v_same,
                                   'refused', v_refused);
    if not coalesce(p_confirm, false) then
      raise exception 'look' using errcode = 'IMPLK';
    end if;
  exception when sqlstate 'IMPLK' then
    return v_counts || jsonb_build_object('repeated', false);
  end;
  return private.booking_import_end(p_tenant_id, p_request_key, p_kind, p_file_name, v_counts);
end;
$$;
revoke all on function public.import_booking_budget(uuid, text, uuid, jsonb, text, boolean)
  from public, anon;
grant execute on function public.import_booking_budget(uuid, text, uuid, jsonb, text, boolean)
  to authenticated;
