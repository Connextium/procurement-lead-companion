import { z } from "zod";
const text = (limit) => z.string().max(limit);
export const procurementDraftSchema = z.strictObject({
  page: z.enum(["sourcing", "products", "relationships"]),
  form: z
    .enum([
      "product",
      "revision",
      "invite",
      "event",
      "start",
      "close",
      "reopen",
    ])
    .nullable(),
  productId: text(160).nullable(),
  eventId: text(160).nullable(),
  search: text(300),
  fields: z.strictObject({
    code: text(200),
    name: text(200),
    specification: text(30000),
    reason: text(4000),
    email: text(320),
    title: text(200),
    requirements: text(30000),
    relationship_id: text(160),
    buyer_mandate: text(30000),
    buyer_opening_ask: text(30000),
    max_rounds: z.number(),
  }),
  lines: z
    .array(
      z.strictObject({
        product_id: text(160),
        revision_id: text(160),
        quantity: z.number(),
        unit: text(80),
      }),
    )
    .max(100),
  suppliers: z.array(text(160)).max(100),
  requestId: z.uuid(),
});
const message = z.strictObject({
  id: text(80),
  role: z.enum(["user", "assistant"]),
  text: text(40000),
  tools: z.number().optional(),
  agentName: text(120).optional(),
});
export const snapshotSchema = z.strictObject({
  version: z.literal(1),
  page: z.enum([
    "home",
    "chat",
    "requisitions",
    "sourcing",
    "orders",
    "products",
    "relationships",
    "documents",
    "agents",
    "credits",
    "settings",
  ]),
  selectedId: text(160).optional(),
  chat: z.array(message).max(100),
  advisorThreads: z
    .record(text(160), z.array(message).max(100))
    .refine((v) => Object.keys(v).length <= 30),
  chatInput: text(4000),
  advisorInput: text(4000),
  create: z.strictObject({
    supplier_org_id: text(100),
    buyer_mandate: text(30000),
    buyer_opening_ask: text(30000).optional(),
    max_rounds: z.number().int().min(1).max(10),
    part_number: text(200).optional(),
    item_specification: text(10000).optional(),
    buyer_name: text(100).optional(),
    supplier_name: text(100).optional(),
    agreement_start_date: z.iso.date().optional(),
    unit_weight_lb: z.number().positive().optional(),
  }),
  quoteDrafts: z
    .record(
      text(160),
      z.strictObject({
        supplier_mandate: text(30000),
        supplier_opening_quote: text(30000),
        supplier_signatory: text(120).optional(),
      }),
    )
    .refine((v) => Object.keys(v).length <= 50),
  procurement: procurementDraftSchema.optional(),
  reviewNote: text(4000),
  mandate: text(30000),
  reviewCaseId: text(160).optional(),
  reviewMode: z.enum(["approve", "renegotiate"]).optional(),
  decisionKey: z.uuid().optional(),
  agentId: text(40),
  search: text(300),
  statusFilter: text(80),
});
