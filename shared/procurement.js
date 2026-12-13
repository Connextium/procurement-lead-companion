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
