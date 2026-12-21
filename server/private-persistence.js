import { z } from "zod";
import { AppError } from "./contracts.js";
import { createContextVault } from "./private-persistence/vault.js";
import { createPersistenceService } from "./private-persistence/service.js";

export function privatePersistence(env, namespace) {
  const enabled = env.PRIVATE_PERSISTENCE_ENABLED === "true";
  let service;
  if (enabled) {
    try {
      const keys = JSON.parse(env.PRIVATE_PERSISTENCE_KEYS_JSON ?? "{}");
      const integrationKeys = new Set([
        env.INTEGRATION_ENCRYPTION_KEY,
        ...JSON.parse(env.INTEGRATION_PREVIOUS_ENCRYPTION_KEYS_JSON ?? "[]"),
      ]);
      if (Object.values(keys).some((key) => integrationKeys.has(key)))
        throw Error();
      service = createPersistenceService(
        createContextVault({
          keys,
          activeKey: env.PRIVATE_PERSISTENCE_ACTIVE_KEY,
          namespace,
        }),
        { currentRecord: true },
      );
    } catch {
      /* Misconfiguration disables durable operations, never the rest of the app. */
    }
  }
  const unavailable = () => {
    throw new AppError(
      503,
      "persistence_unavailable",
      "Private saving is unavailable. Your saved work has not been replaced.",
    );
  };
  return {
    async capability(client) {
      if (!enabled) return { status: "disabled" };
      if (!service || !client?.rpc) return { status: "unavailable" };
      try {
        const result = await client.rpc("wc_persistence_ui_ready");
        return {
          status:
            !result.error && result.data?.version === 1
              ? "available"
              : "unavailable",
        };
      } catch {
        return { status: "unavailable" };
      }
    },
    register(app) {
      const root = "/api/private-persistence/current";
      const workspace = (req) => z.uuid().parse(req.get("X-Workspace"));
      const params = (req) => ({
        workspace: workspace(req),
        record: z.uuid().parse(req.params.record),
      });
      const revision = (req) => {
        const value = req.get("If-Match");
        if (!value)
          throw new AppError(
            428,
            "revision_required",
            "Supply the saved revision.",
          );
        if (!/^"(?:0|[1-9][0-9]{0,9})"$/.test(value))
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
          .parse(Number(value.slice(1, -1)));
      };
      app.use("/api/private-persistence", (req, res, next) => {
        res.vary("Cookie");
        res.vary("X-Workspace");
        if (!service) return unavailable();
        next();
      });
      app.get(root, async (req, res) =>
        res.json(
          await service.current(req.authClient, req.userId, workspace(req)),
        ),
      );
      app.put(`${root}/:record`, async (req, res) => {
        const p = params(req),
          rev = revision(req);
        const saved = await service.write(
          req.authClient,
          req.userId,
          p.workspace,
          p.record,
          false,
          rev,
          req.body,
        );
        res
          .set("ETag", `"${saved.revision}"`)
          .status(rev === 0 ? 201 : 200)
          .json(saved);
      });
      app.post(`${root}/:record/reset`, async (req, res) => {
        if (req.body && Object.keys(req.body).length)
          throw new AppError(
            400,
            "invalid_input",
            "Reset requests have no payload.",
          );
        const p = params(req);
        res.json(
          await service.reset(
            req.authClient,
            req.userId,
            p.workspace,
            p.record,
            revision(req),
          ),
        );
      });
      app.use("/api/private-persistence", (req, res) =>
        res.status(404).json({ error: "not_found" }),
      );
    },
  };
}
