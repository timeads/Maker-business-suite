-- Platform admin: invite a new customer by email with a plan already decided.
--
-- The admin enters an email, an internal plan (and, on Starter, the tool
-- they get to pick), an optional end date and a note. The app emails a
-- sign-up link. When someone signed in with that email creates their first
-- workspace, create_tenant() gives it the plan as an internal plan grant
-- (plan_grants), exactly as "Give internal plan" on the workspace page would,
-- and marks the invite used. Nothing else about sign-up changes: anyone can
-- still sign up without an invite.
--
-- The invite is matched by the signed-in account's confirmed email, so it
-- needs no token: a sign-in link or Google already proves the address. Same
-- idea as plan_grants and tool_grants, but kept in `private`, since it
-- belongs to no workspace yet: no client can read or write it; admins use
-- it only through admin_* functions that check
-- private.is_platform_admin() and leave a row in private.admin_audit.

create table private.customer_invites (
  id uuid primary key default gen_random_uuid(),
  email text not null check (email = lower(btrim(email)) and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  plan public.plan_key not null,
  -- The workspace's pick on plans with a choice of tools; it can change it later.
  selected_modules text[] not null default '{}',
  -- When the internal plan ends. Null: until someone ends it.
  ends_at timestamptz,
  note text not null check (char_length(btrim(note)) between 1 and 500),
  invited_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  claimed_at timestamptz,
  claimed_tenant_id uuid references public.tenants (id) on delete set null,
  revoked_at timestamptz
);

-- One open invite per address: a new one replaces it.
create unique index customer_invites_open_email_idx
  on private.customer_invites (email)
  where claimed_at is null and revoked_at is null;

alter table private.customer_invites enable row level security;
revoke all on private.customer_invites from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Using an invite: when its person creates their first workspace
-- ---------------------------------------------------------------------------

-- Gives a just-created workspace the plan its owner was invited with, if they
-- have an open invite. Called only from create_tenant(), inside the same
-- transaction, so the workspace and its plan arrive together.
create function private.claim_customer_invite(p_tenant_id uuid, p_user_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_email text;
  v_invite private.customer_invites;
begin
  select lower(u.email::text) into v_email
  from auth.users u
  where u.id = p_user_id and u.email_confirmed_at is not null;
  if v_email is null then
    return;
  end if;

  select * into v_invite
  from private.customer_invites i
  where i.email = v_email
    and i.claimed_at is null and i.revoked_at is null
    and (i.ends_at is null or i.ends_at > now())
  for update;
  if not found then
    return;
  end if;

  -- A brand-new workspace has no grant yet; if it somehow does, leave it be.
  insert into public.plan_grants (tenant_id, plan, ends_at, note, selected_modules, granted_by)
  values (p_tenant_id, v_invite.plan, v_invite.ends_at, v_invite.note,
          v_invite.selected_modules, v_invite.invited_by)
  on conflict (tenant_id) do nothing;

  update private.customer_invites i
  set claimed_at = now(), claimed_tenant_id = p_tenant_id
  where i.id = v_invite.id;

  -- In the admin's name, since it carries out what they decided.
  insert into private.admin_audit (admin_id, admin_email, tenant_id, action, details, note)
  values (
    v_invite.invited_by,
    (select u.email::text from auth.users u where u.id = v_invite.invited_by),
    p_tenant_id, 'customer_invite.claimed',
    jsonb_build_object('plan', v_invite.plan, 'ends_at', v_invite.ends_at,
                       'modules', v_invite.selected_modules, 'email', v_invite.email),
    v_invite.note);
end;
$$;
revoke all on function private.claim_customer_invite(uuid, uuid) from public;

-- As before (20261121000100_tenancy.sql), and then the owner's invite, if any.
create or replace function public.create_tenant(p_name text, p_timezone text, p_currency text)
returns public.tenants
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_base text;
  v_slug text;
  v_tenant public.tenants;
  v_attempt int := 0;
begin
  if v_uid is null then
    raise exception 'Not signed in' using errcode = '28000';
  end if;

  v_base := btrim(regexp_replace(lower(coalesce(p_name, '')), '[^a-z0-9]+', '-', 'g'), '-');
  v_base := btrim(left(v_base, 40), '-');
  if char_length(v_base) < 2 then
    v_base := 'workspace';
  end if;
  v_slug := v_base;

  loop
    begin
      insert into public.tenants (name, slug, timezone, currency, created_by)
      values (p_name, v_slug, p_timezone, upper(p_currency), v_uid)
      returning * into v_tenant;
      exit;
    exception when unique_violation then
      v_attempt := v_attempt + 1;
      if v_attempt > 10 then
        raise exception 'Could not find a free address for this workspace';
      end if;
      v_slug := v_base || '-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 5);
    end;
  end loop;

  insert into public.memberships (tenant_id, user_id, role) values (v_tenant.id, v_uid, 'owner');
  perform private.log_audit(v_tenant.id, 'tenant.created', 'tenant', v_tenant.id::text,
    jsonb_build_object('name', v_tenant.name));
  perform private.claim_customer_invite(v_tenant.id, v_uid);
  return v_tenant;
end;
$$;
revoke all on function public.create_tenant(text, text, text) from public, anon;
grant execute on function public.create_tenant(text, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Admin: invite, list, withdraw
-- ---------------------------------------------------------------------------

-- Creates an invite, replacing any open one for the same address. When that
-- address already owns a workspace, nothing is created and the workspace is
-- returned instead: give the plan on its page, since an invite only applies
-- to a workspace made after it.
create function public.admin_create_customer_invite(
  p_email text,
  p_plan text,
  p_modules text[],
  p_ends_at timestamptz,
  p_note text
)
returns table (invite_id uuid, existing_tenant_id uuid, existing_tenant_name text)
language plpgsql security definer set search_path = ''
as $$
declare
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_tenant record;
  v_replaced uuid;
  v_id uuid;
begin
  perform private.require_platform_admin();
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'That email does not look right' using errcode = '22023';
  end if;
  if p_plan is null or p_plan not in ('starter', 'growth', 'studio') then
    raise exception 'Unknown plan' using errcode = '22023';
  end if;
  if not coalesce(p_modules, '{}') <@ private.choosable_modules() then
    raise exception 'That tool is not one you can choose' using errcode = '22023';
  end if;
  if coalesce(btrim(p_note), '') = '' then
    raise exception 'A note is needed' using errcode = '22023';
  end if;
  if char_length(btrim(p_note)) > 500 then
    raise exception 'The note is too long' using errcode = '22023';
  end if;
  if p_ends_at is not null and p_ends_at <= now() then
    raise exception 'The end date must be in the future' using errcode = '22023';
  end if;

  select t.id, t.name into v_tenant
  from auth.users u
  join public.memberships m on m.user_id = u.id and m.role = 'owner'
  join public.tenants t on t.id = m.tenant_id
  where lower(u.email::text) = v_email
  order by m.created_at
  limit 1;
  if found then
    return query select null::uuid, v_tenant.id, v_tenant.name;
    return;
  end if;

  update private.customer_invites i
  set revoked_at = now()
  where i.email = v_email and i.claimed_at is null and i.revoked_at is null
  returning i.id into v_replaced;

  insert into private.customer_invites (email, plan, selected_modules, ends_at, note, invited_by)
  values (v_email, p_plan::public.plan_key, coalesce(p_modules, '{}'), p_ends_at, btrim(p_note),
          (select auth.uid()))
  returning id into v_id;

  perform private.log_admin_action(
    null, 'customer_invite.created',
    jsonb_build_object('email', v_email, 'plan', p_plan, 'modules', coalesce(p_modules, '{}'),
                       'ends_at', p_ends_at, 'replaced', v_replaced),
    p_note);
  return query select v_id, null::uuid, null::text;
end;
$$;

-- The 100 newest invites, open or not.
create function public.admin_list_customer_invites()
returns table (
  id uuid,
  email text,
  plan text,
  selected_modules text[],
  ends_at timestamptz,
  note text,
  invited_by_email text,
  created_at timestamptz,
  claimed_at timestamptz,
  claimed_tenant_id uuid,
  claimed_tenant_name text,
  revoked_at timestamptz
)
language plpgsql stable security definer set search_path = ''
as $$
#variable_conflict use_column
begin
  perform private.require_platform_admin();
  return query
  select
    i.id, i.email, i.plan::text, i.selected_modules, i.ends_at, i.note,
    (select u.email::text from auth.users u where u.id = i.invited_by),
    i.created_at, i.claimed_at, i.claimed_tenant_id,
    (select t.name from public.tenants t where t.id = i.claimed_tenant_id),
    i.revoked_at
  from private.customer_invites i
  order by i.created_at desc, i.id desc
  limit 100;
end;
$$;

-- Withdraws an open invite. False when there was none open to withdraw.
create function public.admin_revoke_customer_invite(p_invite_id uuid)
returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v_email text;
begin
  perform private.require_platform_admin();
  update private.customer_invites i
  set revoked_at = now()
  where i.id = p_invite_id and i.claimed_at is null and i.revoked_at is null
  returning i.email into v_email;
  if v_email is null then
    return false;
  end if;
  perform private.log_admin_action(
    null, 'customer_invite.revoked', jsonb_build_object('email', v_email), null);
  return true;
end;
$$;

do $$
declare
  fn text;
begin
  foreach fn in array array[
    'public.admin_create_customer_invite(text, text, text[], timestamptz, text)',
    'public.admin_list_customer_invites()',
    'public.admin_revoke_customer_invite(uuid)'
  ]
  loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', fn);
    execute format('grant execute on function %s to authenticated', fn);
  end loop;
end;
$$;
