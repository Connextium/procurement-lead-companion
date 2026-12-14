begin;

alter table worktime.organization_connection_units
  add column client_name text check (
    client_name is null or (kind = 'oauth' and length(btrim(client_name)) between 1 and 100)
  );

alter function public.worktime_connection_units(uuid,text,text,uuid,uuid,jsonb)
  rename to worktime_connection_units_v2;
revoke execute on function public.worktime_connection_units_v2(uuid,text,text,uuid,uuid,jsonb)
  from public,anon,authenticated,service_role;

create function public.worktime_connection_units(
  target_organization uuid, deployment_environment text, operation text default 'read',
  actor_id uuid default null, unit_id uuid default null, payload jsonb default '{}'
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  unit_data jsonb;
  supplied_name text;
begin
  if operation in ('begin_registration', 'save_oauth') and payload ? 'client_name' then
    supplied_name := btrim(payload->>'client_name');
    if jsonb_typeof(payload->'client_name') is distinct from 'string'
       or length(supplied_name) not between 1 and 100 then
      raise sqlstate 'PT400' using message = 'Enter a client name from 1 to 100 characters.';
    end if;
  end if;

  unit_data := public.worktime_connection_units_v2(
    target_organization, deployment_environment, operation, actor_id, unit_id, payload
  );

  -- The underlying write holds the organization and unit locks in this transaction.
  if operation = 'save_oauth' or (operation = 'begin_registration' and unit_data->>'state' = 'pending') then
    update worktime.organization_connection_units as unit
    set client_name = case when operation = 'begin_registration'
        then coalesce(unit.client_name, supplied_name, initcap(unit.scope) || ' OAuth2 client')
        else coalesce(supplied_name, unit.client_name, initcap(unit.scope) || ' OAuth2 client')
      end
    where unit.id = (unit_data->>'id')::uuid and unit.kind = 'oauth'
    returning to_jsonb(unit) into unit_data;
  elsif operation = 'delete' and unit_data->>'kind' = 'oauth' then
    update worktime.organization_connection_units as unit
    set client_name = null
    where unit.id = (unit_data->>'id')::uuid
    returning to_jsonb(unit) into unit_data;
  end if;
  return unit_data;
end; $$;

revoke execute on function public.worktime_connection_units(uuid,text,text,uuid,uuid,jsonb)
  from public,anon,authenticated;
grant execute on function public.worktime_connection_units(uuid,text,text,uuid,uuid,jsonb)
  to service_role;

notify pgrst, 'reload schema';
commit;
