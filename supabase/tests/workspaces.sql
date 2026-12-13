begin;

insert into auth.users (id, email, email_confirmed_at) values
  ('10000000-0000-4000-8000-000000000001', 'owner@worktime.test', now()),
  ('10000000-0000-4000-8000-000000000002', 'applicant@worktime.test', now()),
  ('10000000-0000-4000-8000-000000000003', 'invitee@worktime.test', now());

do $$
declare
  owner_id uuid := '10000000-0000-4000-8000-000000000001';
  applicant uuid := '10000000-0000-4000-8000-000000000002';
  invitee uuid := '10000000-0000-4000-8000-000000000003';
  org uuid;
  second_org uuid;
  personal uuid;
  buyer uuid;
  supplier uuid;
  other_workspace uuid;
begin
  assert not has_function_privilege('anon', 'public.worktime_directory()', 'execute');
  assert not has_schema_privilege('authenticated', 'worktime', 'usage');
  execute 'set local role authenticated';
  perform set_config('request.jwt.claim.sub', owner_id::text, true);
  org := public.worktime_create_organization('Worktime testing', 'WORKTIME-TEST');
  second_org := public.worktime_create_organization('Second organization', 'SECOND-ORG');
  personal := public.worktime_create_workspace('My private draft', 'supplier');
  buyer := public.worktime_create_workspace('Purchasing', 'buyer', org);
  supplier := public.worktime_create_workspace('Supplying', 'supplier', org);
  other_workspace := public.worktime_create_workspace('Other Buyer', 'buyer', second_org);
  assert public.worktime_workspace(personal)->>'scope' = 'supplier';
  assert public.worktime_workspace(personal)->>'organization_id' is null;
  assert jsonb_array_length(public.worktime_directory()->'workspaces') = 4;
  assert public.worktime_directory()->'organizations'->0->>'code' = 'SECOND-ORG';

  perform set_config('request.jwt.claim.sub', applicant::text, true);
  assert public.worktime_workspace(personal) is null;
  assert public.worktime_workspace(buyer) is null;
  assert jsonb_array_length(public.worktime_directory()->'organizations') = 0;
  begin
    perform public.worktime_request_access(buyer);
    raise exception 'A nonmember requested workspace access before organization approval';
  exception when sqlstate 'PT404' then null;
  end;
  begin
    perform public.worktime_request_access(personal);
    raise exception 'Another user requested access to a personal workspace';
  exception when sqlstate 'PT404' then null;
  end;
  begin
    perform public.worktime_create_workspace('Unauthorized', 'buyer', org);
    raise exception 'A non-owner created an organization workspace';
  exception when sqlstate 'PT403' then null;
  end;
  begin
    perform public.worktime_anchor_workspace(personal, org);
    raise exception 'A non-owner attached a personal workspace';
  exception when sqlstate 'PT403' then null;
  end;
  begin
    perform public.worktime_create_organization('Duplicate code', 'worktime-test');
    raise exception 'An owner reused an existing organization code';
  exception when sqlstate 'PT409' then null;
  end;
  perform public.worktime_request_organization_access(org);
  perform public.worktime_request_organization_access(org);
  assert jsonb_array_length(public.worktime_directory()->'organizations') = 0;
  assert public.worktime_workspace(buyer) is null;
  begin
    perform public.worktime_decide_organization_access(org, applicant, 'approved', array[buyer]);
    raise exception 'Applicant approved their own organization request';
  exception when sqlstate 'PT404' then null;
  end;

  perform set_config('request.jwt.claim.sub', owner_id::text, true);
  assert jsonb_array_length(public.worktime_directory()->'incoming_organization_requests') = 1;
  begin
    perform public.worktime_decide_organization_access(org, applicant, 'approved', array[buyer, other_workspace]);
    raise exception 'An owner approved a workspace outside the organization';
  exception when sqlstate 'PT400' then null;
  end;
  begin
    perform public.worktime_grant_access(supplier, 'invitee@worktime.test');
    raise exception 'A direct grant bypassed organization approval';
  exception when sqlstate 'PT404' then null;
  end;
  perform public.worktime_decide_organization_access(org, applicant, 'approved', array[buyer, buyer]);
  perform public.worktime_decide_organization_access(org, applicant, 'approved', array[buyer]);
  perform set_config('request.jwt.claim.sub', applicant::text, true);
  assert jsonb_array_length(public.worktime_directory()->'organizations'->0->'workspaces') = 2;
  assert public.worktime_workspace(buyer)->>'scope' = 'buyer';
  assert public.worktime_workspace(supplier) is null;
  perform public.worktime_request_access(supplier);
  perform public.worktime_request_access(supplier);
  begin
    perform public.worktime_decide_access(supplier, applicant, 'approved');
    raise exception 'Applicant approved their own workspace request';
  exception when sqlstate 'PT404' then null;
  end;
  perform set_config('request.jwt.claim.sub', owner_id::text, true);
  assert jsonb_array_length(public.worktime_directory()->'incoming_requests') = 1;
  perform public.worktime_decide_access(supplier, applicant, 'declined');
  perform set_config('request.jwt.claim.sub', applicant::text, true);
  assert public.worktime_directory()->'outgoing_requests'->0->>'status' = 'declined';
  perform public.worktime_request_access(supplier);
  perform set_config('request.jwt.claim.sub', owner_id::text, true);
  perform public.worktime_decide_access(supplier, applicant, 'approved');
  perform public.worktime_decide_access(supplier, applicant, 'approved');

  perform public.worktime_anchor_workspace(personal, org);
  perform public.worktime_anchor_workspace(personal, org);
  assert public.worktime_workspace(personal)->>'id' = personal::text;
  assert public.worktime_workspace(personal)->>'organization_id' = org::text;
  assert public.worktime_workspace(personal)->>'scope' = 'supplier';
  begin
    perform public.worktime_anchor_workspace(personal, second_org);
    raise exception 'An attached workspace moved to another organization';
  exception when sqlstate 'PT409' then null;
  end;
  perform set_config('request.jwt.claim.sub', invitee::text, true);
  perform public.worktime_request_organization_access(org);
  perform set_config('request.jwt.claim.sub', owner_id::text, true);
  perform public.worktime_decide_organization_access(org, invitee, 'approved');
  perform set_config('request.jwt.claim.sub', invitee::text, true);
  assert jsonb_array_length(public.worktime_directory()->'organizations'->0->'workspaces') = 3;
  assert jsonb_array_length(public.worktime_directory()->'workspaces') = 0;
  perform set_config('request.jwt.claim.sub', owner_id::text, true);
  perform public.worktime_grant_access(supplier, 'INVITEE@worktime.test');

  perform set_config('request.jwt.claim.sub', applicant::text, true);
  assert public.worktime_workspace(buyer)->>'scope' = 'buyer';
  assert public.worktime_workspace(buyer)->>'can_manage' = 'false';
  assert public.worktime_workspace(personal) is null;
  assert public.worktime_workspace(supplier)->>'scope' = 'supplier';
  begin
    perform public.worktime_grant_access(buyer, 'invitee@worktime.test');
    raise exception 'A workspace member granted access';
  exception when sqlstate 'PT404' then null;
  end;
  assert jsonb_array_length(public.worktime_directory()->'incoming_requests') = 0;

  perform set_config('request.jwt.claim.sub', invitee::text, true);
  assert public.worktime_workspace(supplier)->>'scope' = 'supplier';
  assert public.worktime_workspace(buyer) is null;
  assert jsonb_array_length(public.worktime_directory()->'workspaces') = 1;
end;
$$;

rollback;
