-- Share published sourcing snapshots and linked sessions with selected suppliers.
create or replace function public.worktime_procurement_read(workspace_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  w worktime.workspaces := worktime.procurement_workspace(workspace_id);
  actor_email text;
  result jsonb;
begin
  select lower(u.email) into actor_email
  from auth.users u where u.id = worktime.actor() and u.email_confirmed_at is not null;

  -- A suspended relationship keeps access to events that were shared while it was active.
  with supplier_event_links as (
    select e.id as event_id, array_agg(r.id order by r.id) as relationship_ids
    from worktime.trading_links r
    join worktime.sourcing_events e
      on e.workspace_id = case when r.source_workspace = w.id then r.target_workspace else r.source_workspace end
      and r.id = any(e.relationship_ids)
    where w.scope = 'supplier'
      and w.id in (r.source_workspace, r.target_workspace)
      and r.status in ('active', 'suspended')
    group by e.id
  ), visible_events as (
    select e.*, e.relationship_ids as visible_relationship_ids, true as owns_event
    from worktime.sourcing_events e where e.workspace_id = w.id
    union all
    select e.*, l.relationship_ids, false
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
          ) order by s.created_at)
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
