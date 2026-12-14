begin;
alter table worktime.organization_connection_units drop constraint organization_connection_units_state_check;
alter table worktime.organization_connection_units add constraint organization_connection_units_state_check
 check(state in ('pending','configured','verified','disabled','error','deleted'));
-- Retain only registration receipts after deletion so re-adding can recover the
-- same upstream client, and deleted settings can never fall back to legacy keys.
alter function public.worktime_connection_units(uuid,text,text,uuid,uuid,jsonb) rename to worktime_connection_units_v1;
revoke execute on function public.worktime_connection_units_v1(uuid,text,text,uuid,uuid,jsonb) from public,anon,authenticated,service_role;
create function public.worktime_connection_units(
 target_organization uuid,deployment_environment text,operation text default 'read',
 actor_id uuid default null,unit_id uuid default null,payload jsonb default '{}'
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare c worktime.organization_connection_units; child worktime.organization_connection_units;
 expected integer:=coalesce((payload->>'version')::integer,0); market_role text:=payload->>'scope';
 receipts jsonb:='{}'; receipt text; result jsonb;
begin
 if deployment_environment is null or deployment_environment not in ('production','staging') then raise sqlstate 'PT400' using message='Select an environment.'; end if;
 if operation='read' then return public.worktime_connection_units_v1(target_organization,deployment_environment); end if;
 if actor_id is null or not exists(select 1 from worktime.organizations where id=target_organization and owner_id=actor_id) then raise sqlstate 'PT403' using message='Only the organization owner can change settings.'; end if;
 perform 1 from worktime.organizations where id=target_organization for update;
 if unit_id is not null then
  select * into c from worktime.organization_connection_units where id=unit_id and organization_id=target_organization and environment=deployment_environment for update;
  if c.id is null then raise sqlstate 'PT404' using message='Setup unit unavailable.'; end if;
  if market_role is not null and market_role<>c.scope then raise sqlstate 'PT400' using message='A setup unit cannot change roles.'; end if;
  market_role:=c.scope;
 elsif operation in ('begin_registration','save_oauth') then
  select * into c from worktime.organization_connection_units where organization_id=target_organization and environment=deployment_environment and scope=market_role and kind='oauth' for update;
 end if;
 if c.kind='oauth' then
  receipts:=coalesce(c.settings->'registration_receipts','{}');
  if c.settings->>'request_id' is not null then receipts:=receipts||jsonb_build_object(c.settings->>'api_origin',c.settings->>'request_id'); end if;
 end if;
 if operation='begin_registration' and c.state='deleted' then
  if expected<>0 then raise sqlstate 'PT409' using message='Refresh settings before adding this registration.'; end if;
  receipt:=coalesce(receipts->>(payload->>'api_origin'),gen_random_uuid()::text);
  update worktime.organization_connection_units set state='pending',version=version+1,sealed_secret=null,
   settings=jsonb_build_object('api_origin',payload->>'api_origin','request_id',receipt,'registration_receipts',receipts||jsonb_build_object(payload->>'api_origin',receipt)),
   checked_at=null,error_code=null,updated_by=actor_id,updated_at=now() where id=c.id returning * into c;
 elsif operation='save_oauth' then
  if market_role is null or market_role not in ('buyer','supplier') or (c.id is not null and c.kind<>'oauth') then raise sqlstate 'PT400' using message='Select a Buyer or Supplier OAuth2 unit.'; end if;
  if unit_id is null and c.id is not null then raise sqlstate 'PT409' using message='This role already has OAuth2 configuration. Refresh settings.'; end if;
  if coalesce(c.version,0)<>expected then raise sqlstate 'PT409' using message='This setup unit changed. Refresh and try again.'; end if;
  if c.state='deleted' and not coalesce((payload->>'restore')::boolean,false) then raise sqlstate 'PT409' using message='Add the deleted OAuth2 configuration again in Settings.'; end if;
  if coalesce((payload->>'restore')::boolean,false) and c.state is distinct from 'deleted' then raise sqlstate 'PT409' using message='This OAuth2 configuration has already been restored.'; end if;
  if coalesce(length(payload->>'sealed_secret'),0)<30 or coalesce(payload->>'client_id','')='' or coalesce(payload->>'api_origin','')='' then raise sqlstate 'PT400' using message='Provide an endpoint and encrypted client credential.'; end if;
  insert into worktime.organization_connection_units(id,organization_id,environment,scope,kind,settings,sealed_secret,state,updated_by)
  values(coalesce(c.id,(payload->>'new_id')::uuid,gen_random_uuid()),target_organization,deployment_environment,market_role,'oauth',
   jsonb_build_object('api_origin',payload->>'api_origin','client_id',payload->>'client_id','registration_receipts',receipts),payload->>'sealed_secret','configured',actor_id)
  on conflict(id) do update set settings=excluded.settings,sealed_secret=excluded.sealed_secret,state='configured',version=worktime.organization_connection_units.version+1,checked_at=null,error_code=null,updated_by=actor_id,updated_at=now()
  where worktime.organization_connection_units.organization_id=target_organization
    and worktime.organization_connection_units.environment=deployment_environment
    and worktime.organization_connection_units.scope=market_role and worktime.organization_connection_units.kind='oauth'
  returning * into c;
  if c.id is null then raise sqlstate 'PT409' using message='The setup unit ID is already in use.'; end if;
  update worktime.organization_connection_units set state=case when state='disabled' then state else 'configured' end,is_primary=false,version=version+1,
   checked_at=null,error_code=null,settings=settings-'tools'-'server_info',updated_by=actor_id,updated_at=now()
   where organization_id=target_organization and environment=deployment_environment and scope=c.scope and kind='mcp' and state<>'deleted';
 elsif operation='delete' then
  if c.id is null or c.state='deleted' or c.version<>expected then raise sqlstate 'PT409' using message='This setup unit changed. Refresh before deleting.'; end if;
  if c.kind='oauth' then
   for child in select * from worktime.organization_connection_units where organization_id=target_organization and environment=deployment_environment and scope=c.scope and kind='mcp' and state<>'deleted' for update loop
    update worktime.organization_connection_units set state='deleted',sealed_secret=null,settings='{}',is_primary=false,version=version+1,checked_at=null,error_code=null,updated_by=actor_id,updated_at=now() where id=child.id;
    insert into worktime.integration_audit(organization_id,actor_id,environment,scope,action,version) values(target_organization,actor_id,deployment_environment,c.scope,'delete_linked:mcp:'||child.id,child.version+1);
   end loop;
  end if;
  update worktime.organization_connection_units set state='deleted',sealed_secret=null,
   settings=case when kind='oauth' then jsonb_build_object('registration_receipts',receipts) else '{}'::jsonb end,
   is_primary=false,version=version+1,checked_at=null,error_code=null,updated_by=actor_id,updated_at=now() where id=c.id returning * into c;
 else
  if c.state='deleted' then
   if operation<>'save_connector' or not coalesce((payload->>'restore')::boolean,false) then raise sqlstate 'PT409' using message='This configuration was deleted. Add it again in Settings.'; end if;
  elsif coalesce((payload->>'restore')::boolean,false) then raise sqlstate 'PT409' using message='This configuration has already been restored.';
  end if;
  return public.worktime_connection_units_v1(target_organization,deployment_environment,operation,actor_id,unit_id,payload);
 end if;
 insert into worktime.integration_audit(organization_id,actor_id,environment,scope,action,version)
 values(target_organization,actor_id,deployment_environment,c.scope,operation||':'||c.kind||':'||c.id,c.version);
 return to_jsonb(c);
end; $$;
revoke execute on function public.worktime_connection_units(uuid,text,text,uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.worktime_connection_units(uuid,text,text,uuid,uuid,jsonb) to service_role;
commit;
