import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createWorkspaceApp } from "../server/app.js";

const member = {
  key: "buyer-acme",
  org_id: "acme",
  scope: "buyer",
  name: "Acme",
};
const env = {
  APP_ORIGIN: "https://workspace.example.com",
  WORKSPACE_MEMBERSHIPS_JSON: JSON.stringify({ "user-one": [member] }),
};
async function start(t, options = {}) {
  const calls = [];
  const app = createWorkspaceApp({
    env,
    serveStatic: false,
    authFactory: (req) => ({
      auth: {
        getUser: async () => ({
          data: {
            user:
              req.get("Cookie") === "session=valid"
                ? { id: "user-one", email: "buyer@example.com" }
                : null,
          },
        }),
      },
    }),
    negotiator: {
      list: async (m) => {
        calls.push(m);
        return { requisitions: [] };
      },
      create: async (m, input) => {
        calls.push({ m, input });
        return { requisition_id: "req_new" };
      },
      close: async (m, id) => {
        calls.push({ action: "close", m, id });
        return { requisition_id: id, status: "CLOSED" };
      },
      restart: async (m, id) => {
        calls.push({ action: "restart", m, id });
        return {
          requisition_id: id,
          status: "CLOSED",
          new_requisition_id: "req_next",
        };
      },
    },
    ...options,
  });
  const server = createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const origin = `http://127.0.0.1:${server.address().port}`;
  return {
    calls,
    request: (path, options = {}) => fetch(origin + path, options),
  };
}

test("no Auth configuration exposes only a signed-out session and blocks protected routes", async (t) => {
  const { request } = await start(t, { authFactory: undefined });
  const session = await (await request("/api/session")).json();
  assert.equal(session.google_enabled, false);
  assert.equal(session.demo_enabled, false);
  assert.equal(session.user, null);
  assert.equal((await request("/api/requisitions")).status, 503);
});

test("the session enables demo sign-in only in the active staging environment", async (t) => {
  for (const [configuration, demoEnabled] of [
    [
      {
        INTEGRATION_ENVIRONMENT: "production",
        VERCEL_ENV: "preview",
        VITE_SAMPLE_MODE: "true",
      },
      false,
    ],
    [{ INTEGRATION_ENVIRONMENT: "staging" }, true],
    [{ VERCEL_ENV: "preview" }, true],
    [{}, false],
  ]) {
    const { request } = await start(t, { env: { ...env, ...configuration } });
    for (const Cookie of ["", "session=valid"]) {
      const response = await request("/api/session", { headers: { Cookie } });
      assert.equal(response.status, 200);
      const session = await response.json();
      assert.equal(session.demo_enabled, demoEnabled);
      assert.equal(session.google_enabled, true);
    }
  }
});

test("Google login starts a PKCE flow with secure HTTP-only cookies and a fixed callback", async (t) => {
  const { request } = await start(t, {
    authFactory: undefined,
    env: {
      ...env,
      SUPABASE_URL: "https://identity.example.com",
      SUPABASE_PUBLISHABLE_KEY: "public-test-key",
    },
    fetcher: async () => {
      throw Error("OAuth initiation must not contact a remote server");
    },
  });
  const response = await request("/api/auth/google", { redirect: "manual" });
  assert.equal(response.status, 303);
  const target = new URL(response.headers.get("location"));
  assert.equal(target.origin, "https://identity.example.com");
  assert.equal(target.searchParams.get("provider"), "google");
  assert.equal(
    target.searchParams.get("redirect_to"),
    `${env.APP_ORIGIN}/api/auth/callback`,
  );
  assert.equal(target.searchParams.get("code_challenge_method"), "s256");
  assert.equal(target.searchParams.get("prompt"), "select_account");
  const cookies = response.headers.get("set-cookie");
  assert.match(cookies, /HttpOnly/);
  assert.match(cookies, /Secure/);
  assert.match(cookies, /SameSite=Lax/);
});

test("Google callback returns failed attempts to sign-in and completed sessions to the application", async (t) => {
  const exchanged = [];
  const { request } = await start(t, {
    authFactory: () => ({
      auth: {
        exchangeCodeForSession: async (code) => {
          exchanged.push(code);
          return { error: code === "valid" ? null : new Error("Expired code") };
        },
      },
    }),
  });
  for (const [query, destination] of [
    ["?error=access_denied", "/?auth=failed#/login"],
    ["?code=", "/?auth=failed#/login"],
    ["?code=expired", "/?auth=failed#/login"],
    ["?code=valid", "/"],
  ]) {
    const response = await request(`/api/auth/callback${query}`, {
      redirect: "manual",
    });
    assert.equal(response.status, 303);
    assert.equal(response.headers.get("location"), destination);
  }
  assert.deepEqual(exchanged, ["expired", "valid"]);
});

test("sign-out revokes the session and clears its browser cookie", async (t) => {
  const user = { id: "user-one", email: "buyer@example.com" };
  const token = "test-access-token";
  let revoked = false;
  const { request } = await start(t, {
    authFactory: undefined,
    env: {
      ...env,
      SUPABASE_URL: "https://identity.example.com",
      SUPABASE_PUBLISHABLE_KEY: "public-test-key",
    },
    fetcher: async (url, options) => {
      const path = new URL(url).pathname;
      if (path === "/auth/v1/token") {
        return Response.json({
          access_token: token,
          refresh_token: "test-refresh-token",
          expires_in: 3600,
          token_type: "bearer",
          user,
        });
      }
      assert.equal(
        new Headers(options.headers).get("Authorization"),
        `Bearer ${token}`,
      );
      if (path === "/auth/v1/user") return Response.json(user);
      if (path === "/rest/v1/rpc/worktime_directory")
        return Response.json({
          organizations: [],
          workspaces: [],
          incoming_requests: [],
          outgoing_requests: [],
          incoming_organization_requests: [],
          outgoing_organization_requests: [],
        });
      assert.equal(path, "/auth/v1/logout");
      assert.equal(options.method, "POST");
      revoked = true;
      return new Response(null, { status: 204 });
    },
  });
  const entry = await request("/api/auth/google", { redirect: "manual" });
  const verifier = entry.headers
    .getSetCookie()
    .map((cookie) => cookie.split(";", 1)[0])
    .join("; ");
  const signedIn = await request("/api/auth/callback?code=test-code", {
    redirect: "manual",
    headers: { Cookie: verifier },
  });
  assert.equal(signedIn.headers.get("location"), "/");
  const sessionCookie = signedIn.headers
    .getSetCookie()
    .find((cookie) => cookie.startsWith("sb-identity-auth-token="))
    ?.split(";", 1)[0];
  assert.ok(sessionCookie);
  const session = await request("/api/session", {
    headers: { Cookie: sessionCookie },
  });
  assert.equal((await session.json()).user.id, user.id);

  const logout = await request("/api/auth/logout", {
    method: "POST",
    headers: { Cookie: sessionCookie, Origin: env.APP_ORIGIN },
  });
  assert.equal(logout.status, 204);
  assert.equal(revoked, true);
  assert.match(
    logout.headers.get("set-cookie"),
    /sb-identity-auth-token=;[^,]*Max-Age=0/,
  );
  assert.equal((await (await request("/api/session")).json()).user, null);
});

test("verified user and explicit workspace membership are both required", async (t) => {
  const { request, calls } = await start(t);
  assert.equal(
    (
      await request("/api/requisitions", {
        headers: { "X-Workspace": member.key },
      })
    ).status,
    401,
  );
  assert.equal(
    (
      await request("/api/requisitions", {
        headers: { Cookie: "session=valid", "X-Workspace": "other-org" },
      })
    ).status,
    403,
  );
  const result = await request("/api/requisitions", {
    headers: { Cookie: "session=valid", "X-Workspace": member.key },
  });
  assert.equal(result.status, 200);
  assert.deepEqual(calls, [member]);
  assert.match(result.headers.get("cache-control"), /no-store/);
  assert.match(
    result.headers.get("content-security-policy"),
    /frame-ancestors 'none'/,
  );
});

test("a browser demo-session flag cannot authenticate the connected gateway", async (t) => {
  const { request, calls } = await start(t);
  const response = await request("/api/requisitions", {
    headers: {
      "X-Workspace": member.key,
      Cookie: "work-companion.demo-session.v1=simulated-user",
    },
  });
  assert.equal(response.status, 401);
  assert.equal(calls.length, 0);
});

test("workspace administration uses the signed-in Supabase client and keeps legacy memberships", async (t) => {
  const personalId = "10000000-0000-4000-8000-000000000010";
  const calls = [];
  const { request } = await start(t, {
    authFactory: (req) => ({
      auth: {
        getUser: async () => ({
          data: {
            user:
              req.get("Cookie") === "session=valid" ? { id: "user-one" } : null,
          },
        }),
      },
      rpc: async (method, args) => {
        calls.push({ method, args });
        if (method === "worktime_directory")
          return {
            data: {
              organizations: [],
              workspaces: [
                {
                  id: personalId,
                  name: "My Supplier Workspace",
                  scope: "supplier",
                  organization_id: null,
                  organization_name: null,
                  can_manage: true,
                },
              ],
              incoming_requests: [],
              outgoing_requests: [],
              incoming_organization_requests: [],
              outgoing_organization_requests: [],
            },
          };
        assert.equal(method, "worktime_create_workspace");
        return { data: personalId };
      },
    }),
  });
  const body = JSON.stringify({
    name: " My Supplier Workspace ",
    scope: "supplier",
  });
  const headers = {
    Origin: env.APP_ORIGIN,
    "Content-Type": "application/json",
  };
  const unsigned = await request("/api/workspaces", {
    method: "POST",
    headers,
    body,
  });
  assert.equal(unsigned.status, 401);
  assert.equal(calls.length, 0);
  const created = await request("/api/workspaces", {
    method: "POST",
    headers: { ...headers, Cookie: "session=valid" },
    body,
  });
  assert.equal(created.status, 201);
  assert.deepEqual(await created.json(), { id: personalId });
  assert.deepEqual(calls[0], {
    method: "worktime_create_workspace",
    args: {
      workspace_name: "My Supplier Workspace",
      workspace_scope: "supplier",
      target_organization: null,
    },
  });
  const signedIn = await request("/api/session", {
    headers: { Cookie: "session=valid" },
  });
  const session = await signedIn.json();
  assert.deepEqual(session.memberships[0], member);
  assert.equal(session.memberships[1].workspace_id, personalId);
  assert.equal(session.memberships[1].negotiation_connected, false);
  assert.deepEqual(session.workspace_directory.organizations, []);
});

test("organization creation requires and normalizes a global organization code", async (t) => {
  const organizationId = "10000000-0000-4000-8000-000000000022";
  const calls = [];
  const { request } = await start(t, {
    authFactory: (req) => ({
      auth: {
        getUser: async () => ({
          data: {
            user:
              req.get("Cookie") === "session=valid" ? { id: "user-one" } : null,
          },
        }),
      },
      rpc: async (method, args) => {
        calls.push({ method, args });
        if (method === "worktime_directory")
          return {
            data: {
              organizations: [],
              workspaces: [],
              incoming_requests: [],
              outgoing_requests: [],
              incoming_organization_requests: [],
              outgoing_organization_requests: [],
            },
          };
        assert.equal(method, "worktime_create_organization");
        return { data: organizationId };
      },
    }),
  });
  const headers = {
    Origin: env.APP_ORIGIN,
    "Content-Type": "application/json",
    Cookie: "session=valid",
  };
  const invalid = await request("/api/organizations", {
    method: "POST",
    headers,
    body: JSON.stringify({ name: "Acme", code: "*" }),
  });
  assert.equal(invalid.status, 400);
  assert.equal(calls.length, 0);
  const created = await request("/api/organizations", {
    method: "POST",
    headers,
    body: JSON.stringify({ name: "Acme Electronics", code: " acme-01 " }),
  });
  assert.equal(created.status, 201);
  assert.deepEqual(await created.json(), { id: organizationId });
  assert.deepEqual(calls[0], {
    method: "worktime_create_organization",
    args: {
      organization_name: "Acme Electronics",
      organization_code: "ACME-01",
    },
  });
});

test("managed workspace membership is checked before a negotiation request", async (t) => {
  const workspaceId = "10000000-0000-4000-8000-000000000010";
  const orgId = "10000000-0000-4000-8000-000000000020";
  const { request, calls } = await start(t, {
    env: {
      ...env,
      WORKSPACE_INTEGRATIONS_JSON: JSON.stringify({
        [workspaceId]: { client_id: "fixture", client_secret: "fixture" },
      }),
    },
    authFactory: (req) => ({
      auth: {
        getUser: async () => ({ data: { user: { id: "user-one" } } }),
      },
      rpc: async (method, args) => {
        assert.equal(method, "worktime_workspace");
        assert.equal(args.workspace_id, workspaceId);
        const mode = req.get("Cookie");
        if (mode === "session=missing-grant") return { data: null };
        const organization_id = mode === "session=personal" ? null : orgId;
        return {
          data: {
            id: workspaceId,
            name: "Sourcing",
            scope: "buyer",
            organization_id,
            organization_name: organization_id ? "Worktime organization" : null,
            can_manage: false,
          },
        };
      },
    }),
  });
  for (const [mode, expected] of [
    ["missing-grant", 403],
    ["personal", 409],
  ]) {
    const response = await request("/api/requisitions", {
      headers: { Cookie: `session=${mode}`, "X-Workspace": workspaceId },
    });
    assert.equal(response.status, expected);
  }
  assert.equal(calls.length, 0);
  const response = await request("/api/requisitions", {
    headers: { Cookie: "session=granted", "X-Workspace": workspaceId },
  });
  assert.equal(response.status, 200);
  assert.equal(calls[0].org_id, orgId);
  assert.equal(calls[0].scope, "buyer");
});

test("one verified user can open distinct Buyer and Supplier contexts for the same organization", async (t) => {
  const supplier = {
    ...member,
    key: "supplier-acme",
    scope: "supplier",
    workspace_id: "acme-workplace",
  };
  const buyer = { ...member, workspace_id: "acme-workplace" };
  const { request, calls } = await start(t, {
    env: {
      ...env,
      WORKSPACE_MEMBERSHIPS_JSON: JSON.stringify({
        "user-one": [buyer, supplier],
      }),
    },
  });
  for (const key of [buyer.key, supplier.key]) {
    const response = await request("/api/requisitions", {
      headers: { Cookie: "session=valid", "X-Workspace": key },
    });
    assert.equal(response.status, 200);
  }
  assert.deepEqual(
    calls.map((m) => [m.org_id, m.scope]),
    [
      ["acme", "buyer"],
      ["acme", "supplier"],
    ],
  );
});

test("cross-origin writes and forged buyer identity are rejected", async (t) => {
  const { request, calls } = await start(t);
  const headers = {
    Cookie: "session=valid",
    "X-Workspace": member.key,
    "Content-Type": "application/json",
  };
  const input = {
    supplier_org_id: "pacific",
    buyer_mandate: "private",
    max_rounds: 6,
  };
  assert.equal(
    (
      await request("/api/requisitions", {
        method: "POST",
        headers: { ...headers, Origin: "https://attacker.example.com" },
        body: JSON.stringify(input),
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await request("/api/requisitions", {
        method: "POST",
        headers: { ...headers, Origin: env.APP_ORIGIN },
        body: JSON.stringify({ ...input, buyer_org_id: "forged" }),
      })
    ).status,
    400,
  );
  const valid = await request("/api/requisitions", {
    method: "POST",
    headers: { ...headers, Origin: env.APP_ORIGIN },
    body: JSON.stringify(input),
  });
  assert.equal(valid.status, 201);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].m, member);
});

test("closing or starting a new negotiation attempt requires an authorized workspace", async (t) => {
  const { request, calls } = await start(t);
  const headers = { Origin: env.APP_ORIGIN, "X-Workspace": member.key };
  for (const action of ["close", "restart"]) {
    const path = `/api/requisitions/req_one/${action}`;
    assert.equal(
      (await request(path, { method: "POST", headers })).status,
      401,
    );
    const response = await request(path, {
      method: "POST",
      headers: { ...headers, Cookie: "session=valid" },
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      requisition_id: "req_one",
      status: "CLOSED",
      ...(action === "restart" && { new_requisition_id: "req_next" }),
    });
  }
  assert.deepEqual(calls, [
    { action: "close", m: member, id: "req_one" },
    { action: "restart", m: member, id: "req_one" },
  ]);
});

test("decisions require a stable UUID and renegotiation requires an updated mandate", async (t) => {
  const { request } = await start(t);
  const headers = {
    Cookie: "session=valid",
    "X-Workspace": member.key,
    Origin: env.APP_ORIGIN,
    "Content-Type": "application/json",
  };
  const noKey = await request("/api/requisitions/req_one/decision", {
    method: "POST",
    headers,
    body: JSON.stringify({ decision: "approve" }),
  });
  assert.equal(noKey.status, 400);
  const noMandate = await request("/api/requisitions/req_one/decision", {
    method: "POST",
    headers: { ...headers, "Idempotency-Key": crypto.randomUUID() },
    body: JSON.stringify({ decision: "renegotiate" }),
  });
  assert.equal(noMandate.status, 400);
});

test("malformed JSON returns a validation response and billing stays unavailable", async (t) => {
  const { request } = await start(t);
  const headers = {
    Cookie: "session=valid",
    "X-Workspace": member.key,
    Origin: env.APP_ORIGIN,
    "Content-Type": "application/json",
  };
  assert.equal(
    (await request("/api/advisor", { method: "POST", headers, body: "{" }))
      .status,
    400,
  );
  const billing = await (await request("/api/credits", { headers })).json();
  assert.equal(billing.enabled, false);
  assert.equal(billing.balance, null);
});
