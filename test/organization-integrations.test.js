import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  createOrganizationIntegrations,
  connectionMetadata,
} from "../server/organization-integrations.js";
import {
  secretVault,
  connectionContext,
  endpointPolicy,
  isPublicAddress,
} from "../server/integration-security.js";
import { createWorkspaceApp } from "../server/app.js";

const org = "50000000-0000-4000-8000-000000000001",
  other = "50000000-0000-4000-8000-000000000002",
  user = "50000000-0000-4000-8000-000000000003";
const key = Buffer.alloc(32, 7).toString("base64");
const env = {
  INTEGRATION_ENCRYPTION_KEY: key,
  NEGOTIATOR_ALLOWED_ORIGINS_JSON: '["https://api.example.com"]',
  APP_ORIGIN: "https://companion.example.com",
};
const lookup = async () => [{ address: "93.184.216.34", family: 4 }];
const member = (scope = "buyer", organization = org) => ({
  key: randomUUID(),
  org_id: organization,
  scope,
  name: "Workspace",
});
function fixture() {
  const records = new Map(),
    calls = [],
    upstream = [];
  let responseOrg = org,
    failMcp = false,
    readHint = true;
  const store = {
    rpc: async (name, args) => {
      if (name === "worktime_connection_units") return { data: [] };
      assert.equal(name, "worktime_integration_store");
      calls.push(args);
      const id = JSON.stringify([
        args.target_organization,
        args.market_role,
        args.deployment_environment,
      ]);
      let c = records.get(id);
      if (args.operation === "read")
        return { data: c ? structuredClone(c) : null };
      if ((c?.version ?? 0) !== args.payload.version)
        return { error: { code: "PT409", message: "Refresh settings." } };
      if (args.operation === "save")
        c = {
          ...args.payload,
          id: c?.id ?? randomUUID(),
          organization_id: args.target_organization,
          scope: args.market_role,
          environment: args.deployment_environment,
          version: (c?.version ?? 0) + 1,
          state: "configured",
          tools: [],
        };
      else if (args.operation === "disable")
        c = { ...c, state: "disabled", version: c.version + 1 };
      else
        c = {
          ...c,
          ...args.payload,
          version: c.version + 1,
          checked_at: new Date().toISOString(),
        };
      records.set(id, c);
      return { data: structuredClone(c) };
    },
  };
  const fetcher = async (url, options) => {
    upstream.push({ url, options });
    if (url.endsWith("/oauth2/token")) {
      const scope = new URLSearchParams(options.body).get("scope");
      return Response.json({
        access_token: `token-${scope}`,
        scope,
        expires_in: 3600,
      });
    }
    if (url.endsWith("/v1/integration/identity")) {
      const scope = options.headers.Authorization.endsWith("supplier")
        ? "supplier"
        : "buyer";
      return Response.json({
        org_id: responseOrg,
        scope,
        client_id: `client-${scope}`,
      });
    }
    if (url.endsWith("/mcp")) {
      if (failMcp) return new Response(null, { status: 401 });
      const input = JSON.parse(options.body);
      return Response.json({
        jsonrpc: "2.0",
        id: input.id,
        result:
          input.method === "initialize"
            ? {
                protocolVersion: "2025-03-26",
                serverInfo: { name: "negotiation-api", version: "1.0.0" },
              }
            : input.method === "tools/list"
              ? {
                  tools: [
                    {
                      name: "get_negotiation_result",
                      annotations: { readOnlyHint: readHint },
                    },
                    { name: "submit_decision" },
                  ],
                }
              : {
                  structuredContent: {
                    requisition_id: "req-one",
                    buyer_org_id: org,
                    supplier_org_id: other,
                    status: "AWAITING_HUMAN_REVIEW",
                  },
                },
      });
    }
    return Response.json({ requisitions: [] });
  };
  const legacy = {
    configured: () => true,
    list: async () => ({ legacy: true }),
  };
  const integration = createOrganizationIntegrations({
    env,
    fetcher,
    lookup,
    serviceClient: store,
    legacy,
  });
  const app = createWorkspaceApp({
    env,
    serveStatic: false,
    integrationStore: store,
    integrationLookup: lookup,
    fetcher,
    authFactory: (req) => ({
      auth: {
        getUser: async () => ({
          data: {
            user:
              req.get("Cookie") === "owner"
                ? { id: user }
                : req.get("Cookie") === "other"
                  ? { id: other }
                  : null,
          },
        }),
      },
      rpc: async (name, args) => {
        if (name === "worktime_integration_owner")
          return req.get("Cookie") === "owner" &&
            args.target_organization === org
            ? { data: { id: org, name: "Owner organization", code: "OWNER" } }
            : { error: { code: "PT404", message: "Owner required." } };
        if (name === "worktime_workspace")
          return {
            data: {
              id: args.workspace_id,
              name: "Workspace",
              scope: req.get("X-Test-Scope") ?? "buyer",
              organization_id: org,
              organization_name: "Owner",
              can_manage: true,
            },
          };
        return { data: null };
      },
    }),
  });
  return {
    records,
    calls,
    upstream,
    store,
    integration,
    app,
    setResponseOrg: (value) => {
      responseOrg = value;
    },
    setReadHint: (value) => {
      readHint = value;
    },
    setFailMcp: (value) => {
      failMcp = value;
    },
  };
}
async function http(t, f) {
  const s = f.app.listen(0, "127.0.0.1");
  await new Promise((resolve) => s.once("listening", resolve));
  t.after(() => new Promise((resolve) => s.close(resolve)));
  return async (
    path,
    { method = "GET", body, cookie = "owner", headers = {} } = {},
  ) =>
    fetch(`http://127.0.0.1:${s.address().port}/api${path}`, {
      method,
      headers: {
        Cookie: cookie,
        Origin: env.APP_ORIGIN,
        ...(body ? { "Content-Type": "application/json" } : {}),
        ...headers,
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
}
const route = `/organizations/${org}/integrations/negotiator`;
const save = (scope = "buyer", version = 0, environment = "production") => ({
  environment,
  version,
  api_origin: "https://api.example.com",
  mcp_endpoint: "https://api.example.com/mcp",
  client_id: `client-${scope}`,
  client_secret: `secret-${scope}`,
});

test("credentials use authenticated encryption bound to organization, role and environment", () => {
  const vault = secretVault(env),
    context = connectionContext({
      organization_id: org,
      scope: "buyer",
      environment: "production",
    });
  const sealed = vault.seal("private-secret", context);
  assert.ok(!sealed.includes("private-secret"));
  assert.equal(vault.open(sealed, context), "private-secret");
  assert.throws(
    () => vault.open(sealed, context + "forged"),
    /could not be opened/,
  );
  const rotated = secretVault({
    ...env,
    INTEGRATION_ENCRYPTION_KEY: Buffer.alloc(32, 9).toString("base64"),
    INTEGRATION_PREVIOUS_ENCRYPTION_KEYS_JSON: JSON.stringify([key]),
  });
  assert.equal(rotated.open(sealed, context), "private-secret");
  assert.throws(() => secretVault({ INTEGRATION_ENCRYPTION_KEY: "invalid" }));
});
test("endpoint policy rejects unapproved, private and credential-bearing destinations", async () => {
  const requests = [];
  const policy = endpointPolicy(env, {
    lookup,
    fetcher: async (_url, options) => {
      requests.push(options);
      return Response.json({});
    },
  });
  for (const origin of [
    "http://api.example.com",
    "https://127.0.0.1",
    "https://api.example.com/private",
    "https://other.example.com",
    "https://user:pass@api.example.com",
  ])
    assert.throws(() => policy.validate(origin));
  assert.throws(() =>
    policy.validate("https://api.example.com", "https://other.example.com/mcp"),
  );
  assert.throws(() =>
    policy.validate(
      "https://api.example.com",
      "https://api.example.com/internal/mcp",
    ),
  );
  for (const ip of [
    "127.0.0.1",
    "10.0.0.2",
    "169.254.169.254",
    "172.16.0.1",
    "192.168.1.2",
    "::1",
    "::ffff:127.0.0.1",
    "fd00::1",
  ])
    assert.equal(isPublicAddress(ip), false);
  await policy.fetch("https://api.example.com/oauth2/token", {
    redirect: "follow",
  });
  assert.equal(requests[0].redirect, "error");
  await assert.rejects(
    endpointPolicy(env, {
      lookup: async () => [{ address: "10.0.0.1" }],
      fetcher: async () => {
        throw Error("Must not send credential");
      },
    }).fetch("https://api.example.com/mcp", {}),
    (e) => e.code === "endpoint_not_allowed",
  );
});
test("organization owner saves separate credentials without secret readback or member access", async (t) => {
  const f = fixture(),
    request = await http(t, f);
  assert.equal((await request(route, { cookie: "" })).status, 401);
  assert.equal((await request(route, { cookie: "other" })).status, 404);
  for (const scope of ["buyer", "supplier"]) {
    const response = await request(`${route}/${scope}`, {
      method: "PUT",
      body: save(scope),
    });
    assert.equal(response.status, 200);
    const c = await response.json();
    assert.equal(c.state, "configured");
    assert.equal(c.has_secret, true);
    assert.ok(!JSON.stringify(c).includes(`secret-${scope}`));
    assert.equal(c.sealed_secret, undefined);
  }
  const result = await (await request(route)).json();
  assert.equal(result.connections.length, 2);
  assert.notEqual(
    result.connections[0].client_id,
    result.connections[1].client_id,
  );
  const bad = await request(`${route}/buyer`, {
    method: "PUT",
    body: { ...save("buyer", 1), organization_id: other },
  });
  assert.equal(bad.status, 400);
  const old = await request(`${route}/buyer`, { method: "PUT", body: save() });
  assert.equal(old.status, 409);
});
test("OAuth identity mismatch fails closed; MCP test verifies discovery without writes", async (t) => {
  const f = fixture(),
    request = await http(t, f);
  await request(`${route}/buyer`, { method: "PUT", body: save() });
  f.setResponseOrg(other);
  let c = await (
    await request(`${route}/buyer/test`, {
      method: "POST",
      body: { version: 1, environment: "production", kind: "oauth" },
    })
  ).json();
  assert.equal(c.state, "error");
  assert.equal(c.error_code, "organization_mismatch");
  f.setResponseOrg(org);
  c = await (
    await request(`${route}/buyer/test`, {
      method: "POST",
      body: { version: c.version, environment: "production", kind: "mcp" },
    })
  ).json();
  assert.equal(c.state, "mcp_verified");
  assert.deepEqual(
    c.tools.filter((t) => t.approved).map((t) => t.name),
    ["get_negotiation_result"],
  );
  assert.ok(!f.upstream.some((c) => c.url.includes("/v1/requisitions")));
  assert.ok(
    f.upstream
      .filter((c) => c.url.endsWith("/mcp"))
      .every((c) =>
        ["initialize", "tools/list"].includes(
          JSON.parse(c.options.body).method,
        ),
      ),
  );
});
test("workspaces inherit role credentials; disable blocks legacy fallback and rotation resets verification", async (t) => {
  const f = fixture(),
    request = await http(t, f);
  for (const scope of ["buyer", "supplier"]) {
    await request(`${route}/${scope}`, { method: "PUT", body: save(scope) });
    await request(`${route}/${scope}/test`, {
      method: "POST",
      body: { version: 1, environment: "production", kind: "mcp" },
    });
  }
  const a = member(),
    b = member(),
    supplier = member("supplier");
  for (const m of [a, b, supplier]) {
    await f.integration.attach(m);
    assert.equal(m.negotiation_connected, true);
    await f.integration.negotiator.list(m);
  }
  const tokens = f.upstream
    .filter((c) => c.url.endsWith("/oauth2/token"))
    .map((c) => c.options.headers.Authorization);
  assert.ok(
    tokens.some((t) =>
      Buffer.from(t.slice(6), "base64")
        .toString()
        .includes("client-supplier:secret-supplier"),
    ),
  );
  let c = await (
    await request(`${route}/buyer/disable`, {
      method: "POST",
      body: { version: 2, environment: "production" },
    })
  ).json();
  await f.integration.attach(a);
  assert.equal(a.negotiation_connected, false);
  await assert.rejects(
    async () => f.integration.negotiator.list(a),
    (e) => e.code === "integration_not_verified",
  );
  c = await (
    await request(`${route}/buyer`, {
      method: "PUT",
      body: { ...save("buyer", c.version), client_secret: "new-secret" },
    })
  ).json();
  assert.equal(c.state, "configured");
  await f.integration.attach(a);
  assert.equal(a.negotiation_connected, false);
  await request(`${route}/buyer/test`, {
    method: "POST",
    body: { version: c.version, environment: "production", kind: "oauth" },
  });
  await f.integration.attach(a);
  assert.equal(a.negotiation_connected, true);
  await f.integration.negotiator.list(a);
  assert.ok(
    f.upstream.some(
      (c) =>
        c.url.endsWith("/oauth2/token") &&
        Buffer.from(c.options.headers.Authorization.slice(6), "base64")
          .toString()
          .includes("client-buyer:new-secret"),
    ),
  );
  assert.equal(
    connectionMetadata([...f.records.values()][0]).sealed_secret,
    undefined,
  );
});
test("MCP result execution rechecks the read-only allowlist and token denial", async (t) => {
  const f = fixture(),
    request = await http(t, f);
  await request(`${route}/buyer`, { method: "PUT", body: save() });
  await request(`${route}/buyer/test`, {
    method: "POST",
    body: { version: 1, environment: "production", kind: "mcp" },
  });
  const m = member();
  await f.integration.attach(m);
  assert.equal(
    (await f.integration.negotiator.result(m, "req-one")).buyer_org_id,
    org,
  );
  f.setReadHint(false);
  const resultCalls = () =>
    f.upstream.filter(
      (c) =>
        c.url.endsWith("/mcp") &&
        JSON.parse(c.options.body).method === "tools/call",
    ).length;
  const priorCalls = resultCalls();
  await assert.rejects(
    f.integration.negotiator.result(m, "req-one"),
    (e) => e.code === "tool_not_read_only",
  );
  assert.equal(resultCalls(), priorCalls);
  f.setReadHint(true);
  f.setFailMcp(true);
  await assert.rejects(
    f.integration.negotiator.result(m, "req-one"),
    (e) => e.code === "mcp_error",
  );
  const before = f.upstream.filter((c) =>
    c.url.endsWith("/oauth2/token"),
  ).length;
  await assert.rejects(f.integration.negotiator.result(m, "req-one"));
  assert.equal(
    f.upstream.filter((c) => c.url.endsWith("/oauth2/token")).length,
    before + 1,
  );
});

test("staging and other organizations cannot reuse a production connection", async (t) => {
  const f = fixture(),
    request = await http(t, f);
  await request(`${route}/buyer`, { method: "PUT", body: save() });
  await request(`${route}/buyer/test`, {
    method: "POST",
    body: { version: 1, environment: "production", kind: "oauth" },
  });
  await request(`${route}/buyer`, {
    method: "PUT",
    body: { ...save("buyer", 0, "staging"), client_secret: "staging-secret" },
  });
  const m = member();
  await f.integration.attach(m);
  await f.integration.negotiator.list(m);
  assert.ok(
    !f.upstream.some(
      (c) =>
        c.url.endsWith("/oauth2/token") &&
        Buffer.from(c.options.headers.Authorization.slice(6), "base64")
          .toString()
          .includes("staging-secret"),
    ),
  );
  const before = f.upstream.length;
  const foreign = member("buyer", other);
  await f.integration.attach(foreign);
  assert.deepEqual(await f.integration.negotiator.list(foreign), {
    legacy: true,
  });
  assert.equal(f.upstream.length, before);
  const denied = await request(`${route}/buyer`, {
    method: "PUT",
    body: save(),
    cookie: "other",
  });
  assert.equal(denied.status, 404);
});
