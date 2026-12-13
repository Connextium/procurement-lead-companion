import { z } from "zod";
import { AppError, safeId } from "./contracts.js";
import { procurementCommand } from "../shared/procurement.js";

export async function procurementRpc(client, operation, args) {
  if (typeof client.rpc === "function") {
    const { data, error } = await client.rpc(
      `worktime_procurement_${operation}`,
      args,
    );
    if (!error) return data;
    if (/^PT(400|401|403|404|409)$/.test(error.code))
      throw new AppError(
        Number(error.code.slice(2)),
        "procurement_request",
        error.message,
      );
  }
  throw new AppError(
    503,
    "procurement_unavailable",
    "The procurement modules need their database migration before they can be used.",
  );
}
export function registerProcurementRoutes(
  app,
  { negotiator, env, fetcher, origin },
) {
  const args = (req) => {
    if (!z.uuid().safeParse(req.workspaceMember.key).success)
      throw new AppError(
        409,
        "managed_workspace_required",
        "Create a managed workspace under Your work to use the procurement modules.",
      );
    return { workspace_id: req.workspaceMember.key };
  };
  app.get("/api/procurement", async (req, res) =>
    res.json(await procurementRpc(req.authClient, "read", args(req))),
  );
  app.post("/api/procurement/commands", async (req, res) => {
    const command = procurementCommand.parse(req.body);
    const result = await procurementRpc(req.authClient, "command", {
      ...args(req),
      command,
    });
    if (command.type === "relationship.invite") {
      let delivery = "not_configured";
      if (env.RELATIONSHIP_EMAIL_FROM && env.RESEND_API_KEY) {
        try {
          const response = await fetcher("https://api.resend.com/emails", {
            method: "POST",
            redirect: "error",
            signal: AbortSignal.timeout(15000),
            headers: {
              Authorization: `Bearer ${env.RESEND_API_KEY}`,
              "Content-Type": "application/json",
              "Idempotency-Key": `relationship-${result.id}`,
            },
            body: JSON.stringify({
              from: env.RELATIONSHIP_EMAIL_FROM,
              to: [command.email],
              subject: "A trading relationship invitation in Work Companion",
              text: `You have been invited to connect with ${req.workspaceMember.organization_name ?? req.workspaceMember.name} as a trading partner. Sign in with ${command.email}, open an organization workspace with the opposite market role, then review the invitation under Suppliers or Customers.\n\n${origin}/#/app/relationships\n\nInvitation: ${result.id}\nExpires in 14 days. Accepting connects your organizations; it does not grant access to either party's private workspace.`,
            }),
          });
          delivery = response.ok ? "sent" : "failed";
        } catch {
          delivery = "failed";
        }
      }
      await procurementRpc(req.authClient, "delivery", {
        ...args(req),
        invitation_id: result.id,
        delivery,
      });
      return res.status(201).json({ ...result, delivery_status: delivery });
    }
    res.json(result);
  });
  app.post("/api/sourcing-events/:id/negotiations", async (req, res) => {
    if (!negotiator.configured(req.workspaceMember))
      throw new AppError(
        409,
        "integration_pending",
        "Connect your organization's negotiation service before starting a negotiation.",
      );
    const input = z
      .strictObject({
        relationship_id: z.uuid(),
        buyer_mandate: z.string().trim().min(1).max(30000),
        buyer_opening_ask: z.string().max(4000),
        max_rounds: z.number().int().min(1).max(10),
        request_id: z.uuid(),
      })
      .parse(req.body);
    const reservation = await procurementRpc(req.authClient, "reserve", {
      ...args(req),
      event_id: z.uuid().parse(req.params.id),
      relationship_id: input.relationship_id,
      request_id: input.request_id,
    });
    if (reservation.requisition_id)
      return res.json({ requisition_id: reservation.requisition_id });
    if (!reservation.created)
      throw new AppError(
        409,
        "reconciliation_required",
        "This start request has already been attempted. Check its recorded session before retrying; an upstream negotiation may exist.",
      );
    let created;
    try {
      created = await negotiator.create(req.workspaceMember, {
        supplier_org_id: reservation.supplier_org_id,
        buyer_mandate: input.buyer_mandate,
        buyer_opening_ask: [reservation.shared_brief, input.buyer_opening_ask]
          .filter(Boolean)
          .join("\n\n"),
        max_rounds: input.max_rounds,
      });
      await procurementRpc(req.authClient, "link", {
        ...args(req),
        request_id: input.request_id,
        requisition_id: safeId(created.requisition_id),
      });
    } catch {
      await procurementRpc(req.authClient, "uncertain", {
        ...args(req),
        request_id: input.request_id,
        known_requisition_id: created?.requisition_id ?? null,
      }).catch(() => {});
      throw new AppError(
        409,
        "reconciliation_required",
        `The start request needs review before another attempt.${created?.requisition_id ? ` Negotiation ${safeId(created.requisition_id)} was created.` : " The negotiation service may have received it."} Refresh Sourcing and check the negotiation list.`,
      );
    }
    res.status(201).json({ requisition_id: created.requisition_id });
  });
}
