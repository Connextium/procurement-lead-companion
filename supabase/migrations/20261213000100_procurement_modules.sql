-- Workspace-owned product masters and event records. Trading links never grant workspace access.
create table worktime.products (
  id uuid primary key default gen_random_uuid(), workspace_id uuid not null references worktime.workspaces(id),
  code text not null check (length(btrim(code)) between 1 and 100), name text not null check (length(btrim(name)) between 1 and 160),
  created_at timestamptz not null default now(), unique(workspace_id, code)
);
create table worktime.specifications (
  id uuid primary key default gen_random_uuid(), product_id uuid not null references worktime.products(id),
  number integer not null check(number > 0), specification text not null check(length(btrim(specification)) between 1 and 10000),
  reason text not null check(length(btrim(reason)) between 1 and 1000), status text not null default 'draft' check(status in ('draft','approved','withdrawn')),
  created_by uuid not null references auth.users(id), created_at timestamptz not null default now(), approved_at timestamptz, approved_by uuid references auth.users(id),
  unique(product_id, number)
);
create table worktime.trading_links (
  id uuid primary key default gen_random_uuid(), source_workspace uuid not null references worktime.workspaces(id),
  target_workspace uuid references worktime.workspaces(id), name text not null check(length(btrim(name)) between 1 and 160),
  email text not null check(length(email) between 3 and 254 and position('@' in email)>1),
  status text not null default 'pending' check(status in ('pending','active','declined','revoked','suspended')),
  delivery_status text not null default 'not_configured' check(delivery_status in ('not_configured','sent','failed')),
  created_by uuid not null references auth.users(id), created_at timestamptz not null default now(), expires_at timestamptz not null default now()+interval '14 days',
  decided_at timestamptz, check(source_workspace is distinct from target_workspace)
);
create unique index trading_pending_email on worktime.trading_links(source_workspace, lower(email)) where status='pending';
create index trading_target_idx on worktime.trading_links(target_workspace);
create table worktime.sourcing_events (
  id uuid primary key default gen_random_uuid(), workspace_id uuid not null references worktime.workspaces(id),
  title text not null check(length(btrim(title)) between 1 and 160), requirements text not null check(length(btrim(requirements)) between 1 and 10000),
  revision integer not null default 1, lines jsonb not null, relationship_ids uuid[] not null,
  status text not null default 'open' check(status in ('open','closed')), closure_reason text,
  created_by uuid not null references auth.users(id), created_at timestamptz not null default now(), history jsonb not null default '[]'
);
create table worktime.sourcing_sessions (
  id uuid primary key, event_id uuid not null references worktime.sourcing_events(id), relationship_id uuid not null references worktime.trading_links(id),
  requisition_id text, parent_requisition_id text, status text not null default 'reserved' check(status in ('reserved','linked','uncertain')),
  created_at timestamptz not null default now(), unique(event_id,requisition_id)
);
create index sourcing_event_workspace_idx on worktime.sourcing_events(workspace_id);
alter table worktime.products enable row level security;
alter table worktime.specifications enable row level security;
alter table worktime.trading_links enable row level security;
alter table worktime.sourcing_events enable row level security;
alter table worktime.sourcing_sessions enable row level security;

create function worktime.procurement_workspace(target uuid, manage boolean default false)
returns worktime.workspaces language plpgsql set search_path = '' as $$
declare w worktime.workspaces; a uuid := worktime.actor();
begin
  select s.* into w from worktime.workspaces s where s.id=target and exists(select 1 from worktime.visible_workspaces(a) v where v.id=s.id);
  if not found then raise sqlstate 'PT404' using message='Workspace unavailable.'; end if;
  if manage and not exists(select 1 from worktime.visible_workspaces(a) v where v.id=w.id and v.can_manage) then
    raise sqlstate 'PT403' using message='The workspace owner must manage trading relationships.';
  end if;
  return w;
end; $$;

create function worktime.trading_counterparty(link_id uuid, target uuid)
returns uuid language plpgsql set search_path = '' as $$
declare result uuid;
begin
  select w.organization_id into result from worktime.trading_links r
  join worktime.workspaces w on w.id=case when r.source_workspace=target then r.target_workspace else r.source_workspace end
  where r.id=link_id and target in (r.source_workspace,r.target_workspace) and r.status='active';
  if result is null then raise sqlstate 'PT409' using message='Choose an accepted, active trading relationship.'; end if;
  return result;
end; $$;

create function public.worktime_procurement_read(workspace_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare w worktime.workspaces := worktime.procurement_workspace(workspace_id); actor_email text;
begin
  select lower(u.email) into actor_email from auth.users u where u.id=worktime.actor() and u.email_confirmed_at is not null;
  return jsonb_build_object(
    'products',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'code',p.code,'name',p.name,'revisions',coalesce((select jsonb_agg(jsonb_build_object('id',s.id,'number',s.number,'specification',s.specification,'reason',s.reason,'status',s.status,'created_at',s.created_at,'approved_at',s.approved_at) order by s.number desc) from worktime.specifications s where s.product_id=p.id),'[]')) order by p.code) from worktime.products p where p.workspace_id=w.id),'[]'),
    'relationships',coalesce((select jsonb_agg(jsonb_build_object(
      'id',r.id,'name',case when r.source_workspace=w.id then coalesce(t.name,r.name) else source_org.name end,
      'email',case when r.source_workspace=w.id then r.email else '' end,
      'status',case when r.status='pending' and r.expires_at<now() then 'expired' else r.status end,
      'direction',case when r.source_workspace=w.id then 'outgoing' else 'incoming' end,
      'counterparty_org_id',case when r.source_workspace=w.id then t.id else source_org.id end,
      'created_at',r.created_at,'expires_at',r.expires_at,'delivery_status',r.delivery_status
    ) order by r.created_at desc)
    from worktime.trading_links r join worktime.workspaces source_w on source_w.id=r.source_workspace
    join worktime.organizations source_org on source_org.id=source_w.organization_id
    left join worktime.workspaces target_w on target_w.id=r.target_workspace left join worktime.organizations t on t.id=target_w.organization_id
    where r.source_workspace=w.id or r.target_workspace=w.id or
      (r.status='pending' and r.expires_at>now() and lower(r.email)=actor_email and w.scope<>source_w.scope and w.organization_id is not null and w.organization_id<>source_w.organization_id)),'[]'),
    'events',coalesce((select jsonb_agg(jsonb_build_object('id',e.id,'title',e.title,'requirements',e.requirements,'revision',e.revision,'status',e.status,'lines',e.lines,'relationship_ids',e.relationship_ids,'created_at',e.created_at,'closure_reason',e.closure_reason,'history',e.history,
      'sessions',coalesce((select jsonb_agg(jsonb_build_object('id',s.id,'requisition_id',s.requisition_id,'relationship_id',s.relationship_id,'status',s.status,'parent_requisition_id',s.parent_requisition_id,'created_at',s.created_at) order by s.created_at) from worktime.sourcing_sessions s where s.event_id=e.id),'[]')) order by e.created_at desc) from worktime.sourcing_events e where e.workspace_id=w.id),'[]')
  );
end; $$;

create function public.worktime_procurement_command(workspace_id uuid, command jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  w worktime.workspaces := worktime.procurement_workspace(workspace_id);
  a uuid := worktime.actor(); op text := command->>'type'; new_id uuid; p worktime.products; s worktime.specifications; r worktime.trading_links;
  source_w worktime.workspaces; e worktime.sourcing_events; line jsonb; snapshots jsonb := '[]'; rel uuid; rels uuid[]; actor_email text;
begin
  -- Serialize workspace commands, including concurrent revision allocation and event closure.
  perform 1 from worktime.workspaces ws where ws.id=w.id for update;
  if op='product.create' then
    if exists(select 1 from worktime.products p0 where p0.workspace_id=w.id and lower(p0.code)=lower(btrim(command->>'code'))) then raise sqlstate 'PT409' using message='This product code already exists.'; end if;
    insert into worktime.products(workspace_id,code,name) values(w.id,btrim(command->>'code'),btrim(command->>'name')) returning id into new_id;
    insert into worktime.specifications(product_id,number,specification,reason,created_by) values(new_id,1,btrim(command->>'specification'),btrim(command->>'reason'),a);
  elsif op in ('product.revise','product.approve','product.withdraw') then
    select p0.* into p from worktime.products p0 where p0.id=(command->>'product_id')::uuid and p0.workspace_id=w.id for update;
    if not found then raise sqlstate 'PT404' using message='Product unavailable.'; end if;
    if op='product.revise' then
      insert into worktime.specifications(product_id,number,specification,reason,created_by)
      select p.id,coalesce(max(s0.number),0)+1,btrim(command->>'specification'),btrim(command->>'reason'),a from worktime.specifications s0 where s0.product_id=p.id returning id into new_id;
    else
      select s0.* into s from worktime.specifications s0 where s0.id=(command->>'revision_id')::uuid and s0.product_id=p.id for update;
      if not found then raise sqlstate 'PT404' using message='Specification revision unavailable.'; end if;
      if (op='product.approve' and s.status<>'draft') or (op='product.withdraw' and s.status<>'approved') then raise sqlstate 'PT409' using message='This revision cannot make that transition.'; end if;
      update worktime.specifications set status=case when op='product.approve' then 'approved' else 'withdrawn' end,approved_at=case when op='product.approve' then now() else approved_at end, approved_by=case when op='product.approve' then a else approved_by end where id=s.id;
      new_id:=s.id;
    end if;
  elsif op='relationship.invite' then
    perform worktime.procurement_workspace(w.id,true);
    if w.organization_id is null then raise sqlstate 'PT409' using message='Attach this workspace to an organization before inviting a trading partner.'; end if;
    if length(btrim(command->>'email')) not between 3 and 254 or position('@' in command->>'email')<2 then raise sqlstate 'PT400' using message='Enter a valid email.'; end if;
    update worktime.trading_links set status='revoked' where source_workspace=w.id and lower(email)=lower(btrim(command->>'email')) and status='pending' and expires_at<now();
    if exists(select 1 from worktime.trading_links r0 where r0.source_workspace=w.id and lower(r0.email)=lower(btrim(command->>'email')) and r0.status in ('pending','active')) then raise sqlstate 'PT409' using message='An invitation or active relationship already exists for this email.'; end if;
    insert into worktime.trading_links(source_workspace,name,email,created_by) values(w.id,btrim(command->>'name'),lower(btrim(command->>'email')),a) returning id into new_id;
  elsif op in ('relationship.accept','relationship.decline','relationship.revoke','relationship.suspend') then
    perform worktime.procurement_workspace(w.id,true);
    select r0.* into r from worktime.trading_links r0 where r0.id=(command->>'invitation_id')::uuid for update;
    if not found then raise sqlstate 'PT404' using message='Invitation unavailable.'; end if;
    if op in ('relationship.accept','relationship.decline') then
      select lower(u.email) into actor_email from auth.users u where u.id=a and u.email_confirmed_at is not null;
      select ws.* into source_w from worktime.workspaces ws where ws.id=r.source_workspace;
      if actor_email is null or lower(r.email)<>actor_email or w.organization_id is null or w.organization_id=source_w.organization_id or w.scope=source_w.scope then raise sqlstate 'PT404' using message='This invitation is not available to this account and workspace.'; end if;
      if r.status<>'pending' or r.expires_at<now() then raise sqlstate 'PT409' using message='This invitation is no longer pending.'; end if;
      update worktime.trading_links set target_workspace=w.id,status=case when op='relationship.accept' then 'active' else 'declined' end,decided_at=now() where id=r.id;
    else
      if w.id not in (r.source_workspace,coalesce(r.target_workspace,r.source_workspace)) then raise sqlstate 'PT404' using message='Relationship unavailable.'; end if;
      if (op='relationship.revoke' and (r.source_workspace<>w.id or r.status<>'pending')) or (op='relationship.suspend' and r.status<>'active') then raise sqlstate 'PT409' using message='This relationship cannot make that transition.'; end if;
      update worktime.trading_links set status=case when op='relationship.revoke' then 'revoked' else 'suspended' end,decided_at=now() where id=r.id;
    end if;
    new_id:=r.id;
  elsif op='event.create' then
    if w.scope<>'buyer' or w.organization_id is null then raise sqlstate 'PT403' using message='Create sourcing events in a Buyer organization workspace.'; end if;
    if coalesce(jsonb_typeof(command->'lines'),'null')<>'array' or coalesce(jsonb_array_length(command->'lines'),0) not between 1 and 50 or coalesce(jsonb_typeof(command->'relationship_ids'),'null')<>'array' or coalesce(jsonb_array_length(command->'relationship_ids'),0) not between 1 and 50 then raise sqlstate 'PT400' using message='Select products and at least one supplier.'; end if;
    for line in select value from jsonb_array_elements(command->'lines') loop
      select p0.* into p from worktime.products p0 where p0.id=(line->>'product_id')::uuid and p0.workspace_id=w.id;
      select s0.* into s from worktime.specifications s0 where s0.id=(line->>'revision_id')::uuid and s0.product_id=p.id and s0.status='approved';
      if p.id is null or s.id is null then raise sqlstate 'PT409' using message='Every line needs an approved specification in this workspace.'; end if;
      if coalesce(jsonb_typeof(line->'quantity'),'null')<>'number' or (line->>'quantity')::numeric<=0 or (line->>'quantity')::numeric>1e12 or coalesce(length(btrim(line->>'unit')),0) not between 1 and 40 then raise sqlstate 'PT400' using message='Enter a positive quantity and unit.'; end if;
      snapshots:=snapshots||jsonb_build_array(jsonb_build_object('product_id',p.id,'revision_id',s.id,'code',p.code,'name',p.name,'revision',s.number,'specification',s.specification,'quantity',(line->>'quantity')::numeric,'unit',btrim(line->>'unit')));
    end loop;
    select array_agg(distinct value::uuid) into rels from jsonb_array_elements_text(command->'relationship_ids');
    foreach rel in array rels loop perform worktime.trading_counterparty(rel,w.id); end loop;
    if length(snapshots::text)+length(command->>'requirements')>24000 then raise sqlstate 'PT400' using message='The combined sourcing brief is too long. Use fewer lines or shorter specifications.'; end if;
    insert into worktime.sourcing_events(workspace_id,title,requirements,lines,relationship_ids,created_by,history)
    values(w.id,btrim(command->>'title'),btrim(command->>'requirements'),snapshots,rels,a,jsonb_build_array(jsonb_build_object('action','created','reason','Specification revisions captured','at',now()))) returning id into new_id;
  elsif op in ('event.close','event.reopen') then
    select e0.* into e from worktime.sourcing_events e0 where e0.id=(command->>'event_id')::uuid and e0.workspace_id=w.id for update;
    if not found then raise sqlstate 'PT404' using message='Sourcing event unavailable.'; end if;
    if coalesce(length(btrim(command->>'reason')),0) not between 1 and 2000 then raise sqlstate 'PT400' using message='Enter a decision reason.'; end if;
    if (op='event.close' and e.status<>'open') or (op='event.reopen' and e.status<>'closed') then raise sqlstate 'PT409' using message='The event has already changed. Refresh its record.'; end if;
    if exists(select 1 from worktime.sourcing_sessions ss where ss.event_id=e.id and ss.status in ('reserved','uncertain')) then raise sqlstate 'PT409' using message='Resolve the pending negotiation start before closing or reopening the event.'; end if;
    update worktime.sourcing_events set status=case when op='event.close' then 'closed' else 'open' end,closure_reason=case when op='event.close' then btrim(command->>'reason') else null end,
      history=history||jsonb_build_array(jsonb_build_object('action',op,'reason',btrim(command->>'reason'),'at',now(),'actor',a)) where id=e.id;
    new_id:=e.id;
  else raise sqlstate 'PT400' using message='Unknown procurement action.';
  end if;
  return jsonb_build_object('id',new_id);
end; $$;

create function public.worktime_procurement_delivery(workspace_id uuid, invitation_id uuid, delivery text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform worktime.procurement_workspace(workspace_id,true);
  if delivery is null or delivery not in ('sent','failed','not_configured') then raise sqlstate 'PT400' using message='Invalid delivery status.'; end if;
  update worktime.trading_links set delivery_status=delivery where id=invitation_id and source_workspace=workspace_id;
end; $$;

create function public.worktime_procurement_reserve(workspace_id uuid,event_id uuid,relationship_id uuid,request_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare w worktime.workspaces := worktime.procurement_workspace(workspace_id); e worktime.sourcing_events; s worktime.sourcing_sessions; supplier uuid; brief text;
begin
  select e0.* into e from worktime.sourcing_events e0 where e0.id=event_id and e0.workspace_id=w.id for update;
  if not found then raise sqlstate 'PT404' using message='Event unavailable.'; end if;
  select s0.* into s from worktime.sourcing_sessions s0 where s0.id=request_id;
  if found then
    if s.event_id<>e.id or s.relationship_id<>worktime_procurement_reserve.relationship_id then raise sqlstate 'PT409' using message='Start request belongs to another negotiation.'; end if;
    return jsonb_build_object('created',false,'requisition_id',s.requisition_id);
  end if;
  if e.status<>'open' or w.scope<>'buyer' or not relationship_id=any(e.relationship_ids) then raise sqlstate 'PT409' using message='Use an open event and a selected supplier.'; end if;
  supplier:=worktime.trading_counterparty(relationship_id,w.id);
  if exists(select 1 from worktime.sourcing_sessions ss where ss.event_id=e.id and ss.relationship_id=worktime_procurement_reserve.relationship_id) then raise sqlstate 'PT409' using message='This supplier already has a session. Re-negotiate from its existing outcome, or resolve its pending start.'; end if;
  insert into worktime.sourcing_sessions(id,event_id,relationship_id) values(request_id,e.id,relationship_id);
  select 'Sourcing event: '||e.title||E'\nRequirements: '||e.requirements||E'\n\n'||string_agg((l.value->>'code')||' / Rev '||(l.value->>'revision')||' / '||(l.value->>'quantity')||' '||(l.value->>'unit')||E'\n'||(l.value->>'specification'),E'\n\n') into brief from jsonb_array_elements(e.lines) l;
  return jsonb_build_object('created',true,'supplier_org_id',supplier,'shared_brief',brief);
end; $$;

create function public.worktime_procurement_link(workspace_id uuid,request_id uuid,requisition_id text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform worktime.procurement_workspace(workspace_id);
  if requisition_id is null or requisition_id !~ '^[a-zA-Z0-9_-]{1,160}$' then raise sqlstate 'PT400' using message='Invalid negotiation identifier.'; end if;
  update worktime.sourcing_sessions s set requisition_id=worktime_procurement_link.requisition_id,status='linked'
  from worktime.sourcing_events e where s.id=request_id and s.event_id=e.id and e.workspace_id=worktime_procurement_link.workspace_id and (s.requisition_id is null or s.requisition_id=worktime_procurement_link.requisition_id);
  if not found then raise sqlstate 'PT404' using message='Session unavailable.'; end if;
end; $$;
create function public.worktime_procurement_uncertain(workspace_id uuid,request_id uuid,known_requisition_id text default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform worktime.procurement_workspace(workspace_id);
  update worktime.sourcing_sessions s set status='uncertain',requisition_id=coalesce(s.requisition_id,known_requisition_id)
  from worktime.sourcing_events e where s.id=request_id and s.event_id=e.id and e.workspace_id=worktime_procurement_uncertain.workspace_id and s.status='reserved';
end; $$;
create function public.worktime_procurement_successor(workspace_id uuid,previous_id text,next_id text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare s worktime.sourcing_sessions; e worktime.sourcing_events;
begin
  perform worktime.procurement_workspace(workspace_id);
  select ss.* into s from worktime.sourcing_sessions ss join worktime.sourcing_events ee on ee.id=ss.event_id
  join worktime.trading_links r on r.id=ss.relationship_id
  where ss.requisition_id=previous_id and (ee.workspace_id=worktime_procurement_successor.workspace_id or (
    worktime_procurement_successor.workspace_id in (r.source_workspace,r.target_workspace)
    and ee.workspace_id in (r.source_workspace,r.target_workspace)
  ));
  if not found then return; end if;
  select ee.* into e from worktime.sourcing_events ee where ee.id=s.event_id for update;
  -- Completion may race an administrative closure; preserve a known successful successor.
  if e.status<>'open' and next_id is null then raise sqlstate 'PT409' using message='Reopen the sourcing event before re-negotiating.'; end if;
  if next_id is not null then
    insert into worktime.sourcing_sessions(id,event_id,relationship_id,requisition_id,parent_requisition_id,status)
    values(gen_random_uuid(),e.id,s.relationship_id,next_id,previous_id,'linked') on conflict(event_id,requisition_id) do nothing;
  end if;
end; $$;

revoke execute on function public.worktime_procurement_read(uuid),public.worktime_procurement_command(uuid,jsonb),public.worktime_procurement_delivery(uuid,uuid,text),public.worktime_procurement_reserve(uuid,uuid,uuid,uuid),public.worktime_procurement_link(uuid,uuid,text),public.worktime_procurement_uncertain(uuid,uuid,text),public.worktime_procurement_successor(uuid,text,text) from public,anon;
grant execute on function public.worktime_procurement_read(uuid),public.worktime_procurement_command(uuid,jsonb),public.worktime_procurement_delivery(uuid,uuid,text),public.worktime_procurement_reserve(uuid,uuid,uuid,uuid),public.worktime_procurement_link(uuid,uuid,text),public.worktime_procurement_uncertain(uuid,uuid,text),public.worktime_procurement_successor(uuid,text,text) to authenticated;
