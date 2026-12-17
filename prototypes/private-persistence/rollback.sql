-- ISOLATED PROTOTYPE DATABASE ONLY. Removes all prototype records and audit metadata.
-- Existing worktime tables, grants and organization integrations are retained.
begin;
drop function public.wc_persistence_context(uuid);
drop function public.wc_persistence_read(uuid, uuid, boolean);
drop function public.wc_persistence_write(uuid, uuid, boolean, integer, uuid, text, jsonb, jsonb, integer, boolean);
drop function public.wc_persistence_expire();
drop schema wc_persistence cascade;
commit;
