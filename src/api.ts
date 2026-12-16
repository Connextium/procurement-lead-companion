import type {
  Adapter,
  Member,
  Session,
  WorkspaceActions,
  IntegrationActions,
} from "./types";

export const signedOutSession: Session = {
  user: null,
  memberships: [],
  google_enabled: false,
  demo_enabled: false,
  advisor_enabled: false,
  billing_enabled: false,
};

export function createLiveAdapter({ standaloneDemo = false } = {}): Adapter & {
  workspaceActions: WorkspaceActions;
  integrationActions: IntegrationActions;
} {
  function fetchWorkspace(
    path: string,
    member?: Member,
    options: RequestInit = {},
  ) {
    return fetch(`/api${path}`, {
      credentials: "same-origin",
      ...options,
      headers: {
        ...(options.body ? { "Content-Type": "application/json" } : {}),
        ...(member ? { "X-Workspace": member.key } : {}),
        ...options.headers,
      },
      signal: AbortSignal.timeout(60000),
    });
  }
  async function checkedResponse(r: Response) {
    if (!r.ok) {
      const body = await r.json().catch(() => null);
      throw new Error(body?.message ?? "The request could not be completed.");
    }
    return r;
  }
  async function request(path: string, member?: Member, options?: RequestInit) {
    return checkedResponse(await fetchWorkspace(path, member, options));
  }
  const change = async (path: string, body?: object, method = "POST") => {
    await request(path, undefined, {
      method,
      ...(body && { body: JSON.stringify(body) }),
    });
  };
  const workspacePath = (id: string) => `/workspaces/${encodeURIComponent(id)}`;
  const organizationPath = (id: string) =>
    `/organizations/${encodeURIComponent(id)}`;
  return {
    sample: false,
    procurement: (member) => ({
      read: async () => (await request("/procurement", member)).json(),
      command: async (command) => {
        await request("/procurement/commands", member, {
          method: "POST",
          body: JSON.stringify(command),
        });
      },
      start: async (id, input) =>
        (
          await (
            await request(
              `/sourcing-events/${encodeURIComponent(id)}/negotiations`,
              member,
              { method: "POST", body: JSON.stringify(input) },
            )
          ).json()
        ).requisition_id,
    }),
    integrationActions: {
      read: async (id, environment) =>
        (
          await request(
            `${organizationPath(id)}/integrations/negotiator${environment ? `?environment=${environment}` : ""}`,
          )
        ).json(),
      registerOAuth: async (id, role, input) =>
        (
          await request(
            `${organizationPath(id)}/integrations/negotiator/oauth/${role}/register`,
            undefined,
            { method: "POST", body: JSON.stringify(input) },
          )
        ).json(),
      saveOAuth: async (id, role, input) =>
        (
          await request(
            `${organizationPath(id)}/integrations/negotiator/oauth/${role}`,
            undefined,
            { method: "PUT", body: JSON.stringify(input) },
          )
        ).json(),
      deleteUnit: async (id, unitId, input) =>
        (
          await request(
            `${organizationPath(id)}/integrations/negotiator/units/${encodeURIComponent(unitId)}`,
            undefined,
            { method: "DELETE", body: JSON.stringify(input) },
          )
        ).json(),
      saveConnector: async (id, input) =>
        (
          await request(
            `${organizationPath(id)}/integrations/negotiator/connectors`,
            undefined,
            { method: "PUT", body: JSON.stringify(input) },
          )
        ).json(),
      unitAction: async (id, unitId, action, input) =>
        (
          await request(
            `${organizationPath(id)}/integrations/negotiator/units/${encodeURIComponent(unitId)}/${action}`,
            undefined,
            { method: "POST", body: JSON.stringify(input) },
          )
        ).json(),
    },
    workspaceActions: {
      createOrganization: (name, code) =>
        change("/organizations", { name, code }),
      requestOrganizationAccess: (id) =>
        change(`${organizationPath(id)}/access-requests`),
      decideOrganizationAccess: (id, requester, decision, workspace_ids) =>
        change(
          `${organizationPath(id)}/access-requests/${encodeURIComponent(requester)}`,
          { decision, workspace_ids },
          "PATCH",
        ),
      createWorkspace: (input) => change("/workspaces", input),
      anchorWorkspace: (id, organization_id) =>
        change(`${workspacePath(id)}/anchor`, { organization_id }),
      requestAccess: (id) => change(`${workspacePath(id)}/access-requests`),
      grantAccess: (id, email) =>
        change(`${workspacePath(id)}/grants`, { email }),
      decideAccess: (id, requester, decision) =>
        change(
          `${workspacePath(id)}/access-requests/${encodeURIComponent(requester)}`,
          { decision },
          "PATCH",
        ),
    },
    agents: async (m) => (await (await request("/agents", m)).json()).agents,
    session: async () => {
      const r = await fetchWorkspace("/session");
      if (
        standaloneDemo &&
        (r.status === 404 ||
          (r.ok && r.headers.get("Content-Type")?.startsWith("text/html")))
      )
        return { ...signedOutSession, demo_enabled: true };
      return (await checkedResponse(r)).json();
    },
    list: async (m) =>
      (await (await request("/requisitions", m)).json()).requisitions,
    get: async (m, id) =>
      (await request(`/requisitions/${encodeURIComponent(id)}`, m)).json(),
    create: async (m, data) =>
      (
        await request("/requisitions", m, {
          method: "POST",
          body: JSON.stringify(data),
        })
      ).json(),
    quote: async (m, id, data) =>
      (
        await request(`/requisitions/${encodeURIComponent(id)}/quote`, m, {
          method: "POST",
          body: JSON.stringify(data),
        })
      ).json(),
    close: async (m, id) =>
      (
        await request(`/requisitions/${encodeURIComponent(id)}/close`, m, {
          method: "POST",
        })
      ).json(),
    restart: async (m, id) =>
      (
        await request(`/requisitions/${encodeURIComponent(id)}/restart`, m, {
          method: "POST",
        })
      ).json(),
    decide: async (m, id, data, key) =>
      (
        await request(`/requisitions/${encodeURIComponent(id)}/decision`, m, {
          method: "POST",
          body: JSON.stringify(data),
          headers: { "Idempotency-Key": key },
        })
      ).json(),
    chat: async (m, message, id, agentId) =>
      (
        await request("/advisor", m, {
          method: "POST",
          body: JSON.stringify({
            message,
            ...(id ? { requisition_id: id } : {}),
            ...(agentId ? { agent_id: agentId } : {}),
          }),
        })
      ).json(),
    document: async (m, id, kind) => {
      const r = await request(
        `/requisitions/${encodeURIComponent(id)}/documents/${kind}`,
        m,
      );
      return { blob: await r.blob(), filename: `${kind}.docx` };
    },
    credits: () => null,
    logout: async () => {
      await request("/auth/logout", undefined, { method: "POST" });
    },
  };
}
