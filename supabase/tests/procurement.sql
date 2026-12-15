begin;
insert into auth.users(id,email,email_confirmed_at) values
('20000000-0000-4000-8000-000000000001','buyer@procurement.test',now()),
('20000000-0000-4000-8000-000000000002','supplier@procurement.test',now()),
('20000000-0000-4000-8000-000000000003','outsider@procurement.test',now()),
('20000000-0000-4000-8000-000000000004','colleague@procurement.test',now());
do $$
declare
 buyer uuid:='20000000-0000-4000-8000-000000000001'; supplier uuid:='20000000-0000-4000-8000-000000000002'; outsider uuid:='20000000-0000-4000-8000-000000000003';
 colleague uuid:='20000000-0000-4000-8000-000000000004';
 buyer_org uuid; supplier_org uuid; bw uuid; sw uuid; second_sw uuid; wrong_role uuid; personal uuid; outsider_org uuid; outsider_workspace uuid;
 product uuid; revision uuid; rev2 uuid; link uuid; other_link uuid; event uuid; request_id uuid:=gen_random_uuid(); next_request uuid:=gen_random_uuid();
 snapshot jsonb; command jsonb; reservation jsonb; supplier_event jsonb;
begin
 assert not has_function_privilege('anon','public.worktime_procurement_read(uuid)','execute');
 assert not has_table_privilege('authenticated','worktime.products','select');
 assert not has_table_privilege('authenticated','worktime.sourcing_events','select');
 assert not has_table_privilege('authenticated','worktime.sourcing_sessions','select');
 execute 'set local role authenticated';
 perform set_config('request.jwt.claim.sub',buyer::text,true);
 buyer_org:=public.worktime_create_organization('Buyer testing','BUYER-TEST');
 bw:=public.worktime_create_workspace('Buyer','buyer',buyer_org);
 personal:=public.worktime_create_workspace('Personal','buyer');
 product:=(public.worktime_procurement_command(bw,'{"type":"product.create","code":"SENSOR-100","name":"Temperature sensor","specification":"IP65 enclosure","reason":"Initial requirement"}')->>'id')::uuid;
 revision:=(public.worktime_procurement_read(bw)->'products'->0->'revisions'->0->>'id')::uuid;
 assert public.worktime_procurement_read(bw)->'products'->0->'revisions'->0->>'status'='draft';
 perform public.worktime_procurement_command(bw,jsonb_build_object('type','product.approve','product_id',product,'revision_id',revision));
 link:=(public.worktime_procurement_command(bw,'{"type":"relationship.invite","name":"Supplier testing","email":"supplier@procurement.test"}')->>'id')::uuid;
 begin
  perform public.worktime_procurement_command(personal,'{"type":"relationship.invite","name":"Supplier","email":"supplier@procurement.test"}');
  raise exception 'Personal workspace sent a trading invitation';
 exception when sqlstate 'PT409' then null; end;
 perform set_config('request.jwt.claim.sub',supplier::text,true);
 supplier_org:=public.worktime_create_organization('Supplier testing','SUPPLIER-TEST');
 sw:=public.worktime_create_workspace('Supply','supplier',supplier_org);
 second_sw:=public.worktime_create_workspace('Other Supplier workspace','supplier',supplier_org);
 wrong_role:=public.worktime_create_workspace('Buy','buyer',supplier_org);
 perform set_config('request.jwt.claim.sub',colleague::text,true);
 perform public.worktime_request_organization_access(supplier_org);
 perform set_config('request.jwt.claim.sub',supplier::text,true);
 perform public.worktime_decide_organization_access(supplier_org,colleague,'approved',array[second_sw]);
 begin
  perform public.worktime_procurement_read(bw); raise exception 'Supplier read buyer workspace';
 exception when sqlstate 'PT404' then null; end;
 begin
  perform public.worktime_procurement_command(wrong_role,jsonb_build_object('type','relationship.accept','invitation_id',link));raise exception 'Buyer accepted buyer invitation';
 exception when sqlstate 'PT404' then null;end;
 assert jsonb_array_length(public.worktime_procurement_read(sw)->'relationships')=1;
 perform set_config('request.jwt.claim.sub',outsider::text,true);
 outsider_org:=public.worktime_create_organization('Other supplier','OUTSIDER-TEST');
 outsider_workspace:=public.worktime_create_workspace('Other supply','supplier',outsider_org);
 assert jsonb_array_length(public.worktime_procurement_read(outsider_workspace)->'relationships')=0;
 begin
  perform public.worktime_procurement_command(outsider_workspace,jsonb_build_object('type','relationship.accept','invitation_id',link));raise exception 'Wrong verified email accepted invitation';
 exception when sqlstate 'PT404' then null;end;
 begin
  perform public.worktime_procurement_command(sw,jsonb_build_object('type','relationship.accept','invitation_id',link));raise exception 'Outsider accepted invitation';
 exception when sqlstate 'PT404' then null;end;
 perform set_config('request.jwt.claim.sub',supplier::text,true);
 perform public.worktime_procurement_command(sw,jsonb_build_object('type','relationship.accept','invitation_id',link));
 assert public.worktime_workspace(bw) is null; -- Trading link grants no membership.
 assert jsonb_array_length(public.worktime_procurement_read(sw)->'products')=0;
 assert public.worktime_procurement_read(sw)->'relationships'->0->>'status'='active';
 begin
  perform public.worktime_procurement_command(sw,jsonb_build_object('type','event.create','title','Supplier cannot create','requirements','Delivery','lines',jsonb_build_array(jsonb_build_object('product_id',product,'revision_id',revision,'quantity',100,'unit','units')),'relationship_ids',jsonb_build_array(link)));raise exception 'Supplier created buyer event';
 exception when sqlstate 'PT403' then null;end;
 perform set_config('request.jwt.claim.sub',outsider::text,true);
 other_link:=(public.worktime_procurement_command(outsider_workspace,'{"type":"relationship.invite","name":"Buyer testing","email":"buyer@procurement.test"}')->>'id')::uuid;
 perform set_config('request.jwt.claim.sub',buyer::text,true);
 perform public.worktime_procurement_command(bw,jsonb_build_object('type','relationship.accept','invitation_id',other_link));
 command:=jsonb_build_object('type','event.create','title','January sensors','requirements','Deliver 100 units in January, Vancouver','lines',jsonb_build_array(jsonb_build_object('product_id',product,'revision_id',revision,'quantity',100,'unit','units')),'relationship_ids',jsonb_build_array(link,other_link));
 event:=(public.worktime_procurement_command(bw,command)->>'id')::uuid;
 snapshot:=public.worktime_procurement_read(bw)->'events'->0->'lines';
 perform set_config('request.jwt.claim.sub',supplier::text,true);
 assert public.worktime_procurement_read(wrong_role)->'events' = '[]'::jsonb;
 supplier_event:=public.worktime_procurement_read(sw)->'events'->0;
 assert supplier_event->>'id'=event::text;
 assert supplier_event->>'requirements'=command->>'requirements';
 assert supplier_event->'lines'->0=(snapshot->0)-'product_id'-'revision_id';
 assert supplier_event->'relationship_ids'=jsonb_build_array(link);
 assert supplier_event->'sessions'='[]'::jsonb;
 begin
  perform public.worktime_procurement_command(sw,jsonb_build_object('type','event.close','event_id',event,'reason','Outside workspace'));
  raise exception 'Supplier closed a shared event';
 exception when sqlstate 'PT404' then null;end;
 perform set_config('request.jwt.claim.sub',colleague::text,true);
 assert public.worktime_workspace(sw) is null;
 assert public.worktime_workspace(bw) is null;
 begin perform public.worktime_procurement_read(sw);raise exception 'Colleague read an ungranted workspace';exception when sqlstate 'PT404' then null;end;
 assert public.worktime_procurement_read(second_sw)->'relationships' = '[]'::jsonb;
 assert public.worktime_procurement_read(second_sw)->'events'->0 = supplier_event;
 assert supplier_event->>'buyer_organization_name'='Buyer testing';
 perform set_config('request.jwt.claim.sub',buyer::text,true);
 rev2:=(public.worktime_procurement_command(bw,jsonb_build_object('type','product.revise','product_id',product,'specification','IP67 enclosure','reason','Improved water protection'))->>'id')::uuid;
 begin
  perform public.worktime_procurement_command(bw,jsonb_set(command,'{lines,0,revision_id}',to_jsonb(rev2)));raise exception 'Draft used in event';
 exception when sqlstate 'PT409' then null;end;
 perform public.worktime_procurement_command(bw,jsonb_build_object('type','product.approve','product_id',product,'revision_id',rev2));
 assert public.worktime_procurement_read(bw)->'events'->0->'lines'=snapshot;
 perform public.worktime_procurement_command(bw,jsonb_build_object('type','product.withdraw','product_id',product,'revision_id',revision));
 begin perform public.worktime_procurement_command(bw,command);raise exception 'Withdrawn revision used in new event';exception when sqlstate 'PT409' then null;end;
 assert public.worktime_procurement_read(bw)->'events'->0->'lines'=snapshot;
 reservation:=public.worktime_procurement_reserve(bw,event,link,request_id);
 assert reservation->>'created'='true';
 assert reservation->>'supplier_org_id'=supplier_org::text;
 assert position('IP65 enclosure' in reservation->>'shared_brief')>0;
 assert position('January' in reservation->>'shared_brief')>0;
 assert public.worktime_procurement_reserve(bw,event,link,request_id)->>'created'='false';
 begin perform public.worktime_procurement_reserve(bw,event,link,next_request);raise exception 'Duplicate supplier start';exception when sqlstate 'PT409' then null;end;
 begin perform public.worktime_procurement_command(bw,jsonb_build_object('type','event.close','event_id',event,'reason','Closed'));raise exception 'Closed event during reservation';exception when sqlstate 'PT409' then null;end;
 perform public.worktime_procurement_reserve(bw,event,other_link,next_request);
 perform public.worktime_procurement_link(bw,next_request,'other-negotiation');
 perform public.worktime_procurement_uncertain(bw,request_id,'negotiation-1');
 perform set_config('request.jwt.claim.sub',supplier::text,true);
 assert public.worktime_procurement_read(sw)->'events'->0->'sessions'='[]'::jsonb;
 perform set_config('request.jwt.claim.sub',buyer::text,true);
 perform public.worktime_procurement_link(bw,request_id,'negotiation-1');
 perform set_config('request.jwt.claim.sub',colleague::text,true);
 perform public.worktime_procurement_successor(second_sw,'negotiation-1','negotiation-2');
 perform set_config('request.jwt.claim.sub',supplier::text,true);
 assert public.worktime_workspace(bw) is null;
 supplier_event:=public.worktime_procurement_read(sw)->'events'->0;
 assert jsonb_array_length(supplier_event->'sessions')=2;
 assert supplier_event->'sessions' @> '[{"requisition_id":"negotiation-1"},{"requisition_id":"negotiation-2","parent_requisition_id":"negotiation-1"}]'::jsonb;
 perform set_config('request.jwt.claim.sub',outsider::text,true);
 perform public.worktime_procurement_successor(outsider_workspace,'negotiation-1','other-successor');
 supplier_event:=public.worktime_procurement_read(outsider_workspace)->'events'->0;
 assert supplier_event->>'id'=event::text;
 assert supplier_event->'relationship_ids'=jsonb_build_array(other_link);
 assert jsonb_array_length(supplier_event->'sessions')=1;
 assert supplier_event->'sessions'->0->>'requisition_id'='other-negotiation';
 perform set_config('request.jwt.claim.sub',buyer::text,true);
 assert jsonb_array_length(public.worktime_procurement_read(bw)->'events'->0->'sessions')=3;
 perform public.worktime_procurement_command(bw,jsonb_build_object('type','event.close','event_id',event,'reason','Award review complete'));
 perform set_config('request.jwt.claim.sub',supplier::text,true);
 supplier_event:=public.worktime_procurement_read(sw)->'events'->0;
 assert supplier_event->>'status'='closed';
 assert supplier_event->>'closure_reason' is null;
 assert supplier_event->'history'='[]'::jsonb;
 perform set_config('request.jwt.claim.sub',colleague::text,true);
 begin perform public.worktime_procurement_successor(second_sw,'negotiation-2');raise exception 'Closed event re-negotiated from another Supplier workspace';exception when sqlstate 'PT409' then null;end;
 perform set_config('request.jwt.claim.sub',buyer::text,true);
 begin perform public.worktime_procurement_successor(bw,'negotiation-2');raise exception 'Closed event re-negotiated';exception when sqlstate 'PT409' then null;end;
 perform public.worktime_procurement_command(bw,jsonb_build_object('type','event.reopen','event_id',event,'reason','Revisit delivery schedule'));
 assert jsonb_array_length(public.worktime_procurement_read(bw)->'events'->0->'history')=3;
 perform set_config('request.jwt.claim.sub',supplier::text,true);
 perform public.worktime_procurement_command(sw,jsonb_build_object('type','relationship.suspend','invitation_id',link));
 perform set_config('request.jwt.claim.sub',buyer::text,true);
 begin perform public.worktime_procurement_reserve(bw,event,link,gen_random_uuid());raise exception 'Suspended relationship started';exception when sqlstate 'PT409' then null;end;
 perform public.worktime_procurement_command(bw,jsonb_set(
   jsonb_set(command,'{lines,0,revision_id}',to_jsonb(rev2)), '{relationship_ids}',jsonb_build_array(other_link)
 ));
 perform set_config('request.jwt.claim.sub',supplier::text,true);
 assert jsonb_array_length(public.worktime_procurement_read(sw)->'events')=1;
 supplier_event:=public.worktime_procurement_read(sw)->'events'->0;
 assert supplier_event->>'id'=event::text;
 assert jsonb_array_length(supplier_event->'sessions')=2;
 perform set_config('request.jwt.claim.sub',colleague::text,true);
 assert public.worktime_procurement_read(second_sw)->'events'->0 = supplier_event;
end;$$;
rollback;
