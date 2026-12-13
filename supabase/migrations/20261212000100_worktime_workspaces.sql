create schema worktime;
revoke all on schema worktime from public, anon, authenticated;

create table worktime.organizations (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id),
  name text not null check (length(btrim(name)) between 1 and 120),
  created_at timestamptz not null default now()
);
create index worktime_organizations_owner_idx on worktime.organizations (owner_id);

create table worktime.workspaces (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id),
  organization_id uuid references worktime.organizations(id),
  name text not null check (length(btrim(name)) between 1 and 120),
  scope text not null check (scope in ('buyer', 'supplier')),
  created_at timestamptz not null default now()
);
create index worktime_workspaces_owner_idx on worktime.workspaces (owner_id);
create index worktime_workspaces_organization_idx on worktime.workspaces (organization_id);

create table worktime.organization_members (
  organization_id uuid not null references worktime.organizations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  approved_at timestamptz not null default now(),
  primary key (organization_id, user_id)
);
create index worktime_organization_members_user_idx on worktime.organization_members (user_id);

create table worktime.organization_requests (
  organization_id uuid not null references worktime.organizations(id) on delete cascade,
  requester_id uuid not null references auth.users(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'approved', 'declined')),
  requested_at timestamptz not null default now(),
  decided_at timestamptz,
  primary key (organization_id, requester_id)
);
create index worktime_organization_requests_requester_idx on worktime.organization_requests (requester_id);

create table worktime.workspace_grants (
  workspace_id uuid not null references worktime.workspaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  granted_by uuid not null references auth.users(id),
  granted_at timestamptz not null default now(),
  primary key (workspace_id, user_id)
);
create index worktime_workspace_grants_user_idx on worktime.workspace_grants (user_id);

create table worktime.access_requests (
  workspace_id uuid not null references worktime.workspaces(id) on delete cascade,
  requester_id uuid not null references auth.users(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'approved', 'declined')),
  requested_at timestamptz not null default now(),
  decided_at timestamptz,
  primary key (workspace_id, requester_id)
);
create index worktime_access_requests_requester_idx on worktime.access_requests (requester_id);

alter table worktime.organizations enable row level security;
alter table worktime.workspaces enable row level security;
alter table worktime.organization_members enable row level security;
alter table worktime.organization_requests enable row level security;
alter table worktime.workspace_grants enable row level security;
alter table worktime.access_requests enable row level security;

create function worktime.actor() returns uuid
language plpgsql stable set search_path = ''
as $$
declare
  actor_id uuid := auth.uid();
begin
  if actor_id is null then
    raise sqlstate 'PT401' using message = 'Sign in to manage workspaces.';
  end if;
  return actor_id;
end;
$$;

create function worktime.is_organization_member(target_org uuid, actor_id uuid)
returns boolean language sql stable set search_path = ''
as $$
  select exists (
    select 1 from worktime.organization_members m
    where m.organization_id = target_org and m.user_id = actor_id
  );
$$;

create function worktime.visible_workspaces(actor_id uuid)
returns table (id uuid, name text, scope text, organization_id uuid, organization_name text, can_manage boolean)
language sql stable set search_path = ''
as $$
  select w.id, w.name, w.scope, o.id, o.name,
         case when o.id is null then w.owner_id = actor_id else o.owner_id = actor_id end
  from worktime.workspaces w
  left join worktime.organizations o on o.id = w.organization_id
  where (o.id is null and w.owner_id = actor_id)
     or (o.id is not null and (
       o.owner_id = actor_id or (worktime.is_organization_member(o.id, actor_id) and exists (
         select 1 from worktime.workspace_grants g
         where g.workspace_id = w.id and g.user_id = actor_id
       ))
     ));
$$;

create function public.worktime_directory() returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  actor_id uuid := worktime.actor();
begin
  return jsonb_build_object(
    'organizations', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', o.id, 'name', o.name, 'can_manage', o.owner_id = actor_id,
        'workspaces', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', w.id, 'name', w.name, 'scope', w.scope,
            'can_open', o.owner_id = actor_id or g.user_id is not null,
            'request_status', r.status
          ) order by w.name, w.id)
          from worktime.workspaces w
          left join worktime.workspace_grants g on g.workspace_id = w.id and g.user_id = actor_id
          left join worktime.access_requests r on r.workspace_id = w.id and r.requester_id = actor_id
          where w.organization_id = o.id
        ), '[]'::jsonb)
      ) order by o.name, o.id)
      from worktime.organizations o
      where o.owner_id = actor_id or worktime.is_organization_member(o.id, actor_id)
    ), '[]'::jsonb),
    'workspaces', coalesce((
      select jsonb_agg(to_jsonb(w) order by w.name, w.id)
      from worktime.visible_workspaces(actor_id) w
    ), '[]'::jsonb),
    'incoming_requests', coalesce((
      select jsonb_agg(jsonb_build_object(
        'workspace_id', r.workspace_id, 'workspace_name', w.name,
        'requester_id', r.requester_id, 'email', u.email
      ) order by r.requested_at)
      from worktime.access_requests r
      join worktime.workspaces w on w.id = r.workspace_id
      join worktime.organizations o on o.id = w.organization_id
      join auth.users u on u.id = r.requester_id
      where o.owner_id = actor_id and r.status = 'pending'
    ), '[]'::jsonb),
    'outgoing_requests', coalesce((
      select jsonb_agg(jsonb_build_object('workspace_id', r.workspace_id, 'status', r.status)
                       order by r.requested_at desc)
      from worktime.access_requests r where r.requester_id = actor_id
    ), '[]'::jsonb),
    'incoming_organization_requests', coalesce((
      select jsonb_agg(jsonb_build_object(
        'organization_id', r.organization_id, 'organization_name', o.name,
        'requester_id', r.requester_id, 'email', u.email
      ) order by r.requested_at)
      from worktime.organization_requests r
      join worktime.organizations o on o.id = r.organization_id
      join auth.users u on u.id = r.requester_id
      where o.owner_id = actor_id and r.status = 'pending'
    ), '[]'::jsonb),
    'outgoing_organization_requests', coalesce((
      select jsonb_agg(jsonb_build_object('organization_id', r.organization_id, 'status', r.status)
                       order by r.requested_at desc)
      from worktime.organization_requests r where r.requester_id = actor_id
    ), '[]'::jsonb)
  );
end;
$$;

create function public.worktime_workspace(workspace_id uuid) returns jsonb
language sql stable security definer set search_path = ''
as $$
  select to_jsonb(w) from worktime.visible_workspaces(worktime.actor()) w
  where w.id = workspace_id;
$$;

create function public.worktime_create_organization(organization_name text) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  new_id uuid;
begin
  if organization_name is null or length(btrim(organization_name)) not between 1 and 120 then
    raise sqlstate 'PT400' using message = 'Enter an organization name up to 120 characters.';
  end if;
  insert into worktime.organizations (name, owner_id)
  values (btrim(organization_name), worktime.actor()) returning id into new_id;
  return new_id;
end;
$$;

create function public.worktime_create_workspace(
  workspace_name text, workspace_scope text, target_organization uuid default null
) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  actor_id uuid := worktime.actor();
  new_id uuid;
begin
  if workspace_name is null or length(btrim(workspace_name)) not between 1 and 120
     or workspace_scope is null or workspace_scope not in ('buyer', 'supplier') then
    raise sqlstate 'PT400' using message = 'Enter a workspace name and choose Buyer or Supplier.';
  end if;
  if target_organization is not null and not exists (
    select 1 from worktime.organizations o where o.id = target_organization and o.owner_id = actor_id
  ) then
    raise sqlstate 'PT403' using message = 'Only the organization owner can create its workspaces.';
  end if;
  insert into worktime.workspaces (name, scope, owner_id, organization_id)
  values (btrim(workspace_name), workspace_scope, actor_id, target_organization)
  returning id into new_id;
  return new_id;
end;
$$;

create function public.worktime_request_organization_access(target_organization uuid)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  actor_id uuid := worktime.actor();
  organization_owner uuid;
begin
  select o.owner_id into organization_owner
  from worktime.organizations o where o.id = target_organization for update;
  if not found then
    raise sqlstate 'PT404' using message = 'Organization unavailable.';
  end if;
  if actor_id = organization_owner or worktime.is_organization_member(target_organization, actor_id) then
    raise sqlstate 'PT409' using message = 'You already belong to this organization.';
  end if;
  insert into worktime.organization_requests (organization_id, requester_id)
  values (target_organization, actor_id)
  on conflict (organization_id, requester_id) do update
    set status = 'pending', requested_at = now(), decided_at = null
    where worktime.organization_requests.status = 'declined';
end;
$$;

create function public.worktime_decide_organization_access(
  target_organization uuid, requester uuid, decision text, workspace_ids uuid[] default '{}'
) returns void language plpgsql security definer set search_path = ''
as $$
declare
  actor_id uuid := worktime.actor();
  request_status text;
begin
  if decision is null or decision not in ('approved', 'declined')
     or (decision = 'declined' and cardinality(workspace_ids) > 0) then
    raise sqlstate 'PT400' using message = 'Select workspaces only when approving a request.';
  end if;
  perform 1 from worktime.organizations o
  where o.id = target_organization and o.owner_id = actor_id for update;
  if not found then
    raise sqlstate 'PT404' using message = 'Organization unavailable.';
  end if;
  select r.status into request_status from worktime.organization_requests r
  where r.organization_id = target_organization and r.requester_id = requester;
  if not found then
    raise sqlstate 'PT404' using message = 'Organization request unavailable.';
  end if;
  if request_status = decision then
    return;
  end if;
  if request_status <> 'pending' then
    raise sqlstate 'PT409' using message = 'This request has already been decided.';
  end if;
  if decision = 'approved' then
    if exists (
      select 1 from unnest(workspace_ids) as selected(id)
      where not exists (
        select 1 from worktime.workspaces w
        where w.id = selected.id and w.organization_id = target_organization
      )
    ) then
      raise sqlstate 'PT400' using message = 'Choose workspaces belonging to this organization.';
    end if;
    insert into worktime.organization_members (organization_id, user_id)
    values (target_organization, requester) on conflict do nothing;
    insert into worktime.workspace_grants (workspace_id, user_id, granted_by)
    select distinct selected.id, requester, actor_id from unnest(workspace_ids) as selected(id)
    on conflict do nothing;
  end if;
  update worktime.organization_requests r set status = decision, decided_at = now()
  where r.organization_id = target_organization and r.requester_id = requester;
end;
$$;

create function public.worktime_anchor_workspace(workspace_id uuid, target_organization uuid)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  actor_id uuid := worktime.actor();
  space worktime.workspaces%rowtype;
begin
  if not exists (
    select 1 from worktime.organizations o where o.id = target_organization and o.owner_id = actor_id
  ) then
    raise sqlstate 'PT403' using message = 'Choose an organization you own.';
  end if;
  select w.* into space from worktime.workspaces w
  where w.id = workspace_id and w.owner_id = actor_id for update;
  if not found then
    raise sqlstate 'PT404' using message = 'Workspace unavailable.';
  end if;
  if space.organization_id = target_organization then
    return;
  end if;
  if space.organization_id is not null then
    raise sqlstate 'PT409' using message = 'This workspace already belongs to an organization.';
  end if;
  update worktime.workspaces w set organization_id = target_organization where w.id = workspace_id;
end;
$$;

-- Lock the workspace before changing its grants or requests so concurrent decisions serialize.
create function worktime.lock_organization_workspace(target_workspace uuid, owner_filter uuid)
returns worktime.organizations language plpgsql set search_path = ''
as $$
declare
  workspace_organization worktime.organizations%rowtype;
begin
  select o.* into workspace_organization
  from worktime.workspaces w
  join worktime.organizations o on o.id = w.organization_id
  where w.id = target_workspace and (owner_filter is null or o.owner_id = owner_filter)
  for update of w;
  if not found then
    raise sqlstate 'PT404' using message = 'Organization workspace unavailable.';
  end if;
  return workspace_organization;
end;
$$;

create function public.worktime_request_access(target_workspace uuid)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  actor_id uuid := worktime.actor();
  workspace_organization worktime.organizations := worktime.lock_organization_workspace(target_workspace, null);
begin
  if actor_id <> workspace_organization.owner_id
     and not worktime.is_organization_member(workspace_organization.id, actor_id) then
    raise sqlstate 'PT404' using message = 'Organization workspace unavailable.';
  end if;
  if actor_id = workspace_organization.owner_id or exists (
    select 1 from worktime.workspace_grants g
    where g.workspace_id = target_workspace and g.user_id = actor_id
  ) then
    raise sqlstate 'PT409' using message = 'You already have access to this workspace.';
  end if;
  insert into worktime.access_requests (workspace_id, requester_id)
  values (target_workspace, actor_id)
  on conflict (workspace_id, requester_id) do update
    set status = 'pending', requested_at = now(), decided_at = null
    where worktime.access_requests.status = 'declined';
end;
$$;

create function worktime.grant_access(target_workspace uuid, target_user uuid, actor_id uuid)
returns void language sql set search_path = ''
as $$
  insert into worktime.workspace_grants (workspace_id, user_id, granted_by)
  values (target_workspace, target_user, actor_id)
  on conflict (workspace_id, user_id) do nothing;

  update worktime.access_requests r
  set status = 'approved', decided_at = now()
  where r.workspace_id = target_workspace and r.requester_id = target_user and r.status <> 'approved';
$$;

create function public.worktime_grant_access(target_workspace uuid, user_email text)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  actor_id uuid := worktime.actor();
  workspace_organization worktime.organizations := worktime.lock_organization_workspace(target_workspace, actor_id);
  target_user uuid;
begin
  select u.id into target_user from auth.users u
  where lower(u.email) = lower(btrim(user_email)) and u.email_confirmed_at is not null
    and worktime.is_organization_member(workspace_organization.id, u.id)
  order by u.id limit 1;
  if target_user is null then
    raise sqlstate 'PT404' using message = 'Grant workspace access to an approved organization member.';
  end if;
  if target_user <> actor_id then
    perform worktime.grant_access(target_workspace, target_user, actor_id);
  end if;
end;
$$;

create function public.worktime_decide_access(target_workspace uuid, requester uuid, decision text)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  actor_id uuid := worktime.actor();
  request_status text;
begin
  if decision is null or decision not in ('approved', 'declined') then
    raise sqlstate 'PT400' using message = 'Choose Approve or Decline.';
  end if;
  perform worktime.lock_organization_workspace(target_workspace, actor_id);
  select r.status into request_status from worktime.access_requests r
  where r.workspace_id = target_workspace and r.requester_id = requester;
  if not found then
    raise sqlstate 'PT404' using message = 'Access request unavailable.';
  end if;
  if request_status = decision then
    return;
  end if;
  if request_status <> 'pending' then
    raise sqlstate 'PT409' using message = 'This request has already been decided.';
  end if;
  if decision = 'approved' then
    perform worktime.grant_access(target_workspace, requester, actor_id);
  else
    update worktime.access_requests r set status = 'declined', decided_at = now()
    where r.workspace_id = target_workspace and r.requester_id = requester;
  end if;
end;
$$;

revoke execute on function public.worktime_directory(), public.worktime_workspace(uuid),
  public.worktime_create_organization(text), public.worktime_create_workspace(text, text, uuid),
  public.worktime_request_organization_access(uuid), public.worktime_decide_organization_access(uuid, uuid, text, uuid[]),
  public.worktime_anchor_workspace(uuid, uuid), public.worktime_request_access(uuid),
  public.worktime_grant_access(uuid, text), public.worktime_decide_access(uuid, uuid, text)
from public, anon;
grant execute on function public.worktime_directory(), public.worktime_workspace(uuid),
  public.worktime_create_organization(text), public.worktime_create_workspace(text, text, uuid),
  public.worktime_request_organization_access(uuid), public.worktime_decide_organization_access(uuid, uuid, text, uuid[]),
  public.worktime_anchor_workspace(uuid, uuid), public.worktime_request_access(uuid),
  public.worktime_grant_access(uuid, text), public.worktime_decide_access(uuid, uuid, text)
to authenticated;
