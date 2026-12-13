import { z } from "zod";

const text = z.string().trim().min(1);
const id = text.max(160);
export const procurementCommand = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("product.create"),
    code: text.max(100),
    name: text.max(160),
    specification: text.max(10000),
    reason: text.max(1000),
  }),
  z.strictObject({
    type: z.literal("product.revise"),
    product_id: id,
    specification: text.max(10000),
    reason: text.max(1000),
  }),
  z.strictObject({
    type: z.literal("product.approve"),
    product_id: id,
    revision_id: id,
  }),
  z.strictObject({
    type: z.literal("product.withdraw"),
    product_id: id,
    revision_id: id,
  }),
  z.strictObject({
    type: z.literal("relationship.invite"),
    name: text.max(160),
    email: z.email().max(254),
  }),
  z.strictObject({ type: z.literal("relationship.accept"), invitation_id: id }),
  z.strictObject({
    type: z.literal("relationship.decline"),
    invitation_id: id,
  }),
  z.strictObject({ type: z.literal("relationship.revoke"), invitation_id: id }),
  z.strictObject({
    type: z.literal("relationship.suspend"),
    invitation_id: id,
  }),
  z.strictObject({
    type: z.literal("event.create"),
    title: text.max(160),
    requirements: text.max(10000),
    lines: z
      .array(
        z.strictObject({
          product_id: id,
          revision_id: id,
          quantity: z.number().positive().max(1e12),
          unit: text.max(40),
        }),
      )
      .min(1)
      .max(50),
    relationship_ids: z.array(id).min(1).max(50),
  }),
  z.strictObject({
    type: z.literal("event.close"),
    event_id: id,
    reason: text.max(2000),
  }),
  z.strictObject({
    type: z.literal("event.reopen"),
    event_id: id,
    reason: text.max(2000),
  }),
]);
export type ProcurementCommand = z.infer<typeof procurementCommand>;
export type SpecificationRevision = {
  id: string;
  number: number;
  specification: string;
  reason: string;
  status: "draft" | "approved" | "withdrawn";
  created_at: string;
  approved_at?: string;
};
export type Product = {
  id: string;
  code: string;
  name: string;
  revisions: SpecificationRevision[];
};
export type Relationship = {
  id: string;
  name: string;
  email: string;
  status:
    "pending" | "active" | "declined" | "revoked" | "suspended" | "expired";
  direction: "incoming" | "outgoing";
  counterparty_org_id: string | null;
  created_at: string;
  expires_at: string;
  delivery_status: "not_configured" | "sent" | "failed" | "sample";
};
export type SourcingLine = {
  product_id: string;
  revision_id: string;
  code: string;
  name: string;
  revision: number;
  specification: string;
  quantity: number;
  unit: string;
};
export type SourcingSession = {
  id: string;
  requisition_id: string | null;
  relationship_id: string;
  status: "reserved" | "linked" | "uncertain";
  parent_requisition_id?: string;
  created_at: string;
};
export type SourcingEvent = {
  id: string;
  title: string;
  requirements: string;
  revision: number;
  status: "open" | "closed";
  lines: SourcingLine[];
  relationship_ids: string[];
  sessions: SourcingSession[];
  created_at: string;
  closure_reason?: string;
  history: { action: string; reason: string; at: string }[];
};
export type ProcurementData = {
  products: Product[];
  relationships: Relationship[];
  events: SourcingEvent[];
};
export type StartNegotiation = {
  relationship_id: string;
  buyer_mandate: string;
  buyer_opening_ask: string;
  max_rounds: number;
  request_id: string;
};
export type ProcurementAdapter = {
  read: () => Promise<ProcurementData>;
  command: (command: ProcurementCommand) => Promise<void>;
  start: (eventId: string, input: StartNegotiation) => Promise<string>;
};
