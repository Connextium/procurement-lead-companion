-- One discoverable, revision-protected current snapshot per user and workspace.
begin;
create table wc_persistence.ui_heads (
  workspace_id uuid not null references worktime.workspaces(id) on delete cascade,
  actor_id uuid not null references auth.users(id) on delete cascade,
  organization_id uuid references worktime.organizations(id),
  scope text not null check(scope in ('buyer','supplier')),
  record_id uuid not null,
  primary key(workspace_id,actor_id)
);
alter table wc_persistence.ui_heads enable row level security;
revoke all on wc_persistence.ui_heads from public,anon,authenticated,service_role;

create function wc_persistence.ui_head(target_workspace uuid) returns jsonb
language plpgsql set search_path='' as $$
declare c jsonb:=wc_persistence.lock_context(target_workspace);
  h wc_persistence.ui_heads; r wc_persistence.records; selected_record uuid;
begin
  select * into h from wc_persistence.ui_heads where workspace_id=target_workspace and actor_id=(c->>'actor_id')::uuid for share;
  if found and (h.organization_id is distinct from (c->>'organization_id')::uuid or h.scope<>c->>'scope') then
    raise sqlstate 'PT409' using message='Workspace scope changed.';
  end if;
  selected_record:=coalesce(h.record_id,target_workspace);
  select * into r from wc_persistence.records where workspace_id=target_workspace and slot=c->>'actor_id' and record_id=selected_record for share;
  if found and (r.organization_id is distinct from (c->>'organization_id')::uuid or r.scope<>c->>'scope') then
    raise sqlstate 'PT409' using message='Workspace scope changed.';
  end if;
  return jsonb_build_object('record_id',selected_record,'revision',coalesce(r.revision,0),
    'status',case when r.deleted_at is not null then 'deleted' when r.expires_at<=now() then 'expired' else 'active' end,'expires_at',r.expires_at);
end; $$;

create function public.wc_persistence_ui_ready() returns jsonb
language plpgsql security definer set search_path='' as $$
begin perform worktime.actor(); return jsonb_build_object('version',1); end; $$;
create function public.wc_persistence_ui_current(target_workspace uuid) returns jsonb
language sql security definer set search_path='' as $$ select wc_persistence.ui_head(target_workspace); $$;

create function public.wc_persistence_ui_read(target_workspace uuid,target_record uuid,shared boolean) returns jsonb
language plpgsql security definer set search_path='' as $$
declare h jsonb:=wc_persistence.ui_head(target_workspace);
begin
  if shared is distinct from false then raise sqlstate 'PT400' using message='Private snapshots only.'; end if;
  if target_record is distinct from (h->>'record_id')::uuid then raise sqlstate 'PT409' using message='Current context changed.'; end if;
  return public.wc_persistence_read(target_workspace,target_record,false);
end; $$;

create function public.wc_persistence_ui_write(
  target_workspace uuid,target_record uuid,shared boolean,expected_revision integer,
  expected_organization uuid,expected_scope text,context_envelope jsonb,commercial_envelope jsonb,retention_days integer,erase boolean
) returns jsonb language plpgsql security definer set search_path='' as $$
declare c jsonb:=wc_persistence.lock_context(target_workspace); h jsonb; result jsonb;
begin
  if shared is distinct from false then raise sqlstate 'PT400' using message='Private snapshots only.'; end if;
  perform pg_advisory_xact_lock(hashtextextended(target_workspace::text||':'||(c->>'actor_id'),0));
  h:=wc_persistence.ui_head(target_workspace);
  if target_record is distinct from (h->>'record_id')::uuid then raise sqlstate 'PT409' using message='Current context changed.'; end if;
  result:=public.wc_persistence_write(target_workspace,target_record,false,expected_revision,expected_organization,expected_scope,context_envelope,commercial_envelope,retention_days,erase);
  insert into wc_persistence.ui_heads(workspace_id,actor_id,organization_id,scope,record_id)
    values(target_workspace,(c->>'actor_id')::uuid,(c->>'organization_id')::uuid,c->>'scope',target_record) on conflict do nothing;
  return result;
end; $$;

create function public.wc_persistence_ui_reset(target_workspace uuid,target_record uuid,expected_revision integer) returns jsonb
language plpgsql security definer set search_path='' as $$
declare c jsonb:=wc_persistence.lock_context(target_workspace); h jsonb; fresh uuid:=gen_random_uuid();
begin
  perform pg_advisory_xact_lock(hashtextextended(target_workspace::text||':'||(c->>'actor_id'),0));
  h:=wc_persistence.ui_head(target_workspace);
  if target_record is distinct from (h->>'record_id')::uuid or expected_revision is distinct from (h->>'revision')::integer then
    raise sqlstate 'PT409' using message='Current context changed.';
  end if;
  if (h->>'revision')::integer>0 and h->>'status'<>'deleted' then
    perform public.wc_persistence_write(target_workspace,target_record,false,expected_revision,(c->>'organization_id')::uuid,c->>'scope',null,null,1,true);
  end if;
  insert into wc_persistence.ui_heads(workspace_id,actor_id,organization_id,scope,record_id)
    values(target_workspace,(c->>'actor_id')::uuid,(c->>'organization_id')::uuid,c->>'scope',fresh)
    on conflict(workspace_id,actor_id) do update set record_id=excluded.record_id;
  return jsonb_build_object('record_id',fresh,'revision',0,'record',null,'status','active','expires_at',null);
end; $$;

revoke all on function wc_persistence.ui_head(uuid) from public,anon,authenticated,service_role;
revoke all on function public.wc_persistence_ui_ready(),public.wc_persistence_ui_current(uuid),public.wc_persistence_ui_read(uuid,uuid,boolean),
  public.wc_persistence_ui_write(uuid,uuid,boolean,integer,uuid,text,jsonb,jsonb,integer,boolean),public.wc_persistence_ui_reset(uuid,uuid,integer)
  from public,anon,authenticated,service_role;
grant execute on function public.wc_persistence_ui_ready(),public.wc_persistence_ui_current(uuid),public.wc_persistence_ui_read(uuid,uuid,boolean),
  public.wc_persistence_ui_write(uuid,uuid,boolean,integer,uuid,text,jsonb,jsonb,integer,boolean),public.wc_persistence_ui_reset(uuid,uuid,integer) to authenticated;
notify pgrst,'reload schema';
commit;
