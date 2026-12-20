import { z } from "zod";
import { AppError } from "../contracts.js";

import { snapshotSchema } from "../../shared/private-space-schema.js";
export { snapshotSchema };

const text = (limit) => z.string().max(limit);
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
  const { create, quoteDrafts, mandate, procurement, ...personal } = state;
  return {
    personal,
    commercial: {
      create,
      quoteDrafts,
      mandate,
      ...(procurement && { procurement }),
    },
  };
}
