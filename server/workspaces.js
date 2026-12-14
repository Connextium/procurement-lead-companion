import { z } from "zod";
import { AppError } from "./contracts.js";

const id = z.uuid();
const name = z.string().trim().min(1).max(120);
const organizationCode = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9-]{2,24}$/);
const scope = z.enum(["buyer", "supplier"]);
const decision = z.enum(["approved", "declined"]);
const requestStatus = z.enum(["pending", "approved", "declined"]);
const workspace = z.object({
  id,
  name,
  scope,
  organization_id: id.nullable(),
  organization_name: z.string().nullable(),
  can_manage: z.boolean(),
});
const directory = z.object({
  organizations: z.array(
    z.object({
      id,
      name,
      code: organizationCode,
      can_manage: z.boolean(),
      workspaces: z.array(
        z.object({
          id,
          name,
          scope,
          can_open: z.boolean(),
          request_status: requestStatus.nullable(),
        }),
      ),
    }),
  ),
  workspaces: z.array(workspace),
  incoming_requests: z.array(
    z.object({
      workspace_id: id,
      workspace_name: name,
      requester_id: id,
      email: z.string().nullable(),
    }),
  ),
  outgoing_requests: z.array(
    z.object({
      workspace_id: id,
      status: requestStatus,
    }),
  ),
  incoming_organization_requests: z.array(
    z.object({
      organization_id: id,
      organization_name: name,
      requester_id: id,
      email: z.string().nullable(),
    }),
  ),
  outgoing_organization_requests: z.array(
    z.object({ organization_id: id, status: requestStatus }),
  ),
});

async function rpc(client, operation, args, optional = false) {
  if (typeof client.rpc !== "function" && optional) return null;
  if (typeof client.rpc === "function") {
    const { data, error } = await client.rpc(`worktime_${operation}`, args);
    if (!error) return data;
    if (optional && error.code === "PGRST202") return null;
    if (/^PT(400|401|403|404|409)$/.test(error.code))
      throw new AppError(
        Number(error.code.slice(2)),
        "workspace_request",
        error.message,
      );
  }
  throw new AppError(
    503,
    "workspace_directory_unavailable",
    "The workspace service is unavailable. Please try again.",
  );
}

export async function readWorktimeDirectory(client) {
  const data = await rpc(client, "directory", undefined, true);
  return data === null ? null : directory.parse(data);
}

export function worktimeMember(space, configured) {
  return {
    key: space.id,
    workspace_id: space.id,
    name: space.name,
    scope: space.scope,
    org_id: space.organization_id,
    organization_name: space.organization_name,
    can_manage: space.can_manage,
    negotiation_connected:
      space.organization_id !== null && configured(space.id),
  };
}

export async function readWorktimeMember(client, key, configured) {
  if (!id.safeParse(key).success) return null;
  const data = await rpc(client, "workspace", { workspace_id: key }, true);
  return data === null
    ? null
    : worktimeMember(workspace.parse(data), configured);
}

export function registerWorkspaceRoutes(app) {
  app.post("/api/organizations", async (req, res) => {
    const input = z
      .strictObject({ name, code: organizationCode })
      .parse(req.body);
    const organizationId = await rpc(req.authClient, "create_organization", {
      organization_name: input.name,
      organization_code: input.code,
    });
    res.status(201).json({ id: organizationId });
  });
  app.post("/api/organizations/:id/access-requests", async (req, res) => {
    await rpc(req.authClient, "request_organization_access", {
      target_organization: id.parse(req.params.id),
    });
    res.sendStatus(204);
  });
  app.patch(
    "/api/organizations/:id/access-requests/:requester",
    async (req, res) => {
      const input = z
        .strictObject({ decision, workspace_ids: z.array(id).default([]) })
        .parse(req.body);
      await rpc(req.authClient, "decide_organization_access", {
        target_organization: id.parse(req.params.id),
        requester: id.parse(req.params.requester),
        decision: input.decision,
        workspace_ids: input.workspace_ids,
      });
      res.sendStatus(204);
    },
  );
  app.post("/api/workspaces", async (req, res) => {
    const input = z
      .strictObject({ name, scope, organization_id: id.nullable().optional() })
      .parse(req.body);
    const workspaceId = await rpc(req.authClient, "create_workspace", {
      workspace_name: input.name,
      workspace_scope: input.scope,
      target_organization: input.organization_id ?? null,
    });
    res.status(201).json({ id: workspaceId });
  });
  app.post("/api/workspaces/:id/anchor", async (req, res) => {
    const input = z.strictObject({ organization_id: id }).parse(req.body);
    await rpc(req.authClient, "anchor_workspace", {
      workspace_id: id.parse(req.params.id),
      target_organization: input.organization_id,
    });
    res.sendStatus(204);
  });
  app.post("/api/workspaces/:id/access-requests", async (req, res) => {
    await rpc(req.authClient, "request_access", {
      target_workspace: id.parse(req.params.id),
    });
    res.sendStatus(204);
  });
  app.post("/api/workspaces/:id/grants", async (req, res) => {
    const input = z.strictObject({ email: z.email().max(254) }).parse(req.body);
    await rpc(req.authClient, "grant_access", {
      target_workspace: id.parse(req.params.id),
      user_email: input.email,
    });
    res.sendStatus(204);
  });
  app.patch(
    "/api/workspaces/:id/access-requests/:requester",
    async (req, res) => {
      const input = z.strictObject({ decision }).parse(req.body);
      await rpc(req.authClient, "decide_access", {
        target_workspace: id.parse(req.params.id),
        requester: id.parse(req.params.requester),
        decision: input.decision,
      });
      res.sendStatus(204);
    },
  );
}
