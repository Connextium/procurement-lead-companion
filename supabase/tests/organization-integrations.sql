begin;
insert into auth.users(id,email,email_confirmed_at) values
('40000000-0000-4000-8000-000000000001','owner@integrations.test',now()),
('40000000-0000-4000-8000-000000000002','other@integrations.test',now());
do $$
declare owner uuid:='40000000-0000-4000-8000-000000000001'; other_user uuid:='40000000-0000-4000-8000-000000000002'; org uuid; c jsonb;
begin
 assert not has_function_privilege('authenticated','public.worktime_integration_store(uuid,text,text,text,uuid,jsonb)','execute');
 assert not has_function_privilege('anon','public.worktime_integration_owner(uuid)','execute');
 assert not has_table_privilege('authenticated','worktime.organization_integrations','select');
 assert not has_table_privilege('authenticated','worktime.integration_audit','insert');
 execute 'set local role authenticated'; perform set_config('request.jwt.claim.sub',owner::text,true);
 org:=public.worktime_create_organization('Integration testing','INT-TEST');
 assert public.worktime_integration_owner(org)->>'id'=org::text;
 perform set_config('request.jwt.claim.sub',other_user::text,true);
 begin perform public.worktime_integration_owner(org);raise exception 'A non-owner accessed configuration';exception when sqlstate 'PT404' then null;end;
 execute 'set local role service_role';
 assert public.worktime_integration_store(org,'buyer','production') is null;
 begin
  perform public.worktime_integration_store(org,'buyer','production','save',other_user,'{}');raise exception 'A non-owner saved configuration';
 exception when sqlstate 'PT403' then null;end;
 c:=public.worktime_integration_store(org,'buyer','production','save',owner,'{"version":0,"api_origin":"https://api.example.com","mcp_endpoint":"https://api.example.com/mcp","client_id":"buyer-one","sealed_secret":"v1.sealed-credential-ciphertext-placeholder"}');
 assert c->>'version'='1';assert c->>'state'='configured';
 assert public.worktime_integration_store(org,'supplier','production') is null;
 assert public.worktime_integration_store(org,'buyer','staging') is null;
 begin
  perform public.worktime_integration_store(org,'buyer','production','disable',owner,'{"version":0}');raise exception 'Stale configuration was changed';
 exception when sqlstate 'PT409' then null;end;
 c:=public.worktime_integration_store(org,'buyer','production','check',owner,'{"version":1,"state":"oauth_verified","check_kind":"test_oauth"}');
 assert c->>'version'='2';assert c->>'state'='oauth_verified';
 c:=public.worktime_integration_store(org,'buyer','production','check',owner,'{"version":2,"state":"mcp_verified","check_kind":"test_mcp","tools":[{"name":"get_negotiation_result","approved":true}]}');
 assert c->>'state'='mcp_verified';
 c:=public.worktime_integration_store(org,'buyer','production','disable',owner,'{"version":3}');
 assert c->>'state'='disabled';assert c->>'version'='4';assert c->>'oauth_verified_at' is null;
 begin
  perform public.worktime_integration_store(org,'buyer','production','check',owner,'{"version":4,"state":"oauth_verified"}');raise exception 'Disabled configuration was tested';
 exception when sqlstate 'PT409' then null;end;
 execute 'reset role';
 assert (select count(*) from worktime.integration_audit where organization_id=org)=4;
end;$$;
rollback;
