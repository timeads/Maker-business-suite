-- A brand's own typefaces (Settings → Brand kit). Owners and admins upload a font file they hold
-- the licence for; the server checks its first bytes and keeps it here at
-- <workspace id>/font-<random>.<kind>. Public, because email programs and the slide designer load
-- the file by its address. Writes come only from the server (service role): no policies are added,
-- so no browser can put a file here.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('brand-fonts', 'brand-fonts', true, 4194304,
        array['font/woff2', 'font/woff', 'font/ttf', 'font/otf'])
on conflict (id) do nothing;
