import { z } from "zod";
import { AppError } from "../../server/contracts.js";

const text = (limit) => z.string().max(limit);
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
  reviewNote: text(4000),
  mandate: text(30000),
  reviewCaseId: text(160).optional(),
  reviewMode: z.enum(["approve", "renegotiate"]).optional(),
  decisionKey: z.uuid().optional(),
  agentId: text(40),
  search: text(300),
  statusFilter: text(80),
});
export const privateInput = z.strictObject({
  state: snapshotSchema,
  retention_days: z.number().int().min(1).max(30).default(30),
});
export const teamInput = z.strictObject({
  confirm_share: z.literal(true),
  note: z.strictObject({ title: text(120).min(1), body: text(6000).min(1) }),
  retention_days: z.number().int().min(1).max(90).default(90),
});
export const scopeSchema = z.strictObject({
  actor_id: z.uuid(),
  workspace_id: z.uuid(),
  organization_id: z.uuid().nullable(),
  scope: z.enum(["buyer", "supplier"]),
  can_manage: z.boolean(),
});
export function splitState(state, scope) {
  if (Buffer.byteLength(JSON.stringify(state), "utf8") > 262144)
    throw new AppError(
      413,
      "context_limit",
      "Keep each private context below 256 KiB.",
    );
  if (
    (scope === "buyer" && Object.keys(state.quoteDrafts).length) ||
    (scope === "supplier" &&
      Object.entries(state.create).some(
        ([key, value]) =>
          key !== "max_rounds" && value !== undefined && value !== "",
      ))
  )
    throw new AppError(
      400,
      "role_mismatch",
      "Use drafts for the current workspace role.",
    );
  const { create, quoteDrafts, mandate, ...personal } = state;
  return { personal, commercial: { create, quoteDrafts, mandate } };
}
