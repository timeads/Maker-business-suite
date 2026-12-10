-- Bringing classroom supplies and their vendors across from the booking app a
-- business used before: what each supply costs a unit, what one person in a
-- class uses, which workshops use it, its reorder figures and how many are on
-- the shelf. The same design as the other booking imports
-- (20270119000300_booking_imports.sql, 20270314000100_booking_budget_import.sql):
-- owners and admins only, a look first, done and undone; once under a request
-- key; matched against what is here, so the same file again changes nothing.
--
-- A new supply starts from the count in the file, like one typed in by hand
-- (`save_class_supply`), and counts classes from the moment it came in. A
-- supply already here keeps its counts: a later file never resets the shelf.

alter table public.booking_imports drop constraint booking_imports_kind_check;
alter table public.booking_imports add constraint booking_imports_kind_check
  check (kind in ('workshops', 'dates', 'bookings', 'fixed_costs', 'material_rates',
                  'other_income', 'workshop_sizes', 'date_costs', 'vendors', 'supplies'));

alter table public.class_supplies
  add column import_ref text check (char_length(import_ref) between 1 and 100);
create unique index class_supplies_import_ref_idx
  on public.class_supplies (tenant_id, import_ref) where import_ref is not null;

-- p_kind and its rows (the app has read and tidied the file,
-- lib/bookings/import/files.ts; every row carries its line):
--  vendors:  {line, name, email?, website?, note?}            matched by name
--  supplies: {line, ref?, name, vendor?, per_student?, lead_time_days?,
--             safety_stock?, coverage_days?, unit_cost_cents?, notes?, active?,
--             on_hand?, workshop_refs?: [..]}
--            matched by the earlier app's id, else by name; a key left out is
--            left alone. A vendor named that isn't here yet is added by name.
--            `workshop_refs` (the earlier app's workshop ids) replaces which
--            workshops use it; ones not here are counted, not guessed.
create function public.import_booking_supplies(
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
  v_vendors_added int := 0;
  v_missing int := 0;
  v_refused jsonb := '[]'::jsonb;
  v_counts jsonb;
  e jsonb;
  v_id uuid;
  v_vendor uuid;
  v_ref text;
  v_name text;
  v_before text;
  v_after text;
  v_services uuid[];
begin
  if p_kind not in ('vendors', 'supplies') then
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
      v_name := left(btrim(coalesce(e ->> 'name', '')), 120);
      if v_name = '' then
        v_refused := v_refused || private.import_refusal(e -> 'line', 'It needs a name.');
        continue;
      end if;

      if p_kind = 'vendors' then
        select v.id into v_id from public.class_vendors v
        where v.tenant_id = p_tenant_id and lower(btrim(v.name)) = lower(v_name);
        if v_id is null then
          insert into public.class_vendors (tenant_id, name, email, website, note)
          values (p_tenant_id, v_name, left(btrim(coalesce(e ->> 'email', '')), 200),
                  coalesce(e ->> 'website', ''), left(coalesce(e ->> 'note', ''), 2000));
          v_new := v_new + 1;
          continue;
        end if;
        select row(v.name, v.email, v.website, v.note)::text into v_before
        from public.class_vendors v where v.id = v_id;
        update public.class_vendors v
        set email = case when e ? 'email' then left(btrim(e ->> 'email'), 200) else v.email end,
            website = case when e ? 'website' then e ->> 'website' else v.website end,
            note = case when e ? 'note' then left(e ->> 'note', 2000) else v.note end
        where v.id = v_id
        returning row(v.name, v.email, v.website, v.note)::text into v_after;

      else -- supplies
        v_vendor := null;
        if nullif(btrim(coalesce(e ->> 'vendor', '')), '') is not null then
          select v.id into v_vendor from public.class_vendors v
          where v.tenant_id = p_tenant_id
            and lower(btrim(v.name)) = lower(left(btrim(e ->> 'vendor'), 120));
          if v_vendor is null then
            insert into public.class_vendors (tenant_id, name)
            values (p_tenant_id, left(btrim(e ->> 'vendor'), 120))
            returning id into v_vendor;
            v_vendors_added := v_vendors_added + 1;
          end if;
        end if;
        v_ref := nullif(left(btrim(coalesce(e ->> 'ref', '')), 100), '');
        if v_ref is not null then
          select s.id into v_id from public.class_supplies s
          where s.tenant_id = p_tenant_id and s.import_ref = v_ref;
        end if;
        if v_id is null then
          select s.id into v_id from public.class_supplies s
          where s.tenant_id = p_tenant_id and s.import_ref is null
            and lower(btrim(s.name)) = lower(v_name)
          order by s.created_at limit 1;
        end if;

        if e ? 'workshop_refs' then
          select coalesce(array_agg(sv.id), '{}') into v_services
          from public.services sv
          where sv.tenant_id = p_tenant_id
            and (sv.import_ref in (select jsonb_array_elements_text(e -> 'workshop_refs'))
                 or sv.id::text in (select jsonb_array_elements_text(e -> 'workshop_refs')));
          v_missing := v_missing
            + greatest(jsonb_array_length(e -> 'workshop_refs') - cardinality(v_services), 0);
        end if;

        if v_id is null then
          insert into public.class_supplies
            (tenant_id, name, vendor_id, per_student, lead_time_days, safety_stock, coverage_days,
             unit_cost_cents, notes, active, import_ref)
          values
            (p_tenant_id, v_name, v_vendor,
             coalesce((e ->> 'per_student')::numeric, 1),
             coalesce((e ->> 'lead_time_days')::int, 7),
             coalesce((e ->> 'safety_stock')::numeric, 0),
             coalesce((e ->> 'coverage_days')::int, 60),
             coalesce((e ->> 'unit_cost_cents')::int, 0),
             left(btrim(coalesce(e ->> 'notes', '')), 2000),
             coalesce((e ->> 'active')::boolean, true), v_ref)
          returning id into v_id;
          insert into public.class_supply_entries (tenant_id, supply_id, kind, qty, note, created_by)
          values (p_tenant_id, v_id, 'count', greatest(coalesce((e ->> 'on_hand')::numeric, 0), 0),
                  'Brought across from your earlier app', auth.uid());
          if e ? 'workshop_refs' then
            insert into public.class_supply_services (tenant_id, supply_id, service_id)
            select p_tenant_id, v_id, unnest(v_services) on conflict do nothing;
          end if;
          v_new := v_new + 1;
          continue;
        end if;

        select row(s.name, s.vendor_id, s.per_student, s.lead_time_days, s.safety_stock,
                   s.coverage_days, s.unit_cost_cents, s.notes, s.active, s.import_ref,
                   (select array_agg(l.service_id order by l.service_id)
                    from public.class_supply_services l where l.supply_id = s.id))::text
          into v_before from public.class_supplies s where s.id = v_id;
        update public.class_supplies s
        set name = v_name,
            vendor_id = case when e ? 'vendor' then v_vendor else s.vendor_id end,
            per_student = coalesce((e ->> 'per_student')::numeric, s.per_student),
            lead_time_days = coalesce((e ->> 'lead_time_days')::int, s.lead_time_days),
            safety_stock = coalesce((e ->> 'safety_stock')::numeric, s.safety_stock),
            coverage_days = coalesce((e ->> 'coverage_days')::int, s.coverage_days),
            unit_cost_cents = coalesce((e ->> 'unit_cost_cents')::int, s.unit_cost_cents),
            notes = case when e ? 'notes' then left(btrim(e ->> 'notes'), 2000) else s.notes end,
            active = coalesce((e ->> 'active')::boolean, s.active),
            import_ref = coalesce(v_ref, s.import_ref)
        where s.id = v_id;
        if e ? 'workshop_refs' then
          delete from public.class_supply_services l
          where l.supply_id = v_id and l.service_id <> all (v_services);
          insert into public.class_supply_services (tenant_id, supply_id, service_id)
          select p_tenant_id, v_id, unnest(v_services) on conflict do nothing;
        end if;
        select row(s.name, s.vendor_id, s.per_student, s.lead_time_days, s.safety_stock,
                   s.coverage_days, s.unit_cost_cents, s.notes, s.active, s.import_ref,
                   (select array_agg(l.service_id order by l.service_id)
                    from public.class_supply_services l where l.supply_id = s.id))::text
          into v_after from public.class_supplies s where s.id = v_id;
      end if;

      if v_before is distinct from v_after then
        v_changed := v_changed + 1;
      else
        v_same := v_same + 1;
      end if;
    end loop;
    v_counts := jsonb_build_object('new', v_new, 'changed', v_changed, 'same', v_same,
                                   'refused', v_refused);
    if p_kind = 'supplies' then
      v_counts := v_counts || jsonb_build_object('vendors_added', v_vendors_added,
                                                 'workshops_not_found', v_missing);
    end if;
    if not coalesce(p_confirm, false) then
      raise exception 'look' using errcode = 'IMPLK';
    end if;
  exception when sqlstate 'IMPLK' then
    return v_counts || jsonb_build_object('repeated', false);
  end;
  return private.booking_import_end(p_tenant_id, p_request_key, p_kind, p_file_name, v_counts);
end;
$$;
revoke all on function public.import_booking_supplies(uuid, text, uuid, jsonb, text, boolean)
  from public, anon;
grant execute on function public.import_booking_supplies(uuid, text, uuid, jsonb, text, boolean)
  to authenticated;
