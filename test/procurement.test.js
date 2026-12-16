import test from "node:test";
import assert from "node:assert/strict";
import { createWorkspaceApp } from "../server/app.js";
import { createDemoProcurement } from "../src/modules/procurement-demo.ts";
import { procurementCommand } from "../src/procurement.ts";

const workspace = "30000000-0000-4000-8000-000000000001";
const eventId = "30000000-0000-4000-8000-000000000002";
const relationship = "30000000-0000-4000-8000-000000000003";
const requestId = "30000000-0000-4000-8000-000000000004";
async function start(
  t,
  {
    configured = false,
    uncertain = false,
    mail = false,
    environment = "production",
    negotiationClosed = false,
  } = {},
) {
  const calls = [];
  let reserved = false;
  let decisionRecorded = false;
  let restartRecorded = false;
  const app = createWorkspaceApp({
    serveStatic: false,
    env: {
      APP_ORIGIN: "https://companion.test",
      INTEGRATION_ENVIRONMENT: environment,
      WORKSPACE_INTEGRATIONS_JSON: configured
        ? JSON.stringify({
            [workspace]: { client_id: "fixture", client_secret: "fixture" },
          })
        : "{}",
      ...(mail && {
        RESEND_API_KEY: "server-only",
        RELATIONSHIP_EMAIL_FROM: "Work Companion <invites@companion.test>",
      }),
    },
    authFactory: (req) => ({
      auth: {
        getUser: async () => ({
          data: { user: req.get("Cookie") === "valid" ? { id: "user" } : null },
        }),
      },
      rpc: async (method, args) => {
        calls.push({ method, args });
        if (method === "worktime_workspace")
          return {
            data: {
              id: workspace,
              name: "Buyer",
              scope: "buyer",
              organization_id: eventId,
              organization_name: "Buyer organization",
              can_manage: true,
            },
          };
        if (method === "worktime_procurement_read")
          return { data: { products: [], relationships: [], events: [] } };
        if (method === "worktime_procurement_command")
          return { data: { id: relationship } };
        if (method === "worktime_procurement_reserve") {
          const created = !reserved;
          reserved = true;
          return {
            data: {
              created,
              supplier_org_id: "supplier-org",
              shared_brief: "Rev 1 / 500 sensors / IP65",
            },
          };
        }
        if (
          method === "worktime_procurement_successor" &&
          !args.next_id &&
          restartRecorded
        )
          return {
            error: { code: "PT409", message: "The sourcing event is closed." },
          };
        return { data: null };
      },
    }),
    fetcher: async (url, options) => {
      calls.push({ method: "email", url, body: JSON.parse(options.body) });
      return new Response(null, { status: 202 });
    },
    negotiator: {
      configured: () => configured,
      get: async () =>
        negotiationClosed
          ? {
              status: "CLOSED",
              ...(restartRecorded && {
                successor_requisition_id: "req-restarted",
              }),
            }
          : {
              status: decisionRecorded
                ? "RENEGOTIATING"
                : "AWAITING_HUMAN_REVIEW",
            },
      restart: async (_member, id) => {
        calls.push({ method: "restart", id });
        restartRecorded = true;
        return { status: "CLOSED", new_requisition_id: "req-restarted" };
      },
      decide: async (_member, _id, _body, key) => {
        calls.push({ method: "decision", key });
        decisionRecorded = true;
        return { status: "RENEGOTIATING", new_requisition_id: "req-successor" };
      },
      create: async (m, body) => {
        calls.push({ method: "upstream", m, body });
        if (uncertain) throw Error("upstream timeout");
        return { requisition_id: "req-created" };
      },
    },
  });
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const request = (path, body, headers = {}) =>
    fetch(`http://127.0.0.1:${server.address().port}/api${path}`, {
      method: body ? "POST" : "GET",
      headers: {
        Cookie: "valid",
        Origin: "https://companion.test",
        "X-Workspace": workspace,
        ...(body ? { "Content-Type": "application/json" } : {}),
        ...headers,
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  return { request, calls };
}
const input = {
  relationship_id: relationship,
  request_id: requestId,
  buyer_mandate: "private ceiling",
  buyer_opening_ask: "Please quote",
  max_rounds: 6,
};

test("staging and production read the same authenticated workspace without negotiation setup", async (t) => {
  for (const environment of ["staging", "production"]) {
    const { request, calls } = await start(t, { environment });
    assert.equal(
      (await request("/procurement", undefined, { Cookie: "" })).status,
      401,
    );
    assert.equal((await request("/procurement")).status, 200);
    assert.deepEqual(
      calls.filter((c) => c.method === "worktime_procurement_read"),
      [
        {
          method: "worktime_procurement_read",
          args: { workspace_id: workspace },
        },
      ],
    );
    const detail = await request("/requisitions/req-existing");
    assert.equal(detail.status, 409);
    const error = await detail.json();
    assert.equal(error.error, "integration_pending");
    assert.match(
      error.message,
      new RegExp(`Buyer OAuth2 client for ${environment}`, "i"),
    );
    assert.equal(
      (await request(`/sourcing-events/${eventId}/negotiations`, input)).status,
      409,
    );
    assert.equal(calls.filter((c) => c.method === "upstream").length, 0);
  }
});
test("invitations remain visibly unsent without an email provider", async (t) => {
  const { request, calls } = await start(t);
  const r = await request("/procurement/commands", {
    type: "relationship.invite",
    name: "Supplier",
    email: "supplier@example.test",
  });
  assert.equal(r.status, 201);
  assert.equal((await r.json()).delivery_status, "not_configured");
  assert.ok(!calls.some((c) => c.method === "email"));
  const forged = await request("/procurement/commands", {
    type: "relationship.invite",
    name: "Supplier",
    email: "supplier@example.test",
    source_workspace: "forged",
  });
  assert.equal(forged.status, 400);
});
test("configured invitation delivery uses a fixed origin and server-only provider call", async (t) => {
  const { request, calls } = await start(t, { mail: true });
  const result = await request("/procurement/commands", {
    type: "relationship.invite",
    name: "Supplier",
    email: "supplier@example.test",
  });
  assert.equal((await result.json()).delivery_status, "sent");
  const email = calls.find((c) => c.method === "email");
  assert.equal(email.url, "https://api.resend.com/emails");
  assert.deepEqual(email.body.to, ["supplier@example.test"]);
  assert.match(
    email.body.text,
    /https:\/\/companion.test\/#\/app\/relationships/,
  );
});
test("supplier start binds its frozen shared brief and isolates the private mandate", async (t) => {
  const { request, calls } = await start(t, { configured: true });
  assert.equal(
    (await request(`/sourcing-events/${eventId}/negotiations`, input)).status,
    201,
  );
  const forwarded = calls.find((c) => c.method === "upstream").body;
  assert.equal(forwarded.buyer_mandate, "private ceiling");
  assert.match(forwarded.buyer_opening_ask, /Rev 1/);
  assert.ok(!forwarded.buyer_opening_ask.includes("private ceiling"));
  assert.equal(forwarded.supplier_org_id, "supplier-org");
  assert.equal(
    (await request(`/sourcing-events/${eventId}/negotiations`, input)).status,
    409,
  );
  assert.equal(calls.filter((c) => c.method === "upstream").length, 1);
});
test("uncertain upstream starts are flagged and never silently retried", async (t) => {
  const { request, calls } = await start(t, {
    configured: true,
    uncertain: true,
  });
  const r = await request(`/sourcing-events/${eventId}/negotiations`, input);
  assert.equal(r.status, 409);
  assert.equal((await r.json()).error, "reconciliation_required");
  assert.ok(calls.some((c) => c.method === "worktime_procurement_uncertain"));
  await request(`/sourcing-events/${eventId}/negotiations`, input);
  assert.equal(calls.filter((c) => c.method === "upstream").length, 1);
});
test("synthetic sourcing shares frozen requirements and linked negotiations with the supplier", async () => {
  const members = [
    { key: "buyer", org_id: "buyer", scope: "buyer", name: "Buyer" },
    {
      key: "supplier",
      org_id: "supplier",
      scope: "supplier",
      name: "Supplier",
    },
  ];
  let stored = "{}";
  let sent;
  const factory = createDemoProcurement(
    members,
    {
      getItem: () => stored,
      setItem: (_, value) => {
        stored = value;
      },
    },
    async (_, e, input, org) => {
      sent = { e, input, org };
      return "sample-negotiation";
    },
  );
  const buyer = factory(members[0]),
    supplier = factory(members[1]);
  await buyer.command({
    type: "product.create",
    code: "SENSOR",
    name: "Sensor",
    specification: "IP65",
    reason: "Initial",
  });
  let d = await buyer.read();
  const p = d.products[0],
    r = p.revisions[0];
  await buyer.command({
    type: "product.approve",
    product_id: p.id,
    revision_id: r.id,
  });
  await buyer.command({
    type: "relationship.invite",
    name: "Supplier",
    email: "supplier@example.test",
  });
  const link = (await supplier.read()).relationships[0];
  assert.equal(link.direction, "incoming");
  await supplier.command({
    type: "relationship.accept",
    invitation_id: link.id,
  });
  await buyer.command({
    type: "event.create",
    title: "January",
    requirements: "Deliver in January",
    lines: [
      { product_id: p.id, revision_id: r.id, quantity: 500, unit: "units" },
    ],
    relationship_ids: [link.id],
  });
  const event = (await buyer.read()).events[0];
  await buyer.command({
    type: "product.revise",
    product_id: p.id,
    specification: "IP67",
    reason: "Upgrade",
  });
  assert.equal((await buyer.read()).events[0].lines[0].specification, "IP65");
  const shared = await supplier.read();
  assert.equal(shared.products.length, 0);
  assert.equal(shared.events.length, 1);
  assert.equal(shared.events[0].id, event.id);
  assert.equal(shared.events[0].lines[0].specification, "IP65");
  assert.equal(shared.events[0].lines[0].revision_id, undefined);
  assert.deepEqual(shared.events[0].sessions, []);
  await buyer.start(event.id, { ...input, relationship_id: link.id });
  assert.equal(sent.org, "supplier");
  assert.equal(sent.e.lines[0].revision_id, r.id);
  factory.successor("sample-negotiation", "sample-followup");
  assert.equal((await buyer.read()).events[0].sessions.length, 2);
  assert.deepEqual(
    (await supplier.read()).events[0].sessions.map((s) => s.requisition_id),
    ["sample-negotiation", "sample-followup"],
  );
  await buyer.command({
    type: "event.close",
    event_id: event.id,
    reason: "Reviewed",
  });
  const closed = (await supplier.read()).events[0];
  assert.equal(closed.status, "closed");
  assert.equal(closed.closure_reason, undefined);
  assert.deepEqual(closed.history, []);
  assert.throws(() => factory.successor("sample-followup"), /Reopen/);
  assert.throws(() =>
    procurementCommand.parse({
      type: "product.approve",
      product_id: p.id,
      revision_id: r.id,
      specification: "tampered",
    }),
  );
});

test("recorded re-negotiation retries reach upstream idempotency after event closure", async (t) => {
  const { request, calls } = await start(t, { configured: true });
  const headers = { "Idempotency-Key": requestId };
  const body = {
    decision: "renegotiate",
    updated_mandate: "Updated private limit",
  };
  for (let i = 0; i < 2; i++)
    assert.equal(
      (await request("/requisitions/req-parent/decision", body, headers))
        .status,
      200,
    );
  assert.equal(
    calls.filter(
      (c) => c.method === "worktime_procurement_successor" && !c.args.next_id,
    ).length,
    1,
  );
  assert.deepEqual(
    calls.filter((c) => c.method === "decision").map((c) => c.key),
    [requestId, requestId],
  );
});

test("a managed restart adds the new attempt to its sourcing event and retries the same association", async (t) => {
  const { request, calls } = await start(t, {
    configured: true,
    negotiationClosed: true,
  });
  for (let i = 0; i < 2; i++) {
    const response = await request("/requisitions/req-parent/restart", {});
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      status: "CLOSED",
      new_requisition_id: "req-restarted",
    });
  }
  assert.deepEqual(
    calls.filter(({ method }) =>
      ["worktime_procurement_successor", "restart"].includes(method),
    ),
    [
      {
        method: "worktime_procurement_successor",
        args: { workspace_id: workspace, previous_id: "req-parent" },
      },
      { method: "restart", id: "req-parent" },
      {
        method: "worktime_procurement_successor",
        args: {
          workspace_id: workspace,
          previous_id: "req-parent",
          next_id: "req-restarted",
        },
      },
      { method: "restart", id: "req-parent" },
      {
        method: "worktime_procurement_successor",
        args: {
          workspace_id: workspace,
          previous_id: "req-parent",
          next_id: "req-restarted",
        },
      },
    ],
  );
});
