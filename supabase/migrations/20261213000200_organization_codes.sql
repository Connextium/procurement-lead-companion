alter table worktime.organizations
add column code text;

update worktime.organizations
set code = 'ORG-' || upper(substr(replace(id::text, '-', ''), 1, 12))
where code is null;

alter table worktime.organizations
alter column code set not null;

alter table worktime.organizations
add constraint worktime_organizations_code_format
check (code ~ '^[A-Z0-9-]{2,24}$');

create unique index worktime_organizations_code_idx
on worktime.organizations (code);

create or replace function public.worktime_directory() returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  actor_id uuid := worktime.actor();
begin
  return jsonb_build_object(
    'organizations', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', o.id, 'name', o.name, 'code', o.code, 'can_manage', o.owner_id = actor_id,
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

drop function if exists public.worktime_create_organization(text);

create function public.worktime_create_organization(
  organization_name text,
  organization_code text
) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  new_id uuid;
  normalized_code text := upper(btrim(organization_code));
begin
  if organization_name is null or length(btrim(organization_name)) not between 1 and 120 then
    raise sqlstate 'PT400' using message = 'Enter an organization name up to 120 characters.';
  end if;
  if normalized_code is null or normalized_code !~ '^[A-Z0-9-]{2,24}$' then
    raise sqlstate 'PT400' using message = 'Enter an organization code with 2-24 letters, numbers, or hyphens.';
  end if;
  insert into worktime.organizations (name, code, owner_id)
  values (btrim(organization_name), normalized_code, worktime.actor())
  returning id into new_id;
  return new_id;
exception
  when unique_violation then
    raise sqlstate 'PT409' using message = 'Organization code is already in use.';
end;
$$;

revoke execute on function public.worktime_create_organization(text, text)
from public, anon;
grant execute on function public.worktime_create_organization(text, text)
to authenticated;
