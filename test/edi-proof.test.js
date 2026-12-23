import test from "node:test";
import assert from "node:assert/strict";
import {
  commandProof,
  compare855,
  generate850,
  loadProof,
  orderTotal,
  proofStage,
  proofStorageKey,
  seedProof,
  simulateSupplier,
  validateOrder,
} from "../src/edi/proof.ts";

const actor = {
  ownerKey: '["demo-user","acme","acme-org","buyer"]',
  userId: "demo-user",
  name: "Demo purchaser",
  scope: "buyer",
};
const now = "2026-12-22T18:00:00.000Z";
const run = (state, command, as = actor, at = now) =>
  commandProof(state, command, as, at);
const seed = () => seedProof(actor.ownerKey);
function released() {
  return run(run(seed(), { type: "approve" }), { type: "release" });
}
function answered(scenario) {
  return run(released(), { type: "simulate", scenario });
}

test("PO approval binds exact terms and generation is idempotent", () => {
  const draft = seed();
  assert.equal(orderTotal(draft.current.order), 400000);
  assert.throws(() => run(draft, { type: "release" }), /Approve this exact PO/);
  const state = released();
  assert.equal(proofStage(state), "Awaiting supplier 855");
  assert.equal(state.current.dispatch.document.message.orderVersion, 1);
  assert.equal(state.current.approval.userId, actor.userId);
  assert.deepEqual(run(state, { type: "release" }), state);
  assert.equal(
    state.events.filter((event) => event.reference?.startsWith("LOCAL-850"))
      .length,
    1,
  );
  assert.equal(
    draft.current.approval,
    null,
    "commands do not mutate their inputs",
  );
});

test("edited, expired, future and another actor's approvals cannot release", () => {
  const approved = run(seed(), { type: "approve" });
  const replacement = structuredClone(approved.current.order);
  replacement.lines[0].unitPriceCents = 255;
  const edited = run(approved, { type: "edit", order: replacement });
  assert.equal(edited.current.order.orderVersion, 2);
  assert.equal(edited.current.approval, null);
  assert.equal(
    edited.history[0].approval.snapshot.lines[0].unitPriceCents,
    240,
  );
  assert.throws(() => run(edited, { type: "release" }), /Approve/);
  const editedRelease = run(run(edited, { type: "approve" }), {
    type: "release",
  });
  assert.equal(
    editedRelease.current.dispatch.document.purpose,
    "original",
    "pre-release edits do not replace an existing order",
  );
  assert.match(editedRelease.current.dispatch.x12, /BEG\*00\*SA/);
  const altered = structuredClone(approved);
  altered.current.order.lines[0].quantity = 999;
  assert.throws(() => run(altered, { type: "release" }), /exact PO version/);
  assert.throws(
    () => run(approved, { type: "release" }, actor, "2026-12-22T18:30:00.000Z"),
    /expired/,
  );
  assert.throws(
    () => run(approved, { type: "release" }, actor, "2026-12-22T17:59:59.000Z"),
    /expired/,
  );
  assert.throws(
    () =>
      run(approved, { type: "release" }, { ...actor, userId: "someone-else" }),
    /exact PO/,
  );
});

test("X12 850 preserves item values, test flag, control numbers and segment counts", () => {
  const { x12, document } = generate850(seed().current.order, 42, now);
  const segments = x12
    .trim()
    .split("~")
    .map((line) => line.trim())
    .filter(Boolean);
  const fields = segments.map((segment) => segment.split("*"));
  const isa = fields.find((segment) => segment[0] === "ISA");
  assert.equal(
    segments[0].length + 1,
    106,
    "fixed-width ISA including terminator",
  );
  assert.equal(isa[6].length, 15);
  assert.equal(isa[8].length, 15);
  assert.equal(isa[15], "T");
  assert.equal(isa[13], fields.find((segment) => segment[0] === "IEA")[2]);
  const start = fields.findIndex((segment) => segment[0] === "ST");
  const end = fields.findIndex((segment) => segment[0] === "SE");
  assert.equal(Number(fields[end][1]), end - start + 1);
  assert.equal(fields[start][2], fields[end][2]);
  assert.equal(
    fields.find((segment) => segment[0] === "GS")[6],
    fields.find((segment) => segment[0] === "GE")[2],
  );
  assert.equal(fields.find((segment) => segment[0] === "CTT")[1], "2");
  assert.equal(fields.find((segment) => segment[0] === "AMT")[2], "4000.00");
  assert.match(x12, /PO1\*1\*1000\*EA\*2\.40\*\*BP\*CARTON-01\*VP\*BOX-A/);
  assert.match(x12, /PO1\*2\*200\*EA\*8\.00\*\*BP\*LINER-01\*VP\*INSERT-B/);
  assert.match(x12, /DTM\*002\*20270129/);
  assert.match(x12, /ITD\*01\*3\*\*\*\*\*30/);
  assert.equal(document.stream, "test");
  assert.equal(document.transactionId, "LOCAL-850-42");
  assert.deepEqual(document.message, validateOrder(seed().current.order));
});

test("supplier consumes the serialized 850 and exact acceptance confirms every line", () => {
  const state = answered("exact");
  assert.equal(proofStage(state), "Commercially confirmed");
  assert.equal(
    compare855(state.current.order, state.current.response).exact,
    true,
  );
  const wire = JSON.stringify(state.current.dispatch.document);
  const changedDraft = structuredClone(state.current.order);
  changedDraft.lines[0].quantity = 3;
  assert.equal(
    simulateSupplier(wire, "exact", 8).message.lines[0].quantity,
    1000,
  );
  assert.throws(
    () => run(state, { type: "simulate", scenario: "changed" }),
    /already been recorded/,
  );
});

test("changed price and date require review and preserve the released PO", () => {
  const state = answered("changed");
  const result = compare855(state.current.order, state.current.response);
  assert.equal(result.exact, false);
  assert.equal(result.amountDifferenceCents, 15000);
  assert.equal(result.latestDeliveryDelta, 5);
  assert.ok(
    result.differences.some((diff) => diff.field === "Line 1 unit price"),
  );
  assert.ok(
    result.differences.some((diff) => diff.impact === "5 calendar days later"),
  );
  assert.equal(proofStage(state), "Buyer review required");
  assert.equal(state.current.order.lines[0].unitPriceCents, 240);
  assert.equal(
    state.current.dispatch.document.message.lines[0].deliveryDate,
    "2027-01-29",
  );
  assert.throws(
    () => run(state, { type: "edit", order: state.current.order }),
    /immutable/,
  );
});

test("accepting proposed terms creates a draft requiring reapproval and another supplier acceptance", () => {
  const state = answered("changed");
  assert.throws(() =>
    run(state, { type: "review", decision: "revise", note: "  " }),
  );
  const revised = run(state, {
    type: "review",
    decision: "revise",
    note: "Revised delivery is acceptable for this test.",
  });
  assert.equal(revised.current.order.orderVersion, 2);
  assert.equal(revised.current.order.lines[0].unitPriceCents, 255);
  assert.equal(orderTotal(revised.current.order), 415000);
  assert.equal(revised.current.order.lines[0].deliveryDate, "2027-02-03");
  assert.equal(revised.current.approval, null);
  assert.equal(revised.current.dispatch, null);
  assert.equal(revised.history[0].review.decision, "revise");
  assert.equal(
    revised.history[0].dispatch.document.message.lines[0].unitPriceCents,
    240,
  );
  assert.throws(() => run(revised, { type: "release" }), /Approve/);
  const completed = run(
    run(run(revised, { type: "approve" }), { type: "release" }),
    { type: "simulate", scenario: "exact" },
  );
  assert.equal(proofStage(completed), "Commercially confirmed");
  assert.equal(completed.current.dispatch.document.purpose, "localReplacement");
  assert.match(completed.current.dispatch.x12, /BEG\*05\*SA/);
  assert.notEqual(
    completed.current.dispatch.document.transactionId,
    revised.history[0].dispatch.document.transactionId,
  );
});

test("requesting correction records a note and preserves the replaced 855 as evidence", () => {
  const changed = answered("changed");
  const held = run(changed, {
    type: "review",
    decision: "correction",
    note: "Please honor the approved price and delivery.",
  });
  assert.equal(proofStage(held), "Awaiting corrected 855");
  const corrected = run(held, { type: "simulate", scenario: "exact" });
  assert.equal(proofStage(corrected), "Commercially confirmed");
  assert.equal(
    corrected.history[0].response.transactionId,
    changed.current.response.transactionId,
  );
  assert.equal(
    corrected.history[0].review.note,
    "Please honor the approved price and delivery.",
  );
  assert.equal(corrected.current.order.orderVersion, 1);
});

test("rejecting changes is terminal for this attempt and cannot turn into confirmation", () => {
  const rejected = run(answered("changed"), {
    type: "review",
    decision: "reject",
    note: "The proposed increase is unacceptable.",
  });
  assert.equal(proofStage(rejected), "Changes rejected");
  assert.throws(
    () => run(rejected, { type: "simulate", scenario: "exact" }),
    /already been recorded/,
  );
  assert.throws(
    () =>
      run(rejected, {
        type: "review",
        decision: "revise",
        note: "Changed mind",
      }),
    /no open buyer review/,
  );
});

test("partial and rejected supplier responses never confirm or become revised accepted orders", () => {
  for (const scenario of ["partial", "rejected"]) {
    const state = answered(scenario);
    assert.equal(proofStage(state), "Buyer review required");
    assert.equal(
      compare855(state.current.order, state.current.response).exact,
      false,
    );
    assert.throws(
      () => run(state, { type: "review", decision: "revise", note: "Accept" }),
      /partial or rejected/,
    );
    if (scenario === "partial") {
      assert.equal(state.current.response.message.lines[0].quantity, 600);
      assert.equal(
        state.current.response.message.lines[0].status,
        "backordered",
      );
      assert.equal(
        state.current.response.message.lines[0].backorderedQuantity,
        400,
      );
      assert.equal(
        state.current.order.lines[0].quantity -
          state.current.response.message.lines[0].quantity,
        400,
      );
    }
  }
});

test("missing, duplicated, additional, wrong-version and incomplete response data fails closed", () => {
  const state = answered("exact");
  for (const field of ["currency", "paymentDays", "shipTo"]) {
    const malformed = structuredClone(state.current.response);
    delete malformed.message[field];
    assert.throws(() => compare855(state.current.order, malformed));
  }
  const wrongVersion = structuredClone(state.current.response);
  wrongVersion.message.orderVersion++;
  assert.throws(
    () => compare855(state.current.order, wrongVersion),
    /released PO version/,
  );
  const wrongPartner = structuredClone(state.current.response);
  wrongPartner.senderId = "OTHER";
  assert.throws(() => compare855(state.current.order, wrongPartner));
  const missing = structuredClone(state.current.response);
  missing.message.lines.pop();
  assert.equal(compare855(state.current.order, missing).exact, false);
  const duplicate = structuredClone(state.current.response);
  duplicate.message.lines[1] = duplicate.message.lines[0];
  assert.throws(
    () => compare855(state.current.order, duplicate),
    /duplicate line/,
  );
  const extra = structuredClone(state.current.response);
  extra.message.lines.push({ ...extra.message.lines[0], lineNumber: "3" });
  assert.equal(compare855(state.current.order, extra).exact, false);
  const changedItem = structuredClone(state.current.response);
  changedItem.message.lines[0].supplierItem = "SUBSTITUTE";
  assert.equal(compare855(state.current.order, changedItem).exact, false);
});

test("buyer principal and storage keys isolate organization, role and user contexts", () => {
  const state = seed();
  for (const as of [
    { ...actor, scope: "supplier" },
    { ...actor, ownerKey: "other-org" },
    { ...actor, userId: "" },
  ])
    assert.throws(
      () => run(state, { type: "approve" }, as),
      /Only this demo buyer/,
    );
  const saved = new Map([
    [proofStorageKey(actor.ownerKey), JSON.stringify(answered("changed"))],
  ]);
  const storage = { getItem: (key) => saved.get(key) ?? null };
  assert.equal(
    proofStage(loadProof(storage, actor.ownerKey)),
    "Buyer review required",
  );
  assert.equal(loadProof(storage, "other-org"), null);
  saved.set(
    proofStorageKey("other-org"),
    saved.get(proofStorageKey(actor.ownerKey)),
  );
  assert.throws(() => loadProof(storage, "other-org"), /another buyer/);
  saved.set(proofStorageKey(actor.ownerKey), "broken-json");
  assert.throws(() => loadProof(storage, actor.ownerKey));
});

test("invalid prices, units, identifiers, quantities and lossy charge mappings cannot generate an 850", () => {
  const invalid = [
    (order) => {
      order.lines[0].unitPriceCents = 2.4;
    },
    (order) => {
      order.lines[0].quantity = -1;
    },
    (order) => {
      order.lines[0].quantity = 3.2;
    },
    (order) => {
      order.lines[0].unit = "CS";
    },
    (order) => {
      order.lines[0].buyerItem = "SKU*INJECT~";
    },
    (order) => {
      order.currency = "USD";
    },
    (order) => {
      order.freightCents = 100;
    },
    (order) => {
      order.lines[0].deliveryDate = "2026-02-30";
    },
    (order) => {
      order.lines[0].deliveryDate = "2026-01-01";
    },
  ];
  for (const mutate of invalid) {
    const order = seed().current.order;
    mutate(order);
    assert.throws(() => generate850(order, 1, now));
  }
});
