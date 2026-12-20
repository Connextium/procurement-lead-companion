import type { ProcurementAdapter } from "./procurement";
export type Scope = "buyer" | "supplier";
const closableStatuses = [
  "SUBMITTED",
  "AWAITING_SUPPLIER_QUOTE",
  "QUEUED_FOR_NEGOTIATION",
  "NEGOTIATING",
] as const;
export type ClosableStatus = (typeof closableStatuses)[number];
export type Status =
  | ClosableStatus
  | "AWAITING_HUMAN_REVIEW"
  | "AGREED"
  | "WALKED_AWAY"
  | "RENEGOTIATING"
  | "CLOSED";
export function canCloseNegotiation(status: Status): status is ClosableStatus {
  return closableStatuses.some((closable) => closable === status);
}
export type Member = {
  key: string;
  org_id: string | null;
  scope: Scope;
  name: string;
  workspace_id?: string;
  organization_name?: string | null;
  can_manage?: boolean;
  negotiation_connected?: boolean;
};
export type AccessDecision = "approved" | "declined";
type AccessRequestStatus = "pending" | AccessDecision;
export type WorkspaceDirectory = {
  organizations: {
    id: string;
    name: string;
    code: string;
    can_manage: boolean;
    workspaces: {
      id: string;
      name: string;
      scope: Scope;
      can_open: boolean;
      request_status: AccessRequestStatus | null;
    }[];
  }[];
  incoming_requests: {
    workspace_id: string;
    workspace_name: string;
    requester_id: string;
    email: string | null;
  }[];
  outgoing_requests: {
    workspace_id: string;
    status: AccessRequestStatus;
  }[];
  incoming_organization_requests: {
    organization_id: string;
    organization_name: string;
    requester_id: string;
    email: string | null;
  }[];
  outgoing_organization_requests: {
    organization_id: string;
    status: AccessRequestStatus;
  }[];
};
export type WorkspaceActions = {
  createOrganization: (name: string, code: string) => Promise<void>;
  requestOrganizationAccess: (id: string) => Promise<void>;
  decideOrganizationAccess: (
    id: string,
    requester: string,
    decision: AccessDecision,
    workspaceIds: string[],
  ) => Promise<void>;
  createWorkspace: (input: {
    name: string;
    scope: Scope;
    organization_id?: string;
  }) => Promise<void>;
  anchorWorkspace: (id: string, organizationId: string) => Promise<void>;
  requestAccess: (id: string) => Promise<void>;
  grantAccess: (id: string, email: string) => Promise<void>;
  decideAccess: (
    id: string,
    requester: string,
    decision: AccessDecision,
  ) => Promise<void>;
};
export type Session = {
  user: { id: string; email?: string; name: string } | null;
  memberships: Member[];
  google_enabled: boolean;
  demo_enabled: boolean;
  advisor_enabled: boolean;
  billing_enabled: boolean;
  private_persistence?: { status: "disabled" | "available" | "unavailable" };
  workspace_directory?: WorkspaceDirectory;
};
export type Requisition = {
  requisition_id: string;
  status: Status;
  buyer_org_id: string;
  supplier_org_id: string;
  updated_at: string;
  flow_run_id?: string | null;
  run_state?: "CLAIMED" | "RUNNING" | "SUCCEEDED" | "FAILED" | null;
  closed_from_status?: ClosableStatus;
  successor_requisition_id?: string;
  outcome?: string;
  final_terms?: string | null;
  rounds_used?: number;
  buyer_opening_ask?: string;
  escalation_reason?: string | null;
  buyer_brief_url?: string | null;
  supplier_brief_url?: string | null;
  draft_agreement_url?: string | null;
  renegotiated_from_id?: string;
  title?: string;
  part_number?: string;
};
export type CreateInput = {
  supplier_org_id: string;
  buyer_mandate: string;
  buyer_opening_ask?: string;
  buyer_name?: string;
  supplier_name?: string;
  max_rounds: number;
  part_number?: string;
  item_specification?: string;
  agreement_start_date?: string;
  unit_weight_lb?: number;
};
export type QuoteInput = {
  supplier_mandate: string;
  supplier_opening_quote: string;
  supplier_signatory?: string;
};
export type DecisionInput =
  | { decision: "approve"; comment?: string }
  | { decision: "renegotiate"; comment?: string; updated_mandate: string };
export type DocumentKind = "buyer-brief" | "supplier-brief" | "draft-agreement";
export type Agent = {
  id: string;
  name: string;
  description: string;
  transport: string;
  connected: boolean;
  read_only: boolean;
};
export type Adapter = {
  sample: boolean;
  procurement: (member: Member) => ProcurementAdapter;
  agents: (m: Member) => Promise<Agent[]>;
  session: () => Promise<Session>;
  list: (m: Member) => Promise<Requisition[]>;
  get: (m: Member, id: string) => Promise<Requisition>;
  create: (m: Member, data: CreateInput) => Promise<Requisition>;
  quote: (m: Member, id: string, data: QuoteInput) => Promise<Requisition>;
  close: (m: Member, id: string) => Promise<Requisition>;
  restart: (
    m: Member,
    id: string,
  ) => Promise<{ new_requisition_id: string; linkage_warning?: string }>;
  decide: (
    m: Member,
    id: string,
    data: DecisionInput,
    key: string,
  ) => Promise<{
    status: Status;
    new_requisition_id?: string;
    linkage_warning?: string;
  }>;
  chat: (
    m: Member,
    message: string,
    id?: string,
    agentId?: string,
  ) => Promise<{ text: string; tools_used?: number }>;
  document: (
    m: Member,
    id: string,
    kind: DocumentKind,
  ) => Promise<{ blob: Blob; filename: string }>;
  credits: () => number | null;
  logout: () => Promise<void>;
};

export type IntegrationUnit = {
  id: string;
  kind: "oauth" | "mcp";
  scope: Scope;
  environment: "production" | "staging";
  version: number;
  state: "pending" | "configured" | "verified" | "disabled" | "error";
  is_primary: boolean;
  checked_at: string | null;
  error_code: string | null;
  api_origin?: string;
  token_url?: string;
  client_id?: string;
  client_name?: string;
  has_secret: boolean;
  name?: string;
  mcp_endpoint?: string;
  oauth_id?: string;
  server_info: { name: string; version: string } | null;
  tools: { name: string; read_only: boolean; approved: boolean }[];
};
export type IntegrationSettings = {
  organization: { id: string; name: string; code: string };
  available: boolean;
  registration_available: boolean;
  environment: "production" | "staging";
  active_environment: "production" | "staging";
  allowed_origins: string[];
  units: IntegrationUnit[];
};
export type IntegrationVersion = {
  environment: "production" | "staging";
  version: number;
};
export type IntegrationActions = {
  read: (
    id: string,
    environment?: "production" | "staging",
  ) => Promise<IntegrationSettings>;
  registerOAuth: (
    id: string,
    scope: Scope,
    input: IntegrationVersion & { api_origin: string; client_name: string },
  ) => Promise<IntegrationUnit>;
  saveOAuth: (
    id: string,
    scope: Scope,
    input: IntegrationVersion & {
      id?: string;
      api_origin: string;
      client_name: string;
      client_id: string;
      client_secret?: string;
    },
  ) => Promise<IntegrationUnit>;
  deleteUnit: (
    id: string,
    unitId: string,
    input: IntegrationVersion,
  ) => Promise<{ deleted: true }>;
  saveConnector: (
    id: string,
    input: IntegrationVersion & {
      scope: Scope;
      id?: string;
      name: string;
      mcp_endpoint: string;
    },
  ) => Promise<IntegrationUnit>;
  unitAction: (
    id: string,
    unitId: string,
    action: "test" | "disable" | "enable" | "activate",
    input: IntegrationVersion,
  ) => Promise<IntegrationUnit>;
};
