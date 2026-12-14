begin;
-- Four independently managed setup units per organization/environment.
-- Existing per-role integration records remain available until units are configured.
create table worktime.organization_connection_units (
 id uuid primary key default gen_random_uuid(),
 organization_id uuid not null references worktime.organizations(id),
 environment text not null check(environment in ('production','staging')),
 scope text not null check(scope in ('buyer','supplier')),
 kind text not null check(kind in ('oauth','mcp')),
 settings jsonb not null default '{}',
 sealed_secret text,
 state text not null default 'pending' check(state in ('pending','configured','verified','disabled','error')),
 version integer not null default 1,
 is_primary boolean not null default false,
 checked_at timestamptz,error_code text,
 updated_by uuid not null references auth.users(id),updated_at timestamptz not null default now(),
 unique(organization_id,environment,scope,kind),
 check(kind='mcp' or not is_primary),check(kind='oauth' or sealed_secret is null)
);
alter table worktime.organization_connection_units enable row level security;
create function public.worktime_connection_units(
 target_organization uuid,deployment_environment text,operation text default 'read',
 actor_id uuid default null,unit_id uuid default null,payload jsonb default '{}'
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare c worktime.organization_connection_units; oauth worktime.organization_connection_units;
 expected integer:=coalesce((payload->>'version')::integer,0); market_role text;
begin
 if deployment_environment is null or deployment_environment not in ('production','staging') then raise sqlstate 'PT400' using message='Select an environment.'; end if;
 if operation='read' then
  return (select coalesce(jsonb_agg(to_jsonb(x) order by x.scope,x.kind),'[]') from worktime.organization_connection_units x where x.organization_id=target_organization and x.environment=deployment_environment);
 end if;
 if actor_id is null or not exists(select 1 from worktime.organizations o where o.id=target_organization and o.owner_id=actor_id) then raise sqlstate 'PT403' using message='Only the organization owner can change settings.'; end if;
 -- Serializes first saves, tests and parent/child updates for the organization.
 perform 1 from worktime.organizations where id=target_organization for update;
 select * into c from worktime.organization_connection_units where id=unit_id and organization_id=target_organization and environment=deployment_environment for update;
 if unit_id is not null and c.id is null then raise sqlstate 'PT404' using message='Setup unit unavailable.'; end if;
 market_role:=coalesce(c.scope,payload->>'scope');
 if market_role is null or market_role not in ('buyer','supplier') or (payload ? 'scope' and payload->>'scope' is distinct from market_role) then raise sqlstate 'PT400' using message='Select the matching Buyer or Supplier role.'; end if;
 select * into oauth from worktime.organization_connection_units where organization_id=target_organization and environment=deployment_environment and scope=market_role and kind='oauth' for update;
 if operation='begin_registration' then
  if oauth.id is not null then
   if oauth.settings->>'api_origin' is distinct from payload->>'api_origin' then raise sqlstate 'PT409' using message='Use the existing role registration endpoint.'; end if;
   return to_jsonb(oauth);
  end if;
  if expected<>0 then raise sqlstate 'PT409' using message='Refresh settings.'; end if;
  insert into worktime.organization_connection_units(organization_id,environment,scope,kind,settings,updated_by)
  values(target_organization,deployment_environment,market_role,'oauth',jsonb_build_object('api_origin',payload->>'api_origin','request_id',gen_random_uuid()),actor_id) returning * into c;
 else
  if coalesce(c.version,0)<>expected then raise sqlstate 'PT409' using message='This setup unit changed. Refresh and try again.'; end if;
  if operation='complete_registration' then
   if c.id is null or c.kind<>'oauth' or c.state<>'pending' then raise sqlstate 'PT409' using message='Role already registered.'; end if;
   if coalesce(length(payload->>'sealed_secret'),0)<30 or coalesce(payload->>'client_id','')='' then raise sqlstate 'PT400' using message='Invalid registration credential.'; end if;
   update worktime.organization_connection_units set sealed_secret=payload->>'sealed_secret',settings=settings||jsonb_build_object('client_id',payload->>'client_id'),state='configured' where id=c.id returning * into c;
  elsif operation='save_connector' then
   if oauth.id is null or oauth.state<>'verified' or oauth.version is distinct from (payload->>'oauth_version')::integer then raise sqlstate 'PT409' using message='Register and verify this role OAuth first, then refresh.'; end if;
   if payload->'settings'->>'oauth_id' is distinct from oauth.id::text then raise sqlstate 'PT400' using message='Connector must use the same role OAuth.'; end if;
   if c.id is not null and c.kind<>'mcp' then raise sqlstate 'PT400' using message='Select an MCP connector.'; end if;
   if c.id is null and exists(select 1 from worktime.organization_connection_units where organization_id=target_organization and environment=deployment_environment and scope=market_role and kind='mcp') then raise sqlstate 'PT409' using message='This role already has an MCP connector. Refresh settings.'; end if;
   insert into worktime.organization_connection_units(id,organization_id,environment,scope,kind,settings,updated_by,state)
   values(coalesce(unit_id,gen_random_uuid()),target_organization,deployment_environment,market_role,'mcp',payload->'settings',actor_id,'configured')
   on conflict(id) do update set settings=excluded.settings,state='configured',is_primary=false,checked_at=null,error_code=null returning * into c;
  elsif operation='check' then
   if c.id is null or c.state in ('pending','disabled') then raise sqlstate 'PT409' using message='Configure or enable the unit before testing.'; end if;
   if payload->>'state' not in ('verified','error') or payload->>'state' is null then raise sqlstate 'PT400' using message='Invalid verification state.'; end if;
   if c.kind='mcp' and (oauth.id is null or oauth.state<>'verified' or c.settings->>'oauth_id' is distinct from oauth.id::text or oauth.version is distinct from (payload->>'oauth_version')::integer) then raise sqlstate 'PT409' using message='Linked OAuth changed. Verify it and retest this connector.'; end if;
   update worktime.organization_connection_units set state=payload->>'state',checked_at=now(),error_code=payload->>'error_code',settings=settings||coalesce(payload->'discovery','{}'),is_primary=case when payload->>'state'='error' then false else is_primary end where id=c.id returning * into c;
  elsif operation in ('disable','enable') then
   if c.id is null or c.state='pending' then raise sqlstate 'PT409' using message='Complete registration or connector setup first.'; end if;
   if (operation='enable' and c.state<>'disabled') or (operation='disable' and c.state='disabled') then raise sqlstate 'PT409' using message='Unit state changed. Refresh settings.'; end if;
   update worktime.organization_connection_units set state=case when operation='disable' then 'disabled' else 'configured' end,is_primary=false,checked_at=null,error_code=null where id=c.id returning * into c;
  elsif operation='activate' then
   if c.kind<>'mcp' or c.state<>'verified' or oauth.id is null or oauth.state<>'verified' or c.settings->>'oauth_id' is distinct from oauth.id::text or oauth.version is distinct from (payload->>'oauth_version')::integer then raise sqlstate 'PT409' using message='Verify the matching OAuth and connector first.'; end if;
   update worktime.organization_connection_units set is_primary=true where id=c.id returning * into c;
  else raise sqlstate 'PT400' using message='Unknown setup operation.';
  end if;
 end if;
 update worktime.organization_connection_units set version=case when operation='begin_registration' then version else version+1 end,updated_by=actor_id,updated_at=now() where id=c.id returning * into c;
 -- A failed, disabled or re-enabled OAuth unit invalidates only its own connector.
 if c.kind='oauth' and c.state in ('error','disabled','configured') then
  update worktime.organization_connection_units set state=case when state='disabled' then state else 'configured' end,is_primary=false,version=version+1,checked_at=null,error_code=null,settings=settings-'tools'-'server_info',updated_by=actor_id,updated_at=now()
  where organization_id=target_organization and environment=deployment_environment and scope=c.scope and kind='mcp';
 end if;
 insert into worktime.integration_audit(organization_id,actor_id,environment,scope,action,version,error_code)
 values(target_organization,actor_id,deployment_environment,c.scope,operation||':'||c.kind||':'||c.id,c.version,c.error_code);
 return to_jsonb(c);
end; $$;
revoke all on worktime.organization_connection_units from public,anon,authenticated;
revoke execute on function public.worktime_connection_units(uuid,text,text,uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.worktime_connection_units(uuid,text,text,uuid,uuid,jsonb) to service_role;
commit;
