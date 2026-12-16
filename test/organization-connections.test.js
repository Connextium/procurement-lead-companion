import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { createWorkspaceApp } from "../server/app.js";
import { createOrganizationIntegrations } from "../server/organization-connections.js";

const owner = "60000000-0000-4000-8000-000000000001";
const stranger = "60000000-0000-4000-8000-000000000002";
const env = {
  APP_ORIGIN: "https://companion.example.com",
  INTEGRATION_ENVIRONMENT: "production",
  INTEGRATION_ENCRYPTION_KEY: Buffer.alloc(32, 8).toString("base64"),
  NEGOTIATOR_ALLOWED_ORIGINS_JSON: '["https://api.example.com"]',
  NEGOTIATOR_REGISTRATION_TOKEN: "test-registration-token-at-least-32-bytes",
};
const lookup = async () => [{ address: "93.184.216.34", family: 4 }];

test("role setup units enforce database permissions, retry recovery and isolated OAuth/MCP runtime", async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`create role anon; create role authenticated; create role service_role; create schema auth;
    create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz);
    create function auth.uid() returns uuid language sql as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    grant usage on schema auth to authenticated; grant execute on function auth.uid() to authenticated;`);
  for (const file of [
    "20261212000100_worktime_workspaces.sql",
    "20261213000100_procurement_modules.sql",
    "20261213000200_organization_codes.sql",
    "20261214000100_organization_integrations.sql",
    "20261214000200_organization_connection_units.sql",
    "20261214000300_connection_unit_crud.sql",
    "20261214000400_oauth_client_names.sql",
  ])
    await db.exec(
      await readFile(
        new URL(`../supabase/migrations/${file}`, import.meta.url),
        "utf8",
      ),
    );
  await db.query(
    "insert into auth.users(id,email,email_confirmed_at) values($1,'owner@test.example',now()),($2,'other@test.example',now())",
    [owner, stranger],
  );
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [
    owner,
  ]);
  const {
    rows: [{ id: org }],
  } = await db.query(
    "select public.worktime_create_organization('Acme','ACME-UNIT') as id",
  );
  const {
    rows: [{ id: other }],
  } = await db.query(
    "select public.worktime_create_organization('Other','OTHER-UNIT') as id",
  );
  const unitReads = [];
  const execute = async (name, args) => {
    if (name === "worktime_connection_units") {
      if (args.operation === "read")
        unitReads.push(args.deployment_environment);
      const {
        rows: [{ data }],
      } = await db.query(
        "select public.worktime_connection_units($1,$2,$3,$4,$5,$6::jsonb) as data",
        [
          args.target_organization,
          args.deployment_environment,
          args.operation,
          args.actor_id,
          args.unit_id,
          JSON.stringify(args.payload),
        ],
      );
      return data;
    }
    assert.equal(name, "worktime_integration_store");
    return null;
  };
  const service = {
    rpc: async (name, args) => {
      try {
        return { data: await execute(name, args) };
      } catch (e) {
        return { error: { code: e.code, message: e.message } };
      }
    },
  };
  const calls = [],
    registrations = new Map();
  const requisition = {
    requisition_id: "req-test",
    buyer_org_id: org,
    supplier_org_id: org,
    status: "AWAITING_SUPPLIER_QUOTE",
  };
  let loseRegistrationResponse = true,
    wrongIdentity = false,
    wrongRegistrationEnvironment = false,
    failMcp = false;
  let duringDiscovery;
  const fetcher = async (url, options) => {
    calls.push({ url, options });
    if (url.endsWith("/v1/organizations/register")) {
      assert.equal(
        options.headers.Authorization,
        `Bearer ${env.NEGOTIATOR_REGISTRATION_TOKEN}`,
      );
      const body = JSON.parse(options.body);
      assert.equal(body.client_name, undefined);
      assert.ok(["production", "staging"].includes(body.environment));
      const key = `${body.org_id}:${body.environment}:${body.scope}:${body.request_id}`;
      const clientRole =
        body.environment === "production"
          ? body.scope
          : `staging-${body.scope}`;
      if (!registrations.has(key))
        registrations.set(key, {
          org_id: body.org_id,
          org_code: body.org_code,
          scope: body.scope,
          environment: body.environment,
          client_id: `client-${clientRole}`,
          client_secret: `private-secret-for-${clientRole}-at-least-twenty`,
        });
      if (loseRegistrationResponse) {
        loseRegistrationResponse = false;
        throw Error("Lost response after backend commit");
      }
      const registration = registrations.get(key);
      return Response.json(
        wrongRegistrationEnvironment
          ? { ...registration, environment: "production" }
          : registration,
      );
    }
    if (url.endsWith("/oauth2/token")) {
      const scope = new URLSearchParams(options.body).get("scope");
      const credential = Buffer.from(
        options.headers.Authorization.slice(6),
        "base64",
      ).toString();
      const [clientId, secret] = credential.split(":");
      assert.ok(
        [`client-${scope}`, `client-staging-${scope}`].includes(clientId),
      );
      assert.equal(
        secret,
        `private-secret-for-${clientId.slice("client-".length)}-at-least-twenty`,
      );
      return Response.json({
        access_token: `token-${clientId}`,
        scope,
        expires_in: 3600,
      });
    }
    const authorization = options.headers.Authorization;
    assert.match(
      authorization,
      /^Bearer token-client-(staging-)?(buyer|supplier)$/,
    );
    const clientId = authorization.slice("Bearer token-".length);
    const scope = clientId.endsWith("-supplier") ? "supplier" : "buyer";
    if (url.endsWith("/v1/integration/identity"))
      return Response.json({
        org_id: wrongIdentity ? other : org,
        scope,
        client_id: clientId,
      });
    if (url.endsWith("/mcp")) {
      if (failMcp) return new Response(null, { status: 401 });
      const input = JSON.parse(options.body);
      if (input.method === "tools/list" && duringDiscovery) {
        const change = duringDiscovery;
        duringDiscovery = null;
        await change();
      }
      const result =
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
                    annotations: { readOnlyHint: true },
                  },
                  {
                    name: "submit_decision",
                    annotations: { destructiveHint: true },
                  },
                ],
              }
            : {
                structuredContent: {
                  ...requisition,
                  status: "AWAITING_HUMAN_REVIEW",
                },
              };
      return Response.json({ jsonrpc: "2.0", id: input.id, result });
    }
    const endpoint = new URL(url);
    const detailPath = `/v1/requisitions/${requisition.requisition_id}`;
    if (endpoint.pathname === detailPath) return Response.json(requisition);
    if (endpoint.pathname === `${detailPath}/quote`) {
      assert.equal(scope, "supplier");
      assert.equal(options.method, "POST");
      return Response.json({
        ...requisition,
        status: "QUEUED_FOR_NEGOTIATION",
      });
    }
    assert.equal(endpoint.pathname, "/v1/requisitions");
    assert.equal(endpoint.searchParams.get("party_org_id"), org);
    return Response.json({ requisitions: [requisition] });
  };
  const legacy = {
    configured: () => true,
    list: async () => ({ legacy: true }),
  };
  const options = { env, fetcher, lookup, serviceClient: service, legacy };
  const integration = createOrganizationIntegrations(options);
  const appOptions = {
    env,
    fetcher,
    integrationStore: service,
    integrationLookup: lookup,
    serveStatic: false,
    authFactory: (req) => ({
      auth: {
        getUser: async () => ({
          data: {
            user: req.get("Cookie")
              ? { id: req.get("Cookie") === "owner" ? owner : stranger }
              : null,
          },
        }),
      },
      rpc: async (name, args) => {
        assert.equal(name, "worktime_integration_owner");
        try {
          const data = await db.transaction(async (tx) => {
            await tx.exec("set local role authenticated");
            await tx.query(
              "select set_config('request.jwt.claim.sub',$1,true)",
              [req.get("Cookie") === "owner" ? owner : stranger],
            );
            const {
              rows: [{ data }],
            } = await tx.query(
              "select public.worktime_integration_owner($1) as data",
              [args.target_organization],
            );
            return data;
          });
          return { data };
        } catch (e) {
          return { error: { code: e.code, message: e.message } };
        }
      },
    }),
  };
  let server = createWorkspaceApp(appOptions).listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(
    () =>
      new Promise((resolve) => {
        server.close(resolve);
        server.closeAllConnections();
      }),
  );
  const route = `/api/organizations/${org}/integrations/negotiator`;
  const request = async (
    suffix = "",
    body,
    method = "POST",
    cookie = "owner",
  ) =>
    fetch(`http://127.0.0.1:${server.address().port}${route}${suffix}`, {
      method,
      headers: {
        Origin: env.APP_ORIGIN,
        Cookie: cookie,
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  const read = async (target = "production") => {
    const response = await request(`?environment=${target}`, null, "GET");
    assert.equal(response.status, 200);
    return response.json();
  };
  const action = async (unit, operation, expected = 200) => {
    const response = await request(`/units/${unit.id}/${operation}`, {
      version: unit.version,
      environment: unit.environment,
    });
    assert.equal(
      response.status,
      expected,
      JSON.stringify(await response.clone().json()),
    );
    return response.json();
  };
  assert.equal((await request("", null, "GET", "")).status, 401);
  assert.equal((await request("", null, "GET", "stranger")).status, 404);
  assert.equal((await read()).units.length, 0);
  const body = {
    environment: "production",
    version: 0,
    api_origin: "https://api.example.com",
  };
  const buyerRegistration = { ...body, client_name: "  Acme Buying  " };
  assert.equal(
    (await request("/oauth/buyer/register", { ...body, client_name: "  " }))
      .status,
    400,
  );
  assert.equal(
    (await request("/oauth/buyer/register", buyerRegistration)).status,
    502,
  );
  let units = (await read()).units;
  assert.equal(units[0].state, "pending");
  assert.equal(units[0].client_name, "Acme Buying");
  assert.equal(units[0].request_id, undefined);
  const retry = await request("/oauth/buyer/register", body);
  assert.equal(retry.status, 200);
  let buyer = await retry.json();
  assert.equal(buyer.client_name, "Acme Buying");
  assert.equal(buyer.has_secret, true);
  assert.equal(buyer.sealed_secret, undefined);
  assert.ok(!JSON.stringify(buyer).includes("private-secret"));
  assert.equal(registrations.size, 1);
  let supplier = await (await request("/oauth/supplier/register", body)).json();
  assert.notEqual(buyer.client_id, supplier.client_id);
  assert.equal(supplier.client_name, "Supplier OAuth2 client");
  assert.equal(registrations.size, 2);
  assert.equal(
    (
      await request("/oauth/buyer/register", {
        ...body,
        api_origin: "https://127.0.0.1",
      })
    ).status,
    400,
  );
  wrongIdentity = true;
  buyer = await action(buyer, "test");
  assert.equal(buyer.state, "error");
  assert.equal(buyer.error_code, "organization_mismatch");
  wrongIdentity = false;
  buyer = await action(buyer, "test");
  supplier = await action(supplier, "test");
  assert.equal(buyer.state, "verified");
  assert.equal(supplier.state, "verified");
  const connectors = {};
  for (const scope of ["buyer", "supplier"]) {
    let response = await request(
      "/connectors",
      {
        environment: "production",
        version: 0,
        scope,
        name: `${scope} MCP`,
        mcp_endpoint: "https://api.example.com/mcp",
      },
      "PUT",
    );
    assert.equal(response.status, 200);
    let connector = await response.json();
    assert.equal(
      connector.oauth_id,
      scope === "buyer" ? buyer.id : supplier.id,
    );
    response = await request(
      "/connectors",
      {
        environment: "production",
        version: 0,
        scope,
        name: "Duplicate",
        mcp_endpoint: "https://api.example.com/mcp",
      },
      "PUT",
    );
    assert.equal(response.status, 409);
    connector = await action(connector, "test");
    assert.deepEqual(
      connector.tools.filter((t) => t.approved).map((t) => t.name),
      ["get_negotiation_result"],
    );
    connectors[scope] = await action(connector, "activate");
  }
  units = (await read()).units;
  assert.equal(units.length, 4);
  assert.equal(
    calls.filter((c) => c.url.includes("/v1/requisitions")).length,
    0,
  );
  assert.ok(
    calls
      .filter((c) => c.url.endsWith("/mcp"))
      .every((c) =>
        ["initialize", "tools/list"].includes(
          JSON.parse(c.options.body).method,
        ),
      ),
  );
  const member = (scope) => ({ key: randomUUID(), org_id: org, scope });
  for (const scope of ["buyer", "supplier"]) {
    const m = member(scope);
    await integration.attach(m);
    assert.equal(m.negotiation_connected, true);
    assert.equal(integration.negotiator.mcpConfigured(m), true);
    await integration.negotiator.list(m);
    await integration.negotiator.result(m, "req-test");
  }
  // MCP failure changes only that connector; REST OAuth and the Supplier path still work.
  failMcp = true;
  connectors.buyer = await action(connectors.buyer, "test");
  assert.equal(connectors.buyer.state, "error");
  const restBuyer = member("buyer");
  await integration.attach(restBuyer);
  assert.equal(restBuyer.negotiation_connected, true);
  assert.equal(integration.negotiator.mcpConfigured(restBuyer), false);
  failMcp = false;
  connectors.buyer = await action(
    await action(connectors.buyer, "test"),
    "activate",
  );
  buyer = await action(buyer, "disable");
  const blocked = member("buyer"),
    permitted = member("supplier");
  await integration.attach(blocked);
  await integration.attach(permitted);
  assert.equal(blocked.negotiation_connected, false);
  assert.equal(permitted.negotiation_connected, true);
  assert.equal(integration.negotiator.mcpConfigured(permitted), true);
  await assert.rejects(
    async () => integration.negotiator.list(blocked),
    (e) => e.code === "integration_not_verified",
  );
  assert.equal(
    (await read()).units.find((u) => u.id === connectors.buyer.id).is_primary,
    false,
  );
  buyer = await action(buyer, "enable");
  buyer = await action(buyer, "test");
  connectors.buyer = (await read()).units.find(
    (u) => u.id === connectors.buyer.id,
  );
  // A parent OAuth change during discovery cannot leave a verified/active child.
  duringDiscovery = async () => {
    buyer = await action(buyer, "disable");
  };
  await action(connectors.buyer, "test", 409);
  assert.equal(
    (await read()).units.find((u) => u.id === connectors.buyer.id).state,
    "configured",
  );
  // Reusing a client for a different org/environment never sends those credentials.
  const foreign = { key: randomUUID(), org_id: other, scope: "buyer" };
  await integration.attach(foreign);
  assert.deepEqual(await integration.negotiator.list(foreign), {
    legacy: true,
  });
  assert.equal(
    (await request("?environment=staging", null, "GET")).status,
    200,
  );
  assert.equal(
    (await (await request("?environment=staging", null, "GET")).json()).units
      .length,
    0,
  );
  const {
    rows: [permissions],
  } = await db.query(`select
    has_function_privilege('authenticated','public.worktime_connection_units(uuid,text,text,uuid,uuid,jsonb)','execute') as client_rpc,
    has_table_privilege('authenticated','worktime.organization_connection_units','select') as client_read,
    has_function_privilege('service_role','public.worktime_connection_units(uuid,text,text,uuid,uuid,jsonb)','execute') as server_rpc`);
  assert.deepEqual(permissions, {
    client_rpc: false,
    client_read: false,
    server_rpc: true,
  });
  const mutate = (operation, unit, payload = {}, actor = owner) =>
    execute("worktime_connection_units", {
      target_organization: org,
      deployment_environment: "production",
      operation,
      actor_id: actor,
      unit_id: unit?.id ?? null,
      payload: { version: unit?.version ?? 0, ...payload },
    });
  await assert.rejects(
    mutate("enable", buyer, {}, stranger),
    (e) => e.code === "PT403",
  );
  await assert.rejects(
    mutate("enable", buyer, { version: 0 }),
    (e) => e.code === "PT409",
  );
  await assert.rejects(
    mutate("save_connector", connectors.supplier, {
      scope: "buyer",
      oauth_version: buyer.version,
      settings: { oauth_id: buyer.id },
    }),
    (e) => e.code === "PT400",
  );
  await assert.rejects(
    mutate("save_connector", connectors.supplier, {
      oauth_version: supplier.version,
      settings: { oauth_id: buyer.id },
    }),
    (e) => e.code === "PT400",
  );
  await t.test(
    "OAuth2 and MCP CRUD preserve role isolation, receipts and deletion boundaries",
    async () => {
      // Exercise CRUD after a gateway restart, using the same durable state.
      await new Promise((resolve) => {
        server.close(resolve);
        server.closeAllConnections();
      });
      server = createWorkspaceApp(appOptions).listen(0, "127.0.0.1");
      await new Promise((resolve) => server.once("listening", resolve));
      async function remove(unit, expected = 200, cookie = "owner") {
        const response = await request(
          `/units/${unit.id}`,
          { environment: "production", version: unit.version },
          "DELETE",
          cookie,
        );
        assert.equal(
          response.status,
          expected,
          JSON.stringify(await response.clone().json()),
        );
        return response.json();
      }
      const stored = async (id) =>
        (
          await db.query(
            "select * from worktime.organization_connection_units where id=$1",
            [id],
          )
        ).rows[0];
      const updateOAuth = async (unit, extra = {}, expected = 200) => {
        const response = await request(
          `/oauth/${unit.scope}`,
          {
            environment: "production",
            version: unit.version,
            id: unit.id,
            api_origin: "https://api.example.com",
            client_id: unit.client_id,
            ...extra,
          },
          "PUT",
        );
        assert.equal(
          response.status,
          expected,
          JSON.stringify(await response.clone().json()),
        );
        return response.json();
      };
      await remove(connectors.supplier, 404, "stranger");
      await remove({ ...connectors.supplier, version: 0 }, 409);
      await remove(connectors.supplier);
      assert.ok(
        !(await read()).units.some((u) => u.id === connectors.supplier.id),
      );
      const rest = member("supplier");
      await integration.attach(rest);
      assert.equal(rest.negotiation_connected, true);
      assert.equal(integration.negotiator.mcpConfigured(rest), false);
      let response = await request(
        "/connectors",
        {
          environment: "production",
          version: 0,
          scope: "supplier",
          name: "Re-added Supplier MCP",
          mcp_endpoint: "https://api.example.com/mcp",
        },
        "PUT",
      );
      assert.equal(response.status, 200);
      let child = await response.json();
      assert.equal(child.id, connectors.supplier.id);
      assert.ok(child.version > connectors.supplier.version);
      await action(connectors.supplier, "test", 409);
      child = await action(await action(child, "test"), "activate");
      const before = await stored(supplier.id);
      supplier = await updateOAuth(supplier);
      assert.equal(supplier.state, "configured");
      assert.equal(supplier.client_name, "Supplier OAuth2 client");
      assert.equal(
        (await stored(supplier.id)).sealed_secret,
        before.sealed_secret,
      );
      assert.equal(
        (await read()).units.find((u) => u.id === child.id).is_primary,
        false,
      );
      await updateOAuth(supplier, { client_id: "different-client" }, 400);
      await updateOAuth(supplier, { client_name: "x".repeat(101) }, 400);
      supplier = await updateOAuth(supplier, {
        client_secret: "private-secret-for-supplier-at-least-twenty",
        client_name: "Acme Supplier",
      });
      assert.equal(supplier.client_name, "Acme Supplier");
      assert.notEqual(
        (await stored(supplier.id)).sealed_secret,
        before.sealed_secret,
      );
      assert.equal(supplier.sealed_secret, undefined);
      assert.ok(!JSON.stringify(supplier).includes("private-secret"));
      supplier = await action(supplier, "test");
      child = (await read()).units.find((u) => u.id === child.id);
      response = await request(
        "/connectors",
        {
          environment: "production",
          version: child.version,
          id: child.id,
          scope: "supplier",
          name: "Updated Supplier MCP",
          mcp_endpoint: "https://api.example.com/mcp",
        },
        "PUT",
      );
      assert.equal(response.status, 200);
      child = await response.json();
      assert.equal(child.name, "Updated Supplier MCP");
      assert.equal(child.state, "configured");
      assert.equal(child.tools.length, 0);
      child = await action(await action(child, "test"), "activate");
      const buyerBeforeDelete = await stored(buyer.id);
      await remove(supplier);
      assert.ok(!(await read()).units.some((u) => u.scope === "supplier"));
      assert.equal((await stored(supplier.id)).sealed_secret, null);
      assert.equal((await stored(supplier.id)).client_name, null);
      assert.equal((await stored(child.id)).state, "deleted");
      assert.deepEqual(await stored(buyer.id), buyerBeforeDelete);
      const denied = member("supplier");
      await integration.attach(denied);
      assert.equal(denied.negotiation_connected, false);
      await assert.rejects(
        async () => integration.negotiator.list(denied),
        (e) => e.code === "integration_not_verified",
      );
      const deletedOAuth = await stored(supplier.id);
      const deletedUpdate = await request(
        "/oauth/supplier",
        {
          ...body,
          id: supplier.id,
          version: deletedOAuth.version,
          client_id: "client-supplier",
          client_secret: "private-secret-for-supplier-at-least-twenty",
        },
        "PUT",
      );
      assert.equal(deletedUpdate.status, 409);
      await assert.rejects(
        mutate("enable", await stored(supplier.id)),
        (e) => e.code === "PT409",
      );
      // Re-add through automatic registration recovers the original receipt/client.
      response = await request("/oauth/supplier/register", body);
      assert.equal(response.status, 200);
      supplier = await response.json();
      assert.equal(supplier.client_id, "client-supplier");
      assert.equal(registrations.size, 2);
      assert.equal(supplier.request_id, undefined);
      assert.equal(supplier.registration_receipts, undefined);
      await remove(supplier);
      // An existing client can also be added manually, with no upstream provisioning call.
      const registrationsBeforeManual = registrations.size;
      response = await request(
        "/oauth/supplier",
        {
          ...body,
          client_name: "  Supplier Partner  ",
          client_id: "client-supplier",
          client_secret: "private-secret-for-supplier-at-least-twenty",
        },
        "PUT",
      );
      assert.equal(response.status, 200);
      supplier = await response.json();
      assert.equal(supplier.client_name, "Supplier Partner");
      assert.equal(
        (await read()).units.find((unit) => unit.id === supplier.id)
          .client_name,
        "Supplier Partner",
      );
      assert.equal(registrations.size, registrationsBeforeManual);
      assert.equal(
        (
          await request(
            "/oauth/supplier",
            {
              ...body,
              client_id: "duplicate",
              client_secret: "private-secret",
            },
            "PUT",
          )
        ).status,
        409,
      );
      assert.equal(
        (
          await request(
            "/oauth/buyer",
            {
              ...body,
              id: supplier.id,
              version: supplier.version,
              client_id: "client-supplier",
              client_secret: "private-secret",
            },
            "PUT",
          )
        ).status,
        409,
      );
      await remove(supplier);
      await remove(buyer);
      const empty = await read();
      assert.equal(empty.units.length, 0);
      assert.equal(empty.connections.length, 0);
      for (const scope of ["buyer", "supplier"]) {
        const m = member(scope);
        await integration.attach(m);
        assert.equal(m.negotiation_connected, false);
        assert.equal(integration.negotiator.mcpConfigured(m), false);
      }
      assert.ok(
        (
          await db.query(
            "select sealed_secret from worktime.organization_connection_units where organization_id=$1",
            [org],
          )
        ).rows.every((r) => r.sealed_secret === null),
      );
      const {
        rows: [grants],
      } = await db.query(
        "select has_function_privilege('service_role','public.worktime_connection_units_v1(uuid,text,text,uuid,uuid,jsonb)','execute') as bypass_v1, has_function_privilege('service_role','public.worktime_connection_units_v2(uuid,text,text,uuid,uuid,jsonb)','execute') as bypass_v2",
      );
      assert.deepEqual(grants, { bypass_v1: false, bypass_v2: false });
      // A fresh organization receives its own independent manual configuration.
      const fresh = await service.rpc("worktime_connection_units", {
        target_organization: other,
        deployment_environment: "production",
        operation: "save_oauth",
        actor_id: owner,
        unit_id: null,
        payload: {
          version: 0,
          scope: "buyer",
          api_origin: "https://api.example.com",
          client_id: "other-client",
          sealed_secret: "v1.encrypted-server-test-placeholder",
        },
      });
      assert.equal(fresh.error, undefined);
      assert.equal(fresh.data.organization_id, other);
      assert.equal((await read()).units.length, 0);
    },
  );

  await t.test(
    "registration uses the selected environment and verifies the backend response",
    async () => {
      const production = await request("/oauth/buyer/register", body);
      assert.equal(production.status, 200);
      const productionClient = await production.json();
      const productionUnits = (await read()).units;

      const stagingInput = { ...body, environment: "staging" };
      wrongRegistrationEnvironment = true;
      try {
        const mismatch = await request("/oauth/buyer/register", stagingInput);
        assert.equal(mismatch.status, 502);
        assert.equal((await mismatch.json()).error, "organization_mismatch");
      } finally {
        wrongRegistrationEnvironment = false;
      }

      const pendingStaging = await request("?environment=staging", null, "GET");
      assert.equal((await pendingStaging.json()).units[0].state, "pending");
      const staging = await request("/oauth/buyer/register", stagingInput);
      assert.equal(staging.status, 200);
      const stagingClient = await staging.json();
      assert.equal(stagingClient.environment, "staging");
      assert.equal(stagingClient.client_id, "client-staging-buyer");
      assert.notEqual(stagingClient.client_id, productionClient.client_id);
      assert.deepEqual((await read()).units, productionUnits);

      const [first, retry] = calls
        .filter(({ url }) => url.endsWith("/v1/organizations/register"))
        .map(({ options }) => JSON.parse(options.body))
        .filter(({ environment }) => environment === "staging");
      assert.equal(first.org_id, org);
      assert.equal(first.org_code, "ACME-UNIT");
      assert.deepEqual(retry, first);

      assert.equal(registrations.size, 3);
    },
  );

  await t.test(
    "Buyer and Supplier requests use verified connections from the active environment",
    async () => {
      const runtimes = {
        production: integration,
        staging: createOrganizationIntegrations({
          ...options,
          env: { ...env, INTEGRATION_ENVIRONMENT: "staging" },
        }),
      };
      async function open(client) {
        const runtime = runtimes[client.environment];
        const m = member(client.scope);
        const readStart = unitReads.length;
        await runtime.attach(m);
        assert.deepEqual(unitReads.slice(readStart), [client.environment]);
        assert.equal(m.negotiation_connected, true);
        assert.deepEqual(await runtime.negotiator.list(m), {
          requisitions: [requisition],
        });
        assert.deepEqual(
          await runtime.negotiator.get(m, requisition.requisition_id),
          requisition,
        );
        assert.equal(
          calls.at(-1).options.headers.Authorization,
          `Bearer token-${client.client_id}`,
        );
        return m;
      }

      const restored = await request("/oauth/supplier/register", body);
      assert.equal(restored.status, 200);
      const productionSupplier = await action(await restored.json(), "test");
      assert.equal(
        productionSupplier.state,
        "verified",
        productionSupplier.error_code,
      );
      await assertBlocked("staging", "not_configured");
      const registration = await request("/oauth/supplier/register", {
        ...body,
        environment: "staging",
      });
      assert.equal(registration.status, 200);
      const stagingSupplier = await action(await registration.json(), "test");
      assert.equal(
        stagingSupplier.state,
        "verified",
        stagingSupplier.error_code,
      );
      for (const client of [stagingSupplier, productionSupplier]) {
        const runtime = runtimes[client.environment];
        const { units } = await read(client.environment);
        const buyer = units.find(
          (unit) => unit.kind === "oauth" && unit.scope === "buyer",
        );
        await open(await action(buyer, "test"));

        const supplier = await open(client);
        assert.equal(runtime.negotiator.mcpConfigured(supplier), false);
        const upstreamStart = calls.length;
        await assert.rejects(
          async () =>
            runtime.negotiator.result(supplier, requisition.requisition_id),
          { code: "mcp_not_verified" },
        );
        assert.equal(calls.length, upstreamStart);

        const savedConnector = units.find(
          (unit) => unit.kind === "mcp" && unit.scope === "supplier",
        );
        const connector = await request(
          "/connectors",
          {
            environment: client.environment,
            id: savedConnector?.id,
            version: savedConnector?.version ?? 0,
            scope: "supplier",
            name: "Supplier MCP",
            mcp_endpoint: "https://api.example.com/mcp",
          },
          "PUT",
        );
        const configured = await connector.json();
        assert.equal(connector.status, 200, JSON.stringify(configured));
        assert.equal(configured.oauth_id, client.id);
        await action(await action(configured, "test"), "activate");

        await runtime.attach(supplier);
        const result = await runtime.negotiator.result(
          supplier,
          requisition.requisition_id,
        );
        assert.equal(result.requisition_id, requisition.requisition_id);
        assert.equal(
          calls.at(-1).options.headers.Authorization,
          `Bearer token-${client.client_id}`,
        );
      }

      async function assertBlocked(environment, state) {
        const runtime = runtimes[environment];
        const m = member("supplier");
        const readStart = unitReads.length;
        const upstreamStart = calls.length;
        await runtime.attach(m);
        assert.deepEqual(unitReads.slice(readStart), [environment]);
        assert.equal(m.integration_state, state);
        assert.equal(m.negotiation_connected, false);
        for (const load of [
          () => runtime.negotiator.list(m),
          () => runtime.negotiator.get(m, requisition.requisition_id),
          () => runtime.negotiator.result(m, requisition.requisition_id),
        ]) {
          await assert.rejects(async () => load(), {
            code: "integration_not_verified",
          });
        }
        assert.equal(calls.length, upstreamStart);
      }
      const disabled = await action(productionSupplier, "disable");
      await assertBlocked("production", "disabled");
      const deleted = await request(
        `/units/${disabled.id}`,
        { environment: disabled.environment, version: disabled.version },
        "DELETE",
      );
      assert.equal(deleted.status, 200);
      await assertBlocked("production", "deleted");
      const stagingMember = await open(stagingSupplier);
      const quote = await runtimes.staging.negotiator.quote(
        stagingMember,
        requisition.requisition_id,
        {
          supplier_opening_quote: "500 units in four weeks.",
          supplier_mandate: "Confirm delivery date.",
        },
      );
      assert.equal(quote.status, "QUEUED_FOR_NEGOTIATION");
      assert.equal(
        calls.at(-1).options.headers.Authorization,
        `Bearer token-${stagingSupplier.client_id}`,
      );

      const otherSupplier = { ...member("supplier"), org_id: other };
      await integration.attach(otherSupplier);
      assert.equal(otherSupplier.negotiation_connected, false);

      await action(stagingSupplier, "disable");
      await assertBlocked("staging", "disabled");
    },
  );
});
