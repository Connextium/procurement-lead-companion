import { z } from "zod";

export const TEST_BUYER_ISA = "BUYERTEST01";
export const TEST_SUPPLIER_ISA = "SUPPLIERTEST01";

// A deliberately bounded, browser-only interchange. These schemas are not an
// Orderful API contract, and approval here cannot authorize a real order.
const identifier = z.string().regex(/^[A-Z0-9-]{1,30}$/);
const cents = z.number().int().min(0).max(100_000_000);
const positiveCents = cents.min(1);
const isoDate = z.iso.date();
const lineSchema = z.strictObject({
  lineNumber: identifier,
  buyerItem: identifier,
  supplierItem: identifier,
  quantity: z.number().int().min(1).max(100_000),
  unit: z.literal("EA"),
  unitPriceCents: positiveCents,
  deliveryDate: isoDate,
});
const termsSchema = z.strictObject({
  currency: z.literal("CAD"),
  shipTo: identifier,
  paymentDays: z.number().int().min(1).max(120),
  freightCents: cents,
  taxCents: cents,
  lines: z.array(lineSchema).min(1).max(20),
});
export const orderSchema = termsSchema.extend({
  purchaseOrderNumber: identifier,
  orderVersion: z.number().int().min(1).max(9999),
  orderDate: isoDate,
  agreementId: identifier,
  agreementVersion: z.number().int().positive(),
  specificationVersion: identifier,
});
export type PurchaseOrder = z.infer<typeof orderSchema>;
export type OrderLine = PurchaseOrder["lines"][number];
const ackLineSchema = lineSchema.extend({
  status: z.enum(["accepted", "changed", "backordered", "rejected"]),
  backorderedQuantity: z.number().int().min(0).max(100_000),
});
export const acknowledgmentSchema = z.strictObject({
  type: z.literal("855_PURCHASE_ORDER_ACKNOWLEDGMENT"),
  stream: z.literal("test"),
  senderId: z.literal(TEST_SUPPLIER_ISA),
  receiverId: z.literal(TEST_BUYER_ISA),
  transactionId: identifier,
  message: termsSchema.extend({
    purchaseOrderNumber: identifier,
    orderVersion: z.number().int().positive(),
    status: z.enum(["accepted", "changed", "rejected"]),
    lines: z.array(ackLineSchema).min(1).max(20),
  }),
});
export type Acknowledgment = z.infer<typeof acknowledgmentSchema>;
const purchaseOrderMessageSchema = z.strictObject({
  type: z.literal("850_PURCHASE_ORDER"),
  stream: z.literal("test"),
  senderId: z.literal(TEST_BUYER_ISA),
  receiverId: z.literal(TEST_SUPPLIER_ISA),
  transactionId: identifier,
  purpose: z.enum(["original", "localReplacement"]),
  message: orderSchema,
});
export type PurchaseOrderMessage = z.infer<typeof purchaseOrderMessageSchema>;
export type SupplierScenario = "exact" | "changed" | "partial" | "rejected";
export type ProofActor = {
  ownerKey: string;
  userId: string;
  name: string;
  scope: "buyer" | "supplier";
};
const approvalSchema = z.strictObject({
  ownerKey: z.string(),
  userId: z.string(),
  name: z.string(),
  approvedAt: z.iso.datetime(),
  expiresAt: z.iso.datetime(),
  snapshot: orderSchema,
});
const reviewSchema = z.strictObject({
  decision: z.enum(["correction", "reject", "revise"]),
  note: z.string().trim().min(1).max(1000),
  actor: z.string(),
  at: z.iso.datetime(),
  responseId: identifier,
});
const attemptSchema = z.strictObject({
  order: orderSchema,
  approval: approvalSchema.nullable(),
  dispatch: z
    .strictObject({
      document: purchaseOrderMessageSchema,
      x12: z.string().max(20000),
      at: z.iso.datetime(),
    })
    .nullable(),
  response: acknowledgmentSchema.nullable(),
  review: reviewSchema.nullable(),
});
export const proofStateSchema = z.strictObject({
  version: z.literal(1),
  ownerKey: z.string(),
  sequence: z.number().int().min(1).max(9999),
  current: attemptSchema,
  history: z.array(attemptSchema).max(20),
  events: z
    .array(
      z.strictObject({
        at: z.iso.datetime(),
        actor: z.string(),
        action: z.string(),
        orderVersion: z.number().int().positive(),
        reference: z.string().optional(),
      }),
    )
    .max(200),
});
export type ProofState = z.infer<typeof proofStateSchema>;
export type ProofCommand =
  | { type: "edit"; order: PurchaseOrder }
  | { type: "approve" }
  | { type: "release" }
  | { type: "simulate"; scenario: SupplierScenario }
  | {
      type: "review";
      decision: "correction" | "reject" | "revise";
      note: string;
    };

export const money = (value: number) =>
  new Intl.NumberFormat("en-CA", {
    style: "currency",
    currency: "CAD",
    currencyDisplay: "code",
  }).format(value / 100);
export const orderTotal = (order: z.infer<typeof termsSchema>) => {
  const total =
    order.lines.reduce(
      (sum, line) => sum + line.quantity * line.unitPriceCents,
      0,
    ) +
    order.freightCents +
    order.taxCents;
  if (!Number.isSafeInteger(total)) throw Error("Order total is out of range.");
  return total;
};
export const dateDifference = (from: string, to: string) =>
  (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000;
const addDays = (date: string, days: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * 86400000)
    .toISOString()
    .slice(0, 10);

export function validateOrder(input: unknown): PurchaseOrder {
  const order = orderSchema.parse(input);
  if (
    new Set(order.lines.map((line) => line.lineNumber)).size !==
    order.lines.length
  )
    throw Error("Order line numbers must be unique.");
  orderTotal(order);
  if (order.freightCents !== 0 || order.taxCents !== 0)
    throw Error(
      "This proof requires included freight and the synthetic zero-tax fixture.",
    );
  if (order.lines.some((line) => line.deliveryDate < order.orderDate))
    throw Error("Delivery cannot precede the PO date.");
  return order;
}
export function seedProof(ownerKey: string): ProofState {
  return {
    version: 1,
    ownerKey,
    sequence: 1,
    current: {
      order: {
        purchaseOrderNumber: "POC-EDI-001",
        orderVersion: 1,
        orderDate: "2026-12-22",
        agreementId: "AGR-EDI-001",
        agreementVersion: 3,
        specificationVersion: "PACKAGING-V1",
        currency: "CAD",
        shipTo: "BUYER-WH-01",
        paymentDays: 30,
        freightCents: 0,
        taxCents: 0,
        lines: [
          {
            lineNumber: "1",
            buyerItem: "CARTON-01",
            supplierItem: "BOX-A",
            quantity: 1000,
            unit: "EA",
            unitPriceCents: 240,
            deliveryDate: "2027-01-29",
          },
          {
            lineNumber: "2",
            buyerItem: "LINER-01",
            supplierItem: "INSERT-B",
            quantity: 200,
            unit: "EA",
            unitPriceCents: 800,
            deliveryDate: "2027-01-29",
          },
        ],
      },
      approval: null,
      dispatch: null,
      response: null,
      review: null,
    },
    history: [],
    events: [],
  };
}

export type Difference = {
  field: string;
  approved: string;
  supplier: string;
  impact?: string;
};
export function compare855(orderInput: PurchaseOrder, input: unknown) {
  const order = validateOrder(orderInput);
  const ack = acknowledgmentSchema.parse(input);
  const response = ack.message;
  if (
    response.purchaseOrderNumber !== order.purchaseOrderNumber ||
    response.orderVersion !== order.orderVersion
  )
    throw Error("The 855 does not reference this released PO version.");
  if (
    new Set(response.lines.map((line) => line.lineNumber)).size !==
    response.lines.length
  )
    throw Error("The 855 contains duplicate line references.");
  const differences: Difference[] = [];
  const check = (
    field: string,
    approved: string | number,
    supplier: string | number,
    impact?: string,
  ) => {
    if (approved !== supplier)
      differences.push({
        field,
        approved: String(approved),
        supplier: String(supplier),
        ...(impact ? { impact } : {}),
      });
  };
  check("Order response", "accepted", response.status);
  check("Currency", order.currency, response.currency);
  check("Ship-to", order.shipTo, response.shipTo);
  check("Payment days", order.paymentDays, response.paymentDays);
  check("Freight", money(order.freightCents), money(response.freightCents));
  check("Tax", money(order.taxCents), money(response.taxCents));
  for (const line of order.lines) {
    const received = response.lines.find(
      (item) => item.lineNumber === line.lineNumber,
    );
    const prefix = `Line ${line.lineNumber}`;
    if (!received) {
      differences.push({
        field: prefix,
        approved: "Included",
        supplier: "Missing",
      });
      continue;
    }
    check(`${prefix} response`, "accepted", received.status);
    check(`${prefix} buyer item`, line.buyerItem, received.buyerItem);
    check(`${prefix} supplier item`, line.supplierItem, received.supplierItem);
    check(`${prefix} unit`, line.unit, received.unit);
    check(`${prefix} quantity`, line.quantity, received.quantity);
    check(`${prefix} backordered quantity`, 0, received.backorderedQuantity);
    check(
      `${prefix} unit price`,
      money(line.unitPriceCents),
      money(received.unitPriceCents),
      `${money((received.unitPriceCents - line.unitPriceCents) * line.quantity)} at ordered quantity`,
    );
    const days = dateDifference(line.deliveryDate, received.deliveryDate);
    check(
      `${prefix} delivery`,
      line.deliveryDate,
      received.deliveryDate,
      `${Math.abs(days)} calendar days ${days >= 0 ? "later" : "earlier"}`,
    );
  }
  for (const line of response.lines) {
    if (!order.lines.some((item) => item.lineNumber === line.lineNumber))
      differences.push({
        field: `Line ${line.lineNumber}`,
        approved: "Not ordered",
        supplier: "Additional line",
      });
  }
  return {
    exact: differences.length === 0,
    differences,
    amountDifferenceCents: orderTotal(response) - orderTotal(order),
    latestDeliveryDelta: Math.max(
      ...order.lines.map((line) => {
        const received = response.lines.find(
          (item) => item.lineNumber === line.lineNumber,
        );
        return received
          ? dateDifference(line.deliveryDate, received.deliveryDate)
          : 0;
      }),
    ),
  };
}

const decimal = (value: number) => (value / 100).toFixed(2);
// Restricted X12 004010 fixture, test indicator T. Partner certification and
// generalized X12 parsing are deliberately outside this local proof.
export function generate850(
  orderInput: PurchaseOrder,
  sequence: number,
  at: string,
  replacement = false,
) {
  const order = validateOrder(orderInput);
  if (!Number.isInteger(sequence) || sequence < 1 || sequence > 9999)
    throw Error("Invalid interchange sequence.");
  const stamp = new Date(at).toISOString().replace(/[-:]/g, "");
  const day = stamp.slice(0, 8);
  const time = stamp.slice(9, 13);
  const control = String(sequence).padStart(9, "0");
  const transaction = String(sequence).padStart(4, "0");
  const segments = [
    `ST*850*${transaction}`,
    `BEG*${replacement ? "05" : "00"}*SA*${order.purchaseOrderNumber}**${order.orderDate.replaceAll("-", "")}`,
    `CUR*BY*${order.currency}`,
    `REF*CT*${order.agreementId}`,
    `REF*ZZ*AGREEMENT-V${order.agreementVersion}`,
    `REF*ZZ*${order.specificationVersion}`,
    `REF*ZZ*LOCAL-VERSION-${order.orderVersion}`,
    `ITD*01*3*****${order.paymentDays}`,
    `N1*BY*BUYER TEST*92*BUYER-TEST-01`,
    `N1*SU*SUPPLIER TEST*92*SUPPLIER-TEST-01`,
    `N1*ST*TEST WAREHOUSE*92*${order.shipTo}`,
    "N3*1 TEST WAY",
    "N4*TEST CITY*BC*V0V0V0*CA",
    ...order.lines.flatMap((line) => [
      `PO1*${line.lineNumber}*${line.quantity}*${line.unit}*${decimal(line.unitPriceCents)}**BP*${line.buyerItem}*VP*${line.supplierItem}`,
      `DTM*002*${line.deliveryDate.replaceAll("-", "")}`,
    ]),
    `CTT*${order.lines.length}`,
    `AMT*TT*${decimal(orderTotal(order))}`,
  ];
  segments.push(`SE*${segments.length + 1}*${transaction}`);
  const x12 =
    [
      `ISA*00*          *00*          *ZZ*${TEST_BUYER_ISA.padEnd(15)}*ZZ*${TEST_SUPPLIER_ISA.padEnd(15)}*${day.slice(2)}*${time}*U*00401*${control}*0*T*:`,
      `GS*PO*${TEST_BUYER_ISA}*${TEST_SUPPLIER_ISA}*${day}*${time}*${sequence}*X*004010`,
      ...segments,
      `GE*1*${sequence}`,
      `IEA*1*${control}`,
    ].join("~\n") + "~\n";
  const document = purchaseOrderMessageSchema.parse({
    type: "850_PURCHASE_ORDER",
    stream: "test",
    senderId: TEST_BUYER_ISA,
    receiverId: TEST_SUPPLIER_ISA,
    transactionId: `LOCAL-850-${sequence}`,
    purpose: replacement ? "localReplacement" : "original",
    message: order,
  });
  return { document, x12 };
}

export function simulateSupplier(
  serialized850: string,
  scenario: SupplierScenario,
  sequence: number,
): Acknowledgment {
  const incoming = purchaseOrderMessageSchema.parse(JSON.parse(serialized850));
  const order = validateOrder(incoming.message);
  if (!["exact", "changed", "partial", "rejected"].includes(scenario))
    throw Error("Unknown supplier scenario.");
  const lines: Acknowledgment["message"]["lines"] = order.lines.map(
    (line, index) => ({
      ...line,
      status:
        scenario === "rejected"
          ? "rejected"
          : index === 0 && scenario === "partial"
            ? "backordered"
            : index === 0 && scenario === "changed"
              ? "changed"
              : "accepted",
      backorderedQuantity:
        index === 0 && scenario === "partial"
          ? line.quantity - Math.max(1, Math.floor(line.quantity * 0.6))
          : 0,
      ...(index === 0 && scenario === "changed"
        ? {
            unitPriceCents: line.unitPriceCents + 15,
            deliveryDate: addDays(line.deliveryDate, 5),
          }
        : {}),
      ...(index === 0 && scenario === "partial"
        ? { quantity: Math.max(1, Math.floor(line.quantity * 0.6)) }
        : {}),
    }),
  );
  return acknowledgmentSchema.parse({
    type: "855_PURCHASE_ORDER_ACKNOWLEDGMENT",
    stream: "test",
    senderId: incoming.receiverId,
    receiverId: incoming.senderId,
    transactionId: `LOCAL-855-${sequence}`,
    message: {
      purchaseOrderNumber: order.purchaseOrderNumber,
      orderVersion: order.orderVersion,
      currency: order.currency,
      shipTo: order.shipTo,
      paymentDays: order.paymentDays,
      freightCents: order.freightCents,
      taxCents: order.taxCents,
      status:
        scenario === "exact"
          ? "accepted"
          : scenario === "rejected"
            ? "rejected"
            : "changed",
      lines,
    },
  });
}

export function proofStage(state: ProofState) {
  const { current } = state;
  if (current.review?.decision === "reject") return "Changes rejected";
  if (current.review?.decision === "correction")
    return "Awaiting corrected 855";
  if (current.response)
    return compare855(current.dispatch!.document.message, current.response)
      .exact
      ? "Commercially confirmed"
      : "Buyer review required";
  if (current.dispatch) return "Awaiting supplier 855";
  if (current.approval) return "Approved for local release";
  return "Draft · approval required";
}

export function commandProof(
  stateInput: ProofState,
  command: ProofCommand,
  actor: ProofActor,
  at = new Date().toISOString(),
): ProofState {
  const state = proofStateSchema.parse(stateInput);
  if (
    actor.scope !== "buyer" ||
    !actor.userId ||
    actor.ownerKey !== state.ownerKey
  )
    throw Error("Only this demo buyer can act on the order.");
  z.iso.datetime().parse(at);
  const next = structuredClone(state);
  const current = next.current;
  const order = validateOrder(current.order);
  const audit = (action: string, reference?: string) => {
    next.events.push({
      at,
      actor: actor.name,
      action,
      orderVersion: current.order.orderVersion,
      ...(reference ? { reference } : {}),
    });
    next.events = next.events.slice(-200);
  };
  const nextVersion = (replacement: PurchaseOrder) => {
    if (next.history.length >= 20)
      throw Error(
        "This proof has reached its 20-version limit. Start a new proof.",
      );
    next.history.push(structuredClone(current));
    next.current = {
      order: validateOrder({
        ...replacement,
        orderVersion: order.orderVersion + 1,
      }),
      approval: null,
      dispatch: null,
      response: null,
      review: null,
    };
  };
  switch (command.type) {
    case "edit": {
      if (current.dispatch)
        throw Error(
          "A released PO is immutable. Review the supplier response before preparing a revision.",
        );
      const replacement = validateOrder({
        ...command.order,
        orderVersion: order.orderVersion,
      });
      if (JSON.stringify(replacement) === JSON.stringify(order)) return state;
      audit("Draft edited; prior approval invalidated");
      nextVersion(replacement);
      break;
    }
    case "approve":
      if (current.dispatch) throw Error("This PO has already been released.");
      current.approval = {
        ownerKey: actor.ownerKey,
        userId: actor.userId,
        name: actor.name,
        approvedAt: at,
        expiresAt: new Date(Date.parse(at) + 30 * 60000).toISOString(),
        snapshot: order,
      };
      audit("Purchaser approved exact PO version for local simulation");
      break;
    case "release": {
      if (current.dispatch) return state; // repeated clicks reuse the same 850
      const approval = current.approval;
      if (
        !approval ||
        approval.ownerKey !== actor.ownerKey ||
        approval.userId !== actor.userId ||
        JSON.stringify(validateOrder(approval.snapshot)) !==
          JSON.stringify(order)
      )
        throw Error("Approve this exact PO version before generating an 850.");
      if (at < approval.approvedAt || at >= approval.expiresAt)
        throw Error("Approval expired. Review and approve this PO again.");
      current.dispatch = {
        ...generate850(
          order,
          next.sequence++,
          at,
          state.history.some((attempt) => !!attempt.dispatch),
        ),
        at,
      };
      audit(
        "850 generated and delivered to local supplier inbox",
        current.dispatch.document.transactionId,
      );
      break;
    }
    case "simulate": {
      if (!current.dispatch)
        throw Error("Release an approved 850 before requesting an 855.");
      if (current.response && current.review?.decision !== "correction")
        throw Error(
          "This supplier response has already been recorded. Review it or start a new proof.",
        );
      if (current.review?.decision === "correction") {
        next.history.push(structuredClone(current));
        if (next.history.length > 20)
          throw Error("Start a new proof to continue testing.");
      }
      const response = simulateSupplier(
        JSON.stringify(current.dispatch.document),
        command.scenario,
        next.sequence++,
      );
      const comparison = compare855(
        current.dispatch.document.message,
        response,
      );
      current.response = response;
      current.review = null;
      audit(
        comparison.exact
          ? "855 exactly accepted the released PO"
          : "855 differed; buyer review opened",
        response.transactionId,
      );
      break;
    }
    case "review": {
      if (
        !current.dispatch ||
        !current.response ||
        current.review ||
        compare855(current.dispatch.document.message, current.response).exact
      )
        throw Error("There is no open buyer review for this order.");
      const review = reviewSchema.parse({
        decision: command.decision,
        note: command.note,
        actor: actor.name,
        at,
        responseId: current.response.transactionId,
      });
      if (review.decision === "revise") {
        const proposed = current.response.message;
        if (
          proposed.status !== "changed" ||
          proposed.lines.some(
            (line) =>
              !["accepted", "changed"].includes(line.status) ||
              line.backorderedQuantity > 0,
          )
        )
          throw Error(
            "A partial or rejected response requires supplier correction; it cannot become an accepted order.",
          );
        current.review = review;
        audit(
          "Buyer accepted proposal for revised draft; new PO approval required",
          review.responseId,
        );
        const {
          status: _orderStatus,
          lines: proposedLines,
          ...proposedTerms
        } = proposed;
        nextVersion({
          ...order,
          ...proposedTerms,
          lines: proposedLines.map(
            ({ status: _status, backorderedQuantity: _backorder, ...line }) =>
              line,
          ),
        });
      } else {
        current.review = review;
        audit(
          review.decision === "correction"
            ? "Buyer requested supplier correction"
            : "Buyer rejected proposed changes",
          review.responseId,
        );
      }
      break;
    }
    default:
      throw Error("Unknown proof action.");
  }
  return proofStateSchema.parse(next);
}

export const proofStorageKey = (ownerKey: string) =>
  `work-companion.edi-proof.v1:${ownerKey}`;
export function loadProof(
  storage: Pick<Storage, "getItem"> | null,
  ownerKey: string,
): ProofState | null {
  const raw = storage?.getItem(proofStorageKey(ownerKey));
  if (!raw) return null;
  if (raw.length > 1_000_000)
    throw Error("Saved proof is too large. Reset the local proof.");
  const state = proofStateSchema.parse(JSON.parse(raw));
  if (state.ownerKey !== ownerKey)
    throw Error("Saved proof belongs to another buyer context.");
  // Restore is validation, not an authorization boundary. Browser demo storage
  // remains editable by its owner and must never be used for real commitments.
  validateOrder(state.current.order);
  if (
    state.current.dispatch &&
    JSON.stringify(state.current.dispatch.document.message) !==
      JSON.stringify(state.current.order)
  )
    throw Error("Saved interchange does not match its immutable released PO.");
  if (state.current.response) {
    if (!state.current.dispatch)
      throw Error("Saved response has no released PO.");
    compare855(state.current.dispatch.document.message, state.current.response);
  }
  return state;
}
