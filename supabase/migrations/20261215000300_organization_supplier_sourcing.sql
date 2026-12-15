begin;

create index trading_accepted_source_idx on worktime.trading_links(source_workspace)
where status in ('active', 'suspended');

-- Resolve accepted trading links through an organization workspace in the Supplier role.
create function worktime.accepted_supplier_links(supplier_organization_id uuid)
returns table (relationship_id uuid, buyer_workspace_id uuid)
language sql stable set search_path = '' as $$
  select r.id,
    case when r.source_workspace = s.id then r.target_workspace else r.source_workspace end
  from worktime.workspaces s
  join worktime.trading_links r on s.id in (r.source_workspace, r.target_workspace)
  where s.organization_id = supplier_organization_id
    and s.scope = 'supplier'
    and r.status in ('active', 'suspended');
$$;
revoke execute on function worktime.accepted_supplier_links(uuid) from public, anon, authenticated;

create or replace function public.worktime_procurement_read(workspace_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  w worktime.workspaces := worktime.procurement_workspace(workspace_id);
  actor_email text;
  result jsonb;
begin
  select lower(u.email) into actor_email
  from auth.users u where u.id = worktime.actor() and u.email_confirmed_at is not null;

  with supplier_event_links as (
    select e.id as event_id, o.name as buyer_organization_name,
      array_agg(r.relationship_id order by r.relationship_id) as relationship_ids
    from worktime.accepted_supplier_links(w.organization_id) r
    join worktime.sourcing_events e
      on e.workspace_id = r.buyer_workspace_id and r.relationship_id = any(e.relationship_ids)
    join worktime.workspaces b on b.id = e.workspace_id
    join worktime.organizations o on o.id = b.organization_id
    where w.scope = 'supplier'
    group by e.id, o.name
  ), visible_events as (
    select e.*, e.relationship_ids as visible_relationship_ids, true as owns_event,
      null::text as buyer_organization_name
    from worktime.sourcing_events e where e.workspace_id = w.id
    union all
    select e.*, l.relationship_ids, false, l.buyer_organization_name
    from supplier_event_links l join worktime.sourcing_events e on e.id = l.event_id
  )
  select jsonb_build_object(
    'products', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', p.id, 'code', p.code, 'name', p.name,
        'revisions', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', s.id, 'number', s.number, 'specification', s.specification, 'reason', s.reason,
            'status', s.status, 'created_at', s.created_at, 'approved_at', s.approved_at
          ) order by s.number desc)
          from worktime.specifications s where s.product_id = p.id
        ), '[]')
      ) order by p.code)
      from worktime.products p where p.workspace_id = w.id
    ), '[]'),
    'relationships', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', r.id,
        'name', case when r.source_workspace = w.id then coalesce(t.name, r.name) else source_org.name end,
        'email', case when r.source_workspace = w.id then r.email else '' end,
        'status', case when r.status = 'pending' and r.expires_at < now() then 'expired' else r.status end,
        'direction', case when r.source_workspace = w.id then 'outgoing' else 'incoming' end,
        'counterparty_org_id', case when r.source_workspace = w.id then t.id else source_org.id end,
        'created_at', r.created_at, 'expires_at', r.expires_at, 'delivery_status', r.delivery_status
      ) order by r.created_at desc)
      from worktime.trading_links r
      join worktime.workspaces source_w on source_w.id = r.source_workspace
      join worktime.organizations source_org on source_org.id = source_w.organization_id
      left join worktime.workspaces target_w on target_w.id = r.target_workspace
      left join worktime.organizations t on t.id = target_w.organization_id
      where r.source_workspace = w.id or r.target_workspace = w.id or (
        r.status = 'pending' and r.expires_at > now() and lower(r.email) = actor_email
        and w.scope <> source_w.scope and w.organization_id is not null
        and w.organization_id <> source_w.organization_id
      )
    ), '[]'),
    'events', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', e.id, 'title', e.title, 'requirements', e.requirements,
        'revision', e.revision, 'status', e.status, 'created_at', e.created_at,
        'buyer_organization_name', e.buyer_organization_name,
        'lines', case when e.owns_event then e.lines else (
          select jsonb_agg(l.value - 'product_id' - 'revision_id' order by l.position)
          from jsonb_array_elements(e.lines) with ordinality as l(value, position)
        ) end,
        'relationship_ids', e.visible_relationship_ids,
        'closure_reason', case when e.owns_event then e.closure_reason end,
        'history', case when e.owns_event then e.history else '[]'::jsonb end,
        'sessions', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', s.id, 'requisition_id', s.requisition_id, 'relationship_id', s.relationship_id,
            'status', s.status, 'parent_requisition_id', s.parent_requisition_id, 'created_at', s.created_at
          ) order by s.created_at, s.id)
          from worktime.sourcing_sessions s
          where s.event_id = e.id and (
            e.owns_event or (
              s.relationship_id = any(e.visible_relationship_ids)
              and s.status = 'linked' and s.requisition_id is not null
            )
          )
        ), '[]')
      ) order by e.created_at desc)
      from visible_events e
    ), '[]')
  ) into result;
  return result;
end;
$$;

create or replace function public.worktime_procurement_successor(workspace_id uuid, previous_id text, next_id text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  w worktime.workspaces := worktime.procurement_workspace(workspace_id);
  s worktime.sourcing_sessions;
  e worktime.sourcing_events;
begin
  select ss.* into s
  from worktime.sourcing_sessions ss join worktime.sourcing_events ee on ee.id = ss.event_id
  where ss.requisition_id = previous_id and (
    ee.workspace_id = w.id or (
      w.scope = 'supplier' and ss.relationship_id = any(ee.relationship_ids) and exists (
        select 1 from worktime.accepted_supplier_links(w.organization_id) r
        where r.relationship_id = ss.relationship_id and r.buyer_workspace_id = ee.workspace_id
      )
    )
  );
  if not found then return; end if;
  select ee.* into e from worktime.sourcing_events ee where ee.id = s.event_id for update;
  -- Completion may race an administrative closure. Keep the link for a successful successor.
  if e.status <> 'open' and next_id is null then
    raise sqlstate 'PT409' using message = 'Reopen the sourcing event before re-negotiating.';
  end if;
  if next_id is not null then
    insert into worktime.sourcing_sessions(id, event_id, relationship_id, requisition_id, parent_requisition_id, status)
    values(gen_random_uuid(), e.id, s.relationship_id, next_id, previous_id, 'linked')
    on conflict(event_id, requisition_id) do nothing;
  end if;
end;
$$;

commit;
