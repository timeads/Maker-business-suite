-- Website chat, part two: shoppers signed in on the business's own shop.
--
-- The theme signs a signed-in customer's email (Liquid's `hmac_sha256` over
-- "lowercased email|unix seconds") with a secret only the theme and we know,
-- and the chat bubble passes it on. The app's server checks the signature
-- (`lib/helpdesk/chat/identity.ts`) and, when it is good and names the email
-- the chat runs under, writes that down here (`note_chat_verified_email`).
-- Only then does the worker hand Claude that customer's recent orders, as
-- data, so it can answer "where is my order?".
--
-- The secret has to be readable to check a signature, so it lives in Vault
-- (never a hash), one per workspace: owners and admins see it to paste into
-- their theme and make a new one (`chat_identity_secret`,
-- `rotate_chat_identity_secret`); the app's server reads it with the service
-- role (`chat_identity_key`). When it was made, and by whom, is
-- `private.chat_identity_keys`.

alter table public.chats
  add column verified_email text
    check (verified_email is null or (char_length(verified_email) between 3 and 254
                                      and verified_email = lower(verified_email))),
  add column verified_at timestamptz;
grant select (verified_email, verified_at) on public.chats to authenticated;

create table private.chat_identity_keys (
  tenant_id uuid primary key references public.tenants (id) on delete cascade,
  made_at timestamptz not null default now(),
  made_by uuid references auth.users (id) on delete set null
);
alter table private.chat_identity_keys enable row level security;
revoke all on private.chat_identity_keys from public, anon, authenticated, service_role;

create function private.chat_identity_secret_name(p_tenant_id uuid)
returns text
language sql immutable set search_path = ''
as $$
  select 'chat_identity:' || p_tenant_id::text;
$$;
revoke all on function private.chat_identity_secret_name(uuid) from public;

-- The secret and when it was made, for the settings page. Owners and admins only.
create function public.chat_identity_secret(p_tenant_id uuid)
returns table (secret text, made_at timestamptz)
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform private.require_manager(p_tenant_id);
  perform private.require_tool(p_tenant_id, 'helpdesk');
  return query
  select s.decrypted_secret::text, k.made_at
  from private.chat_identity_keys k
  join vault.decrypted_secrets s on s.name = private.chat_identity_secret_name(k.tenant_id)
  where k.tenant_id = p_tenant_id;
end;
$$;

-- A new secret: the old one stops working at once, so the theme needs the new
-- one straight away. Owners and admins only.
create function public.rotate_chat_identity_secret(p_tenant_id uuid)
returns timestamptz
language plpgsql security definer set search_path = ''
as $$
declare
  v_name text := private.chat_identity_secret_name(p_tenant_id);
  v_secret text := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
  v_id uuid;
  v_at timestamptz := now();
begin
  perform private.require_manager(p_tenant_id);
  perform private.require_tool(p_tenant_id, 'helpdesk');
  select s.id into v_id from vault.secrets s where s.name = v_name;
  if v_id is null then
    perform vault.create_secret(v_secret, v_name, 'Website chat: signs shoppers signed in on the shop');
  else
    perform vault.update_secret(v_id, v_secret);
  end if;
  insert into private.chat_identity_keys (tenant_id, made_at, made_by)
  values (p_tenant_id, v_at, (select auth.uid()))
  on conflict (tenant_id) do update set made_at = excluded.made_at, made_by = excluded.made_by;
  return v_at;
end;
$$;

-- The app's server, checking a signature (service role only).
create function public.chat_identity_key(p_tenant_id uuid)
returns text
language sql stable security definer set search_path = ''
as $$
  select s.decrypted_secret::text
  from private.chat_identity_keys k
  join vault.decrypted_secrets s on s.name = private.chat_identity_secret_name(k.tenant_id)
  where k.tenant_id = p_tenant_id;
$$;

-- The theme vouched for this email and the app's server checked it: the chat
-- is that customer's own. Only the email the chat runs under counts. Returns
-- whether it is now verified.
create function public.note_chat_verified_email(
  p_tenant_id uuid, p_chat_id uuid, p_secret_hash text, p_email text)
returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v_chat public.chats := private.chat_for_page(p_tenant_id, p_chat_id, p_secret_hash);
  v_email text := lower(btrim(coalesce(p_email, '')));
begin
  if v_email = '' or v_email <> v_chat.email then
    return false;
  end if;
  if v_chat.verified_email is distinct from v_email then
    update public.chats c set verified_email = v_email, verified_at = now() where c.id = v_chat.id;
  end if;
  return true;
end;
$$;

do $$
declare
  fn text;
begin
  foreach fn in array array[
    'public.chat_identity_key(uuid)',
    'public.note_chat_verified_email(uuid, uuid, text, text)'
  ]
  loop
    execute format('revoke all on function %s from public, anon, authenticated', fn);
    execute format('grant execute on function %s to service_role', fn);
  end loop;
  foreach fn in array array[
    'public.chat_identity_secret(uuid)',
    'public.rotate_chat_identity_secret(uuid)'
  ]
  loop
    execute format('revoke all on function %s from public, anon', fn);
    execute format('grant execute on function %s to authenticated', fn);
  end loop;
end;
$$;
