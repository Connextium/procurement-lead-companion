import { z } from "zod";
import { AppError } from "../contracts.js";
import { encryptionContext } from "./vault.js";
import {
  privateInput,
  teamInput,
  scopeSchema,
  snapshotSchema,
  splitState,
} from "./contracts.js";

async function rpc(client, name, args) {
  const { data, error } = await client.rpc(`wc_persistence_${name}`, args);
  if (!error) return data;
  const status = /^PT(400|401|403|404|409|410|413)$/.test(error.code)
    ? Number(error.code.slice(2))
    : 503;
  // Database errors may contain SQL or payloads. Never send them to clients or logs.
  const messages = {
    400: "Check the persistence request.",
    401: "Sign in again.",
    403: "This record cannot be changed by this account.",
    404: "Workspace or record unavailable.",
    409: "A newer revision or changed workspace requires reconciliation.",
    410: "This record was deleted or expired.",
    413: "The private storage limit was reached.",
    503: "Private persistence is unavailable.",
  };
  throw new AppError(
    status,
    status === 409 ? "revision_conflict" : "persistence_request",
    messages[status],
  );
}

export function createPersistenceService(
  vault,
  { currentRecord = false } = {},
) {
  async function context(client, userId, workspaceId) {
    const result = scopeSchema.parse(
      await rpc(client, "context", { target_workspace: workspaceId }),
    );
    if (result.actor_id !== userId)
      throw new AppError(401, "session_mismatch", "Sign in again.");
    return result;
  }
  const service = {
    async current(client, userId, workspaceId) {
      await context(client, userId, workspaceId);
      const head = await rpc(client, "ui_current", {
        target_workspace: workspaceId,
      });
      return {
        ...head,
        record:
          head.status === "active"
            ? await service.read(
                client,
                userId,
                workspaceId,
                head.record_id,
                false,
              )
            : null,
      };
    },
    async reset(client, userId, workspaceId, recordId, revision) {
      await context(client, userId, workspaceId);
      return rpc(client, "ui_reset", {
        target_workspace: workspaceId,
        target_record: recordId,
        expected_revision: revision,
      });
    },
    async read(client, userId, workspaceId, recordId, shared) {
      const scope = await context(client, userId, workspaceId);
      const row = await rpc(
        client,
        currentRecord && !shared ? "ui_read" : "read",
        {
          target_workspace: workspaceId,
          target_record: recordId,
          shared,
        },
      );
      if (!row) return null;
      if (
        row.workspace_id !== workspaceId ||
        row.organization_id !== scope.organization_id ||
        row.scope !== scope.scope ||
        row.visibility !== (shared ? "team" : "private") ||
        row.owner_id !== (shared ? null : userId) ||
        row.record_id !== recordId
      )
        throw new AppError(
          503,
          "context_scope_mismatch",
          "Private persistence is unavailable.",
        );
      const aad = (compartment) =>
        encryptionContext(
          scope,
          recordId,
          shared ? "team" : "private",
          row.revision,
          compartment,
        );
      const personal = vault.open(row.context_envelope, aad("personal"));
      const payload = shared
        ? { note: teamInput.shape.note.parse(personal) }
        : {
            state: snapshotSchema.parse({
              ...personal,
              ...vault.open(row.commercial_envelope, aad("commercial")),
            }),
          };
      return { ...payload, revision: row.revision, expires_at: row.expires_at };
    },
    async write(
      client,
      userId,
      workspaceId,
      recordId,
      shared,
      revision,
      raw,
      erase = false,
    ) {
      const scope = await context(client, userId, workspaceId);
      let personal,
        commercial,
        retention = 1;
      if (!erase) {
        const input = (shared ? teamInput : privateInput).parse(raw);
        retention = input.retention_days;
        if (shared) personal = input.note;
        else ({ personal, commercial } = splitState(input.state, scope.scope));
      }
      const aad = (compartment) =>
        encryptionContext(
          scope,
          recordId,
          shared ? "team" : "private",
          revision + 1,
          compartment,
        );
      return rpc(client, currentRecord && !shared ? "ui_write" : "write", {
        target_workspace: workspaceId,
        target_record: recordId,
        shared,
        expected_revision: revision,
        expected_organization: scope.organization_id,
        expected_scope: scope.scope,
        context_envelope: erase ? null : vault.seal(personal, aad("personal")),
        commercial_envelope:
          erase || shared ? null : vault.seal(commercial, aad("commercial")),
        retention_days: retention,
        erase,
      });
    },
  };
  return service;
}

// Mount after getUser authentication and BEFORE the Negotiator integration check.
// Does not trust legacy JSON memberships or any client-supplied tenant/role/user.
export function registerPersistenceRoutes(app, service) {
  const root = "/api/prototype/persistence/:visibility/:record";
  function params(req) {
    const visibility = z.enum(["private", "team"]).parse(req.params.visibility);
    return {
      shared: visibility === "team",
      id: z.uuid().parse(req.params.record),
      workspace: z.uuid().parse(req.get("X-Workspace")),
    };
  }
  function revision(req) {
    const raw = req.get("If-Match");
    if (!raw)
      throw new AppError(
        428,
        "revision_required",
        "Supply the current revision with If-Match.",
      );
    if (!/^"(?:0|[1-9][0-9]{0,9})"$/.test(raw))
      throw new AppError(
        400,
        "invalid_revision",
        "Supply one quoted revision.",
      );
    return z
      .number()
      .int()
      .min(0)
      .max(2147483645)
      .parse(Number(raw.slice(1, -1)));
  }
  app.get(root, async (req, res) => {
    const p = params(req);
    const record = await service.read(
      req.authClient,
      req.userId,
      p.workspace,
      p.id,
      p.shared,
    );
    if (record) res.set("ETag", `"${record.revision}"`);
    res.json({ record });
  });
  app.put(root, async (req, res) => {
    const p = params(req),
      rev = revision(req);
    const saved = await service.write(
      req.authClient,
      req.userId,
      p.workspace,
      p.id,
      p.shared,
      rev,
      req.body,
    );
    res
      .set("ETag", `"${saved.revision}"`)
      .status(rev === 0 ? 201 : 200)
      .json(saved);
  });
  app.delete(root, async (req, res) => {
    const p = params(req),
      rev = revision(req);
    if (req.body !== undefined && Object.keys(req.body).length)
      throw new AppError(
        400,
        "invalid_input",
        "Delete requests have no payload.",
      );
    const removed = await service.write(
      req.authClient,
      req.userId,
      p.workspace,
      p.id,
      p.shared,
      rev,
      null,
      true,
    );
    res.set("ETag", `"${removed.revision}"`).json(removed);
  });
}
