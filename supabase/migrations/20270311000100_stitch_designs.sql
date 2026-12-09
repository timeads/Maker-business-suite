-- Emails designed by Google Stitch (docs/stitch-emails.md).
--
--   * Provider `stitch`: a workspace pastes its own Stitch API key on
--     Connections. The key lives in Vault like every token.
--   * `stitch_designs`: one row per "Design with Stitch" ask. The worker
--     claims it, asks Stitch (which can take minutes), and keeps the page
--     Stitch drew as TEXT (`html`). That text is never sent to anyone and is
--     only ever shown inside a sandboxed frame of its own, where the person's
--     browser measures it; what is kept from it is our own email model.
--   * `emails.fixed`: an email kept from a Stitch design, as our own model
--     (boxes, words, pictures, links; lib/design/fixed-email.ts), checked on
--     the server before it is saved and turned into email HTML by our code.
--     `doc` stays an empty object for these.
--
-- Asking is open to anyone who may write emails; the worker's side is
-- service-role functions that name the design.

alter table public.connections drop constraint connections_provider_check;
alter table public.connections add constraint connections_provider_check
  check (provider in ('shopify', 'quickbooks', 'meta', 'google', 'stripe', 'easypost', 'ups',
                      'redo', 'google_mail', 'michaels', 'twilio', 'eventbrite',
                      'tiktok', 'linkedin', 'google_calendar', 'stitch'));

alter table public.emails
  add column fixed jsonb
    check (fixed is null or (jsonb_typeof(fixed) = 'object' and pg_column_size(fixed) <= 1048576));

create table public.stitch_designs (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  brand_id uuid references public.brands (id) on delete set null,
  prompt text not null check (char_length(prompt) between 8 and 2000),
  status text not null default 'queued'
    check (status in ('queued', 'working', 'ready', 'failed', 'kept')),
  -- Stitch's own project and screen, by their ids (text, as Stitch gives them).
  project_ref text check (project_ref ~ '^[A-Za-z0-9_-]{1,100}$'),
  screen_ref text check (screen_ref ~ '^[A-Za-z0-9_-]{1,100}$'),
  title text not null default '' check (char_length(title) <= 160),
  -- The page Stitch drew, as text. Never sent; measured in a sandboxed frame.
  html text check (char_length(html) <= 800000),
  -- Why it didn't work, in our words.
  problem text not null default '' check (char_length(problem) <= 400),
  email_id uuid references public.emails (id) on delete set null,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz
);
create index stitch_designs_tenant_idx on public.stitch_designs (tenant_id, created_at desc);
create index stitch_designs_waiting_idx on public.stitch_designs (created_at)
  where status in ('queued', 'working');
alter table public.stitch_designs enable row level security;
create policy "members read their Stitch designs" on public.stitch_designs
  for select to authenticated using (tenant_id in (select private.user_tenant_ids()));
create policy "only people with the tool read it" on public.stitch_designs as restrictive
  for select to authenticated
  using (tenant_id in (select private.tool_tenant_ids(array['social']::text[])));
create trigger tool_write_guard before insert or update or delete on public.stitch_designs
  for each row execute function private.tool_write_guard('social');
revoke all on public.stitch_designs from public, anon, authenticated, service_role;
grant select on public.stitch_designs to authenticated, service_role;

-- Asks Stitch for a design. Anyone who may write emails, with Stitch
-- connected; at most three waiting at once and thirty a day per workspace.
create function public.request_stitch_design(p_tenant_id uuid, p_brand_id uuid, p_prompt text)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_prompt text := btrim(coalesce(p_prompt, ''));
  v_id uuid;
begin
  perform private.require_member(p_tenant_id);
  perform private.require_tool(p_tenant_id, 'social');
  if char_length(v_prompt) < 8 then
    raise exception 'say_more' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.connections c
    where c.tenant_id = p_tenant_id and c.provider = 'stitch' and c.status = 'active'
  ) then
    raise exception 'not_connected' using errcode = 'P0001';
  end if;
  if p_brand_id is not null and not exists (
    select 1 from public.brands b
    where b.id = p_brand_id and b.tenant_id = p_tenant_id and b.archived_at is null
  ) then
    raise exception 'Brand not found' using errcode = 'P0002';
  end if;
  -- One ask at a time per workspace is enough to keep two presses from racing.
  perform 1 from public.tenants t where t.id = p_tenant_id for update;
  if (select count(*) from public.stitch_designs d
      where d.tenant_id = p_tenant_id and d.status in ('queued', 'working')) >= 3 then
    raise exception 'too_many_waiting' using errcode = 'P0001';
  end if;
  if (select count(*) from public.stitch_designs d
      where d.tenant_id = p_tenant_id and d.created_at > now() - interval '1 day') >= 30 then
    raise exception 'too_many_today' using errcode = 'P0001';
  end if;
  insert into public.stitch_designs (tenant_id, brand_id, prompt, created_by)
  values (p_tenant_id, p_brand_id, left(v_prompt, 2000), auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

-- Takes a design that is ready, or one that failed, off the list. Nothing is
-- taken off while Stitch is still working on it.
create function public.dismiss_stitch_design(p_tenant_id uuid, p_design_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.require_member(p_tenant_id);
  perform private.require_tool(p_tenant_id, 'social');
  delete from public.stitch_designs d
  where d.id = p_design_id and d.tenant_id = p_tenant_id
    and d.status in ('ready', 'failed', 'kept');
  if not found then
    raise exception 'Design not found' using errcode = 'P0002';
  end if;
end;
$$;

-- The worker's claim. A design left working for forty minutes was never
-- finished (the worker stopped): it is written down as failed and not tried
-- again by itself, since Stitch may have drawn it already. Then the oldest
-- waiting designs of connected workspaces are handed out once each, with the
-- Stitch project the workspace used last, so its designs stay together.
create function public.claim_stitch_designs(p_limit int default 2)
returns table (
  id uuid, tenant_id uuid, brand_id uuid, prompt text, project_ref text
)
language plpgsql security definer set search_path = ''
as $$
begin
  update public.stitch_designs d
  set status = 'failed', finished_at = now(),
      problem = 'Stitch didn''t finish this one. Ask again in a moment.'
  where d.status = 'working' and d.started_at < now() - interval '40 minutes';

  return query
  with due as (
    select d.id from public.stitch_designs d
    join public.connections c
      on c.tenant_id = d.tenant_id and c.provider = 'stitch' and c.status = 'active'
    where d.status = 'queued'
    order by d.created_at
    limit greatest(1, least(coalesce(p_limit, 2), 10))
    for update of d skip locked
  ), claimed as (
    update public.stitch_designs d set status = 'working', started_at = now()
    from due where d.id = due.id
    returning d.id, d.tenant_id, d.brand_id, d.prompt
  )
  select c.id, c.tenant_id, c.brand_id, c.prompt,
         (select p.project_ref from public.stitch_designs p
          where p.tenant_id = c.tenant_id and p.project_ref is not null
          order by p.created_at desc limit 1)
  from claimed c;
end;
$$;

-- The project a design went into, written down as soon as there is one.
create function public.note_stitch_project(p_design_id uuid, p_project_ref text)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  update public.stitch_designs d set project_ref = p_project_ref
  where d.id = p_design_id and d.status = 'working';
end;
$$;

-- How a claimed design went: the page Stitch drew, or why there isn't one.
create function public.finish_stitch_design(
  p_design_id uuid, p_ok boolean, p_html text, p_screen_ref text, p_title text, p_problem text
)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if p_ok and coalesce(p_html, '') = '' then
    raise exception 'A finished design needs its page' using errcode = '22023';
  end if;
  update public.stitch_designs d
  set status = case when p_ok then 'ready' else 'failed' end,
      html = case when p_ok then p_html else null end,
      screen_ref = case when p_ok then p_screen_ref else d.screen_ref end,
      title = left(coalesce(p_title, ''), 160),
      problem = case when p_ok then '' else left(coalesce(nullif(p_problem, ''),
        'Stitch couldn''t make this one.'), 400) end,
      finished_at = now()
  where d.id = p_design_id and d.status = 'working';
end;
$$;

-- Keeps a ready design as an email, in our own model, which the app checked
-- before handing it over. A second press finds the first one's email.
create function public.keep_stitch_email(
  p_tenant_id uuid, p_design_id uuid, p_fixed jsonb, p_title text
)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_design public.stitch_designs%rowtype;
  v_id uuid;
begin
  perform private.require_member(p_tenant_id);
  perform private.require_tool(p_tenant_id, 'social');
  if jsonb_typeof(p_fixed) is distinct from 'object' then
    raise exception 'That email is not valid' using errcode = '22023';
  end if;
  select * into v_design from public.stitch_designs d
  where d.id = p_design_id and d.tenant_id = p_tenant_id for update;
  if not found then
    raise exception 'Design not found' using errcode = 'P0002';
  end if;
  if v_design.status = 'kept' and v_design.email_id is not null then
    return v_design.email_id;
  end if;
  if v_design.status not in ('ready', 'kept') then
    raise exception 'not_ready' using errcode = 'P0001';
  end if;
  if (select count(*) from public.emails e where e.tenant_id = p_tenant_id) >= 2000 then
    raise exception 'too_many_emails' using errcode = 'P0001';
  end if;
  insert into public.emails (tenant_id, title, doc, fixed, prompt, created_by, brand_id)
  values (p_tenant_id,
          left(coalesce(nullif(btrim(p_title), ''), nullif(v_design.title, ''), 'Email from Stitch'), 160),
          '{}'::jsonb, p_fixed, v_design.prompt, auth.uid(),
          coalesce(v_design.brand_id, private.ensure_default_brand(p_tenant_id)))
  returning id into v_id;
  update public.stitch_designs d set status = 'kept', email_id = v_id where d.id = p_design_id;
  return v_id;
end;
$$;

-- Saves the latest state of an email kept from a Stitch design, or a copy of
-- one (no email named).
create function public.save_fixed_email(
  p_tenant_id uuid, p_email_id uuid, p_fixed jsonb, p_title text, p_brand_id uuid default null
)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_id uuid;
  v_title text := left(coalesce(nullif(btrim(p_title), ''), 'Email from Stitch'), 160);
begin
  perform private.require_member(p_tenant_id);
  perform private.require_tool(p_tenant_id, 'social');
  if jsonb_typeof(p_fixed) is distinct from 'object' then
    raise exception 'That email is not valid' using errcode = '22023';
  end if;
  if p_email_id is null then
    if (select count(*) from public.emails e where e.tenant_id = p_tenant_id) >= 2000 then
      raise exception 'too_many_emails' using errcode = 'P0001';
    end if;
    if p_brand_id is not null and not exists (
      select 1 from public.brands b where b.id = p_brand_id and b.tenant_id = p_tenant_id
    ) then
      raise exception 'Brand not found' using errcode = 'P0002';
    end if;
    insert into public.emails (tenant_id, title, doc, fixed, created_by, brand_id)
    values (p_tenant_id, v_title, '{}'::jsonb, p_fixed, auth.uid(),
            coalesce(p_brand_id, private.ensure_default_brand(p_tenant_id)))
    returning id into v_id;
    return v_id;
  end if;
  update public.emails e set fixed = p_fixed, title = v_title, updated_at = now()
  where e.id = p_email_id and e.tenant_id = p_tenant_id and e.fixed is not null
  returning e.id into v_id;
  if v_id is null then
    raise exception 'Email not found' using errcode = 'P0002';
  end if;
  return v_id;
end;
$$;

revoke all on function public.request_stitch_design(uuid, uuid, text) from public, anon;
grant execute on function public.request_stitch_design(uuid, uuid, text) to authenticated;
revoke all on function public.dismiss_stitch_design(uuid, uuid) from public, anon;
grant execute on function public.dismiss_stitch_design(uuid, uuid) to authenticated;
revoke all on function public.keep_stitch_email(uuid, uuid, jsonb, text) from public, anon;
grant execute on function public.keep_stitch_email(uuid, uuid, jsonb, text) to authenticated;
revoke all on function public.save_fixed_email(uuid, uuid, jsonb, text, uuid) from public, anon;
grant execute on function public.save_fixed_email(uuid, uuid, jsonb, text, uuid) to authenticated;
revoke all on function public.claim_stitch_designs(int) from public, anon, authenticated;
grant execute on function public.claim_stitch_designs(int) to service_role;
revoke all on function public.note_stitch_project(uuid, text) from public, anon, authenticated;
grant execute on function public.note_stitch_project(uuid, text) to service_role;
revoke all on function public.finish_stitch_design(uuid, boolean, text, text, text, text)
  from public, anon, authenticated;
grant execute on function public.finish_stitch_design(uuid, boolean, text, text, text, text)
  to service_role;
