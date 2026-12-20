-- ISOLATED PROTOTYPE DATABASE ONLY. Removes all prototype records and audit metadata.
-- Existing worktime tables, grants and organization integrations are retained.
begin;
do $$ begin
  if to_regclass('wc_persistence.ui_heads') is not null then
    raise exception 'Connected private persistence is installed. Disable its feature gate; do not use the standalone prototype rollback.';
  end if;
end; $$;
drop function public.wc_persistence_context(uuid);
drop function public.wc_persistence_read(uuid, uuid, boolean);
drop function public.wc_persistence_write(uuid, uuid, boolean, integer, uuid, text, jsonb, jsonb, integer, boolean);
drop function public.wc_persistence_expire();
drop schema wc_persistence cascade;
commit;
