-- Secrets are sealed by the gateway. Only its server-only service client can read ciphertext or mutate verification state.
create table worktime.organization_integrations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references worktime.organizations(id),
  provider text not null default 'negotiator' check(provider='negotiator'),
  environment text not null check(environment in ('production','staging')),
  scope text not null check(scope in ('buyer','supplier')),
  api_origin text not null check(length(api_origin) between 8 and 500),
  mcp_endpoint text not null check(length(mcp_endpoint) between 12 and 600),
  client_id text not null check(length(client_id) between 1 and 200),
  sealed_secret text not null check(length(sealed_secret) between 30 and 20000),
  version integer not null default 1,
  state text not null default 'configured' check(state in ('configured','oauth_verified','mcp_verified','disabled','error')),
  oauth_verified_at timestamptz, mcp_verified_at timestamptz, checked_at timestamptz,
  tools jsonb not null default '[]', server_info jsonb,
  error_code text, created_by uuid not null references auth.users(id), updated_by uuid not null references auth.users(id),
  updated_at timestamptz not null default now(),
  unique(organization_id,provider,environment,scope)
);
alter table worktime.organization_integrations enable row level security;
create table worktime.integration_audit (
  id uuid primary key default gen_random_uuid(), organization_id uuid not null references worktime.organizations(id),
  actor_id uuid not null references auth.users(id), environment text not null, scope text not null,
  action text not null, version integer not null, at timestamptz not null default now(), error_code text
);
alter table worktime.integration_audit enable row level security;

create function public.worktime_integration_owner(target_organization uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare a uuid := worktime.actor(); result jsonb;
begin
  select jsonb_build_object('id',o.id,'name',o.name,'code',o.code) into result
  from worktime.organizations o where o.id=target_organization and o.owner_id=a;
  if result is null then raise sqlstate 'PT404' using message='Organization integration settings are available to the owner only.'; end if;
  return result;
end; $$;
revoke execute on function public.worktime_integration_owner(uuid) from public,anon;
grant execute on function public.worktime_integration_owner(uuid) to authenticated;

create function public.worktime_integration_store(
 target_organization uuid, market_role text, deployment_environment text,
 operation text default 'read', actor_id uuid default null, payload jsonb default '{}'
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare c worktime.organization_integrations; expected integer := coalesce((payload->>'version')::integer,0); event_name text;
begin
 if market_role is null or market_role not in ('buyer','supplier') or deployment_environment is null or deployment_environment not in ('production','staging') then
   raise sqlstate 'PT400' using message='Select an environment and Buyer or Supplier role.';
 end if;
 if operation='read' then
   select x.* into c from worktime.organization_integrations x where x.organization_id=target_organization and x.scope=market_role and x.environment=deployment_environment;
   return case when c.id is null then null else to_jsonb(c) end;
 end if;
 if actor_id is null or not exists(select 1 from worktime.organizations o where o.id=target_organization and o.owner_id=actor_id) then
   raise sqlstate 'PT403' using message='Only the organization owner can change integration settings.';
 end if;
 -- Lock organization for first saves as well as replacements, preventing lost concurrent updates.
 perform 1 from worktime.organizations o where o.id=target_organization for update;
 select x.* into c from worktime.organization_integrations x where x.organization_id=target_organization and x.scope=market_role and x.environment=deployment_environment for update;
 if coalesce(c.version,0)<>expected then raise sqlstate 'PT409' using message='The connection changed. Refresh settings before saving or testing again.'; end if;
 if operation='save' then
   insert into worktime.organization_integrations(organization_id,environment,scope,api_origin,mcp_endpoint,client_id,sealed_secret,created_by,updated_by)
   values(target_organization,deployment_environment,market_role,payload->>'api_origin',payload->>'mcp_endpoint',payload->>'client_id',payload->>'sealed_secret',actor_id,actor_id)
   on conflict(organization_id,provider,environment,scope) do update set
     api_origin=excluded.api_origin,mcp_endpoint=excluded.mcp_endpoint,client_id=excluded.client_id,sealed_secret=excluded.sealed_secret,
     version=worktime.organization_integrations.version+1,state='configured',oauth_verified_at=null,mcp_verified_at=null,checked_at=null,tools='[]',server_info=null,error_code=null,updated_by=actor_id,updated_at=now()
   returning * into c;
   event_name:=case when expected=0 then 'created' else 'replaced' end;
 elsif operation='disable' then
   if c.id is null then raise sqlstate 'PT404' using message='Connection unavailable.'; end if;
   update worktime.organization_integrations set state='disabled',version=version+1,oauth_verified_at=null,mcp_verified_at=null,tools='[]',server_info=null,error_code=null,updated_by=actor_id,updated_at=now() where id=c.id returning * into c;
   event_name:='disabled';
 elsif operation='check' then
   if c.id is null or c.state='disabled' then raise sqlstate 'PT409' using message='Save the connection before testing it.'; end if;
   if payload->>'state' is null or payload->>'state' not in ('oauth_verified','mcp_verified','error') then raise sqlstate 'PT400' using message='Invalid connection check.'; end if;
   update worktime.organization_integrations set
     state=payload->>'state',version=version+1,checked_at=now(),
     oauth_verified_at=case when payload->>'state'='error' then null else now() end,
     mcp_verified_at=case when payload->>'state'='mcp_verified' then now() else null end,
     tools=coalesce(payload->'tools','[]'),server_info=payload->'server_info',error_code=payload->>'error_code',updated_by=actor_id,updated_at=now()
   where id=c.id returning * into c;
   event_name:=payload->>'check_kind';
 else raise sqlstate 'PT400' using message='Unknown connection operation.';
 end if;
 insert into worktime.integration_audit(organization_id,actor_id,environment,scope,action,version,error_code)
 values(target_organization,actor_id,deployment_environment,market_role,coalesce(event_name,operation),c.version,c.error_code);
 return to_jsonb(c);
end; $$;
revoke execute on function public.worktime_integration_store(uuid,text,text,text,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.worktime_integration_store(uuid,text,text,text,uuid,jsonb) to service_role;
