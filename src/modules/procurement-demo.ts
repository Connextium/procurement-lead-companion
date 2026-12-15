import {
  procurementCommand,
  type ProcurementData,
  type ProcurementAdapter,
  type SourcingEvent,
  type StartNegotiation,
} from "../procurement.ts";
import type { Member } from "../types.ts";

// Synthetic data only. Connected modules are persisted by authenticated database functions.
export function createDemoProcurement(
  members: Member[],
  storage: Pick<Storage, "getItem" | "setItem">,
  start: (
    member: Member,
    event: SourcingEvent,
    input: StartNegotiation,
    supplier: string,
  ) => Promise<string>,
) {
  const key = "work-companion.demo-procurement.v1";
  let data: Record<string, ProcurementData> = {};
  try {
    data = JSON.parse(storage.getItem(key) ?? "{}");
  } catch {}
  const state = (m: Member) =>
    (data[m.key] ??= { products: [], relationships: [], events: [] });
  const save = () => storage.setItem(key, JSON.stringify(data));
  const now = () => new Date().toISOString();
  const uid = () => crypto.randomUUID();
  const adapterFor = (member: Member): ProcurementAdapter => ({
    read: async () => {
      const d = state(member);
      if (member.scope !== "supplier") return structuredClone(d);
      const acceptedLinks = new Set(
        d.relationships
          .filter((r) => r.status === "active" || r.status === "suspended")
          .map((r) => r.id),
      );
      const events = members
        .filter((m) => m.scope === "buyer")
        .flatMap((m) => data[m.key]?.events ?? [])
        .flatMap((event) => {
          const relationshipIds = event.relationship_ids.filter((id) =>
            acceptedLinks.has(id),
          );
          if (!relationshipIds.length) return [];
          return [
            {
              ...event,
              relationship_ids: relationshipIds,
              lines: event.lines.map(
                ({ product_id, revision_id, ...line }) => line,
              ),
              sessions: event.sessions.filter(
                (s) =>
                  s.status === "linked" &&
                  s.requisition_id &&
                  relationshipIds.includes(s.relationship_id),
              ),
              history: [],
              closure_reason: undefined,
            },
          ];
        })
        .sort((a, b) => b.created_at.localeCompare(a.created_at));
      return structuredClone({ ...d, events });
    },
    command: async (raw) => {
      const c = procurementCommand.parse(raw);
      const d = state(member);
      if (c.type.startsWith("relationship.") && member.can_manage === false)
        throw Error("The workspace owner manages trading relationships.");
      if (c.type === "product.create") {
        if (
          d.products.some((p) => p.code.toLowerCase() === c.code.toLowerCase())
        )
          throw Error("This product code already exists.");
        d.products.unshift({
          id: uid(),
          code: c.code,
          name: c.name,
          revisions: [
            {
              id: uid(),
              number: 1,
              specification: c.specification,
              reason: c.reason,
              status: "draft",
              created_at: now(),
            },
          ],
        });
      } else if (
        c.type === "product.revise" ||
        c.type === "product.approve" ||
        c.type === "product.withdraw"
      ) {
        const p = d.products.find((p) => p.id === c.product_id);
        if (!p) throw Error("Product unavailable.");
        if (c.type === "product.revise")
          p.revisions.unshift({
            id: uid(),
            number: Math.max(...p.revisions.map((r) => r.number)) + 1,
            specification: c.specification,
            reason: c.reason,
            status: "draft",
            created_at: now(),
          });
        else {
          const r = p.revisions.find((r) => r.id === c.revision_id);
          if (
            !r ||
            r.status !== (c.type === "product.approve" ? "draft" : "approved")
          )
            throw Error("Refresh this revision before changing its status.");
          r.status = c.type === "product.approve" ? "approved" : "withdrawn";
          if (r.status === "approved") r.approved_at = now();
        }
      } else if (c.type === "relationship.invite") {
        if (!member.org_id)
          throw Error("Use an organization workspace to invite a partner.");
        if (
          d.relationships.some(
            (r) =>
              r.email === c.email.toLowerCase() &&
              ["pending", "active"].includes(r.status),
          )
        )
          throw Error("An invitation already exists for this email.");
        // Demo recipient is deliberately selected from synthetic memberships, never a real email recipient.
        const target = members.find(
          (m) => m.org_id !== member.org_id && m.scope !== member.scope,
        );
        const r = {
          id: uid(),
          name: c.name,
          email: c.email.toLowerCase(),
          status: "pending" as const,
          direction: "outgoing" as const,
          counterparty_org_id: null,
          created_at: now(),
          expires_at: new Date(Date.now() + 14 * 86400000).toISOString(),
          delivery_status: "sample" as const,
        };
        d.relationships.unshift(r);
        if (target)
          state(target).relationships.unshift({
            ...r,
            name: member.organization_name ?? member.name,
            direction: "incoming",
            counterparty_org_id: member.org_id,
          });
      } else if (
        c.type === "relationship.accept" ||
        c.type === "relationship.decline" ||
        c.type === "relationship.revoke" ||
        c.type === "relationship.suspend"
      ) {
        const r = d.relationships.find((r) => r.id === c.invitation_id);
        if (!r) throw Error("Invitation unavailable.");
        if (
          (c.type === "relationship.accept" ||
            c.type === "relationship.decline") &&
          (r.direction !== "incoming" ||
            r.status !== "pending" ||
            Date.parse(r.expires_at) < Date.now())
        )
          throw Error("This invitation is no longer available.");
        if (
          c.type === "relationship.revoke" &&
          (r.direction !== "outgoing" || r.status !== "pending")
        )
          throw Error("Only pending invitations can be revoked.");
        if (c.type === "relationship.suspend" && r.status !== "active")
          throw Error("Only active relationships can be suspended.");
        for (const [k, v] of Object.entries(data))
          for (const link of v.relationships.filter((l) => l.id === r.id)) {
            link.status =
              c.type === "relationship.accept"
                ? "active"
                : c.type === "relationship.decline"
                  ? "declined"
                  : c.type === "relationship.revoke"
                    ? "revoked"
                    : "suspended";
            if (c.type === "relationship.accept" && k !== member.key)
              link.counterparty_org_id = member.org_id;
          }
      } else if (c.type === "event.create") {
        if (member.scope !== "buyer" || !member.org_id)
          throw Error(
            "Use a Buyer organization workspace to create a sourcing event.",
          );
        const lines = c.lines.map((l) => {
          const p = d.products.find((p) => p.id === l.product_id);
          const r = p?.revisions.find(
            (r) => r.id === l.revision_id && r.status === "approved",
          );
          if (!p || !r)
            throw Error("Every line needs an approved specification.");
          return {
            ...l,
            code: p.code,
            name: p.name,
            revision: r.number,
            specification: r.specification,
          };
        });
        if (
          c.relationship_ids.some(
            (id) =>
              !d.relationships.some(
                (r) => r.id === id && r.status === "active",
              ),
          )
        )
          throw Error("Choose active trading relationships.");
        d.events.unshift({
          id: uid(),
          title: c.title,
          requirements: c.requirements,
          revision: 1,
          status: "open",
          lines,
          relationship_ids: c.relationship_ids,
          sessions: [],
          created_at: now(),
          history: [
            {
              action: "created",
              reason: "Specification revisions captured",
              at: now(),
            },
          ],
        });
      } else if (c.type === "event.close" || c.type === "event.reopen") {
        const e = d.events.find((e) => e.id === c.event_id);
        if (!e) throw Error("Event unavailable.");
        if (e.status !== (c.type === "event.close" ? "open" : "closed"))
          throw Error("Refresh the event first.");
        e.status = c.type === "event.close" ? "closed" : "open";
        e.closure_reason = c.type === "event.close" ? c.reason : undefined;
        e.history.push({ action: c.type, reason: c.reason, at: now() });
      }
      save();
    },
    start: async (eventId, input) => {
      const d = state(member);
      const e = d.events.find((e) => e.id === eventId);
      const r = d.relationships.find((r) => r.id === input.relationship_id);
      if (
        member.scope !== "buyer" ||
        !e ||
        e.status !== "open" ||
        !e.relationship_ids.includes(input.relationship_id) ||
        r?.status !== "active" ||
        !r.counterparty_org_id
      )
        throw Error("Choose an open event and active supplier.");
      const existing = e.sessions.find((s) => s.relationship_id === r.id);
      if (existing)
        throw Error(
          "This supplier has a session. Re-negotiate from its outcome.",
        );
      const id = await start(member, e, input, r.counterparty_org_id);
      e.sessions.push({
        id: input.request_id,
        requisition_id: id,
        relationship_id: r.id,
        status: "linked",
        created_at: now(),
      });
      save();
      return id;
    },
  });
  return Object.assign(adapterFor, {
    successor: (previous: string, next?: string) => {
      for (const d of Object.values(data))
        for (const event of d.events) {
          const parent = event.sessions.find(
            (s) => s.requisition_id === previous,
          );
          if (!parent) continue;
          if (event.status !== "open")
            throw Error("Reopen the sourcing event before re-negotiating.");
          if (next && !event.sessions.some((s) => s.requisition_id === next))
            event.sessions.push({
              id: uid(),
              relationship_id: parent.relationship_id,
              requisition_id: next,
              parent_requisition_id: previous,
              status: "linked",
              created_at: now(),
            });
        }
      save();
    },
  });
}
