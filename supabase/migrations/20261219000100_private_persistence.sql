-- Private persistence storage. Apply after the existing worktime migrations.
-- HTTP/UI activation remains gated by PRIVATE_PERSISTENCE_ENABLED and separate keys.
begin;
create schema if not exists wc_persistence;
revoke all on schema wc_persistence from public, anon, authenticated, service_role;

create table if not exists wc_persistence.records (
  workspace_id uuid not null references worktime.workspaces(id) on delete cascade,
  slot text not null,
  record_id uuid not null,
  organization_id uuid references worktime.organizations(id),
  scope text not null check (scope in ('buyer', 'supplier')),
  visibility text not null check (visibility in ('private', 'team')),
  owner_id uuid references auth.users(id) on delete cascade,
  created_by uuid references auth.users(id) on delete set null,
  revision integer not null check (revision > 0),
  context_envelope jsonb,
  commercial_envelope jsonb,
  updated_at timestamptz not null default now(),
  expires_at timestamptz not null,
  deleted_at timestamptz,
  primary key (workspace_id, slot, record_id),
  check ((visibility = 'private' and owner_id is not null and slot = owner_id::text)
      or (visibility = 'team' and owner_id is null and slot = 'team')),
  check ((deleted_at is not null and context_envelope is null and commercial_envelope is null)
      or (deleted_at is null and context_envelope is not null
          and ((visibility = 'private' and commercial_envelope is not null)
            or (visibility = 'team' and commercial_envelope is null))))
);
create index if not exists wc_persistence_expiry on wc_persistence.records(expires_at) where deleted_at is null;
create index if not exists wc_persistence_owner on wc_persistence.records(owner_id) where owner_id is not null;
create table if not exists wc_persistence.audit (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references worktime.workspaces(id) on delete cascade,
  actor_id uuid references auth.users(id) on delete set null,
  record_id uuid not null,
  visibility text not null check (visibility in ('private', 'team')),
  operation text not null check (operation in ('read', 'save', 'delete', 'expire')),
  revision integer not null,
  occurred_at timestamptz not null default now()
);
create index if not exists wc_persistence_audit_time on wc_persistence.audit(occurred_at);
create index if not exists wc_persistence_audit_actor on wc_persistence.audit(actor_id) where actor_id is not null;
alter table wc_persistence.records enable row level security;
alter table wc_persistence.audit enable row level security;
-- No table grants or permissive policies. Definer RPCs below are the access boundary.

create or replace function wc_persistence.lock_context(target_workspace uuid) returns jsonb
language plpgsql set search_path = '' as $$
declare
  actor uuid := worktime.actor();
  w worktime.workspaces%rowtype;
  organization_owner uuid;
  manager boolean;
begin
  select * into w from worktime.workspaces where id = target_workspace for share;
  if not found then raise sqlstate 'PT404' using message = 'Workspace unavailable.'; end if;
  if w.organization_id is null then
    manager := w.owner_id = actor;
    if not manager then raise sqlstate 'PT404' using message = 'Workspace unavailable.'; end if;
  else
    select owner_id into organization_owner from worktime.organizations
      where id = w.organization_id for share;
    manager := organization_owner = actor;
    if not manager then
      -- Lock BOTH live membership rows. Removal serializes with this operation.
      perform 1 from worktime.organization_members
        where organization_id = w.organization_id and user_id = actor for share;
      if not found then raise sqlstate 'PT404' using message = 'Workspace unavailable.'; end if;
      perform 1 from worktime.workspace_grants
        where workspace_id = w.id and user_id = actor for share;
      if not found then raise sqlstate 'PT404' using message = 'Workspace unavailable.'; end if;
    end if;
  end if;
  return jsonb_build_object('actor_id', actor, 'workspace_id', w.id,
    'organization_id', w.organization_id, 'scope', w.scope, 'can_manage', manager);
end;
$$;

create or replace function wc_persistence.envelope_valid(value jsonb) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(jsonb_typeof(value) = 'object'
    and value->>'v' = '1'
    and length(value->>'kid') between 1 and 40
    and jsonb_typeof(value->'data') = 'string'
    and jsonb_typeof(value->'iv') = 'string'
    and jsonb_typeof(value->'tag') = 'string'
    and jsonb_typeof(value->'wrapped_key') = 'object'
    and length(value::text) between 100 and 700000, false);
$$;

create or replace function public.wc_persistence_context(target_workspace uuid) returns jsonb
language sql security definer set search_path = '' as $$
  select wc_persistence.lock_context(target_workspace);
$$;

create or replace function public.wc_persistence_read(target_workspace uuid, target_record uuid, shared boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  c jsonb := wc_persistence.lock_context(target_workspace);
  target_slot text := case when shared then 'team' else c->>'actor_id' end;
  r wc_persistence.records%rowtype;
begin
  if shared is null or target_record is null then
    raise sqlstate 'PT400' using message = 'Choose a record.';
  end if;
  select * into r from wc_persistence.records
    where workspace_id = target_workspace and slot = target_slot and record_id = target_record for share;
  if not found then return null; end if;
  if r.organization_id is distinct from (c->>'organization_id')::uuid or r.scope <> c->>'scope' then
    raise sqlstate 'PT409' using message = 'Workspace scope changed. Migrate this context before reopening it.';
  end if;
  if r.deleted_at is not null or r.expires_at <= now() then
    raise sqlstate 'PT410' using message = 'This record was deleted or expired.';
  end if;
  insert into wc_persistence.audit(workspace_id, actor_id, record_id, visibility, operation, revision)
    values (target_workspace, (c->>'actor_id')::uuid, target_record, r.visibility, 'read', r.revision);
  return to_jsonb(r) - 'slot';
end;
$$;

create or replace function public.wc_persistence_write(
  target_workspace uuid, target_record uuid, shared boolean, expected_revision integer,
  expected_organization uuid, expected_scope text,
  context_envelope jsonb, commercial_envelope jsonb,
  retention_days integer, erase boolean
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  c jsonb := wc_persistence.lock_context(target_workspace);
  actor uuid := (c->>'actor_id')::uuid;
  target_slot text := case when shared then 'team' else actor::text end;
  r wc_persistence.records%rowtype;
  existed boolean;
  next_revision integer;
  expiry timestamptz;
begin
  if shared is null or erase is null or target_record is null
     or expected_revision is null or expected_revision < 0 or expected_revision > 2147483645 then
    raise sqlstate 'PT400' using message = 'Supply a valid revision and record.';
  end if;
  if (c->>'organization_id')::uuid is distinct from expected_organization
     or (c->>'scope') is distinct from expected_scope then
    raise sqlstate 'PT409' using message = 'Workspace scope changed. Reload before saving.';
  end if;
  -- Serializes creation, quota checks and all revisions within this owner/team slot.
  perform pg_advisory_xact_lock(hashtextextended(target_workspace::text || ':' || target_slot, 0));
  select * into r from wc_persistence.records
    where workspace_id = target_workspace and slot = target_slot and record_id = target_record for update;
  existed := found;
  if (not existed and expected_revision <> 0) or (existed and r.revision <> expected_revision) then
    raise sqlstate 'PT409' using message = 'A newer revision exists. Reload and reconcile your changes.';
  end if;
  if existed then
    if r.organization_id is distinct from expected_organization or r.scope <> expected_scope then
      raise sqlstate 'PT409' using message = 'Workspace scope changed. Migrate this context first.';
    end if;
    if shared and r.created_by is distinct from actor and not (c->>'can_manage')::boolean then
      raise sqlstate 'PT403' using message = 'Only the author or workspace manager can change this team note.';
    end if;
    if r.deleted_at is not null or (not erase and r.expires_at <= now()) then
      raise sqlstate 'PT410' using message = 'This record was deleted or expired.';
    end if;
  end if;
  if erase and not existed then raise sqlstate 'PT404' using message = 'Record unavailable.'; end if;
  if not erase then
    if retention_days is null or retention_days < 1 or retention_days > (case when shared then 90 else 30 end) then
      raise sqlstate 'PT400' using message = 'Retention exceeds the policy limit.';
    end if;
    if not wc_persistence.envelope_valid(context_envelope)
       or (not shared and not wc_persistence.envelope_valid(commercial_envelope))
       or (shared and commercial_envelope is not null)
       or length(context_envelope::text) + coalesce(length(commercial_envelope::text), 0) > 700000 then
      raise sqlstate 'PT400' using message = 'Invalid encrypted record.';
    end if;
    if not existed and (select count(*) from wc_persistence.records
       where workspace_id = target_workspace and slot = target_slot) >= 100 then
      raise sqlstate 'PT413' using message = 'Workspace prototype record limit reached.';
    end if;
  end if;
  next_revision := expected_revision + 1;
  expiry := case when erase then now() else now() + make_interval(days => retention_days) end;
  if not existed then
    insert into wc_persistence.records(workspace_id, slot, record_id, organization_id, scope,
      visibility, owner_id, created_by, revision, context_envelope, commercial_envelope, expires_at)
    values(target_workspace, target_slot, target_record, expected_organization, expected_scope,
      case when shared then 'team' else 'private' end, case when shared then null else actor end,
      actor, next_revision, context_envelope, commercial_envelope, expiry);
  else
    update wc_persistence.records set revision = next_revision,
      context_envelope = case when erase then null else wc_persistence_write.context_envelope end,
      commercial_envelope = case when erase then null else wc_persistence_write.commercial_envelope end,
      updated_at = now(), expires_at = expiry, deleted_at = case when erase then now() else null end
    where workspace_id = target_workspace and slot = target_slot and record_id = target_record;
  end if;
  insert into wc_persistence.audit(workspace_id, actor_id, record_id, visibility, operation, revision)
    values (target_workspace, actor, target_record, case when shared then 'team' else 'private' end,
      case when erase then 'delete' else 'save' end, next_revision);
  return jsonb_build_object('revision', next_revision, 'expires_at', expiry, 'deleted', erase);
end;
$$;

create or replace function public.wc_persistence_expire() returns integer
language plpgsql security definer set search_path = '' as $$
declare r wc_persistence.records%rowtype; expired_count integer := 0;
begin
  for r in select * from wc_persistence.records where deleted_at is null and expires_at <= now()
    order by expires_at limit 1000 for update skip locked
  loop
    update wc_persistence.records set context_envelope = null, commercial_envelope = null,
      deleted_at = now(), updated_at = now(), revision = revision + 1
      where workspace_id = r.workspace_id and slot = r.slot and record_id = r.record_id;
    insert into wc_persistence.audit(workspace_id, record_id, visibility, operation, revision)
      values (r.workspace_id, r.record_id, r.visibility, 'expire', r.revision + 1);
    expired_count := expired_count + 1;
  end loop;
  delete from wc_persistence.audit where occurred_at < now() - interval '90 days';
  return expired_count;
end;
$$;

revoke all on all functions in schema wc_persistence from public, anon, authenticated, service_role;
revoke all on function public.wc_persistence_context(uuid),
  public.wc_persistence_read(uuid, uuid, boolean),
  public.wc_persistence_write(uuid, uuid, boolean, integer, uuid, text, jsonb, jsonb, integer, boolean),
  public.wc_persistence_expire() from public, anon, authenticated, service_role;
grant execute on function public.wc_persistence_context(uuid), public.wc_persistence_read(uuid, uuid, boolean),
  public.wc_persistence_write(uuid, uuid, boolean, integer, uuid, text, jsonb, jsonb, integer, boolean)
  to authenticated;
grant execute on function public.wc_persistence_expire() to service_role;
notify pgrst, 'reload schema';
commit;
