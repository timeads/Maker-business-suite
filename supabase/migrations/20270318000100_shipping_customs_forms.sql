-- International labels: a parcel going abroad carries a customs form, which
-- the carrier fills in from what we declare (lib/shipping/customs.ts). Some
-- carriers hand back paperwork to print and put on the box (a commercial
-- invoice): it is kept beside the label as box 0 of the label's files, read
-- like the label itself, and goes with it when a shopper is forgotten.
-- Nothing else is stored: what was declared is part of the request, which is
-- only ever fingerprinted.

alter table public.shipping_label_files
  drop constraint if exists shipping_label_files_box_check;
alter table public.shipping_label_files
  add constraint shipping_label_files_box_check check (box between 0 and 6);

comment on column public.shipping_label_files.box is
  'Which box of the purchase, counting from 1. 0 is the customs form for a parcel going abroad.';

-- Keeps a bought label's customs form. Service role only (label-core.ts),
-- once the label itself is written down; a second call replaces the first.
create or replace function public.keep_customs_form(
  p_tenant_id uuid,
  p_quote_id uuid,
  p_content_type text,
  p_data text
)
returns boolean
language plpgsql security definer set search_path = ''
as $$
begin
  if p_content_type not in ('application/pdf', 'image/png', 'image/gif') then
    return false;
  end if;
  if not exists (
    select 1 from public.shipping_label_quotes q
    where q.id = p_quote_id and q.tenant_id = p_tenant_id
      and q.status in ('bought', 'recorded')) then
    return false;
  end if;
  insert into public.shipping_label_files (tenant_id, quote_id, box, content_type, data)
  values (p_tenant_id, p_quote_id, 0, p_content_type, p_data)
  on conflict (quote_id, box) do update
    set content_type = excluded.content_type, data = excluded.data;
  return true;
exception when check_violation then
  -- Not a file we can keep (too big, not base64). The label itself still is.
  return false;
end;
$$;

revoke all on function public.keep_customs_form(uuid, uuid, text, text)
  from public, anon, authenticated;
grant execute on function public.keep_customs_form(uuid, uuid, text, text) to service_role;
