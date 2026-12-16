import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import { activeIntegrationEnvironment } from "../shared/integration-environment.js";
import { AppError } from "./contracts.js";
import { createNegotiator } from "./negotiator.js";
import {
  endpointPolicy,
  secretVault,
  connectionContext,
} from "./integration-security.js";

const environment = z.enum(["production", "staging"]);
const role = z.enum(["buyer", "supplier"]);
const version = z.number().int().nonnegative();
const identity = z.object({
  org_id: z.string(),
  scope: role,
  client_id: z.string(),
});
const toolSchema = z.object({
  name: z.string().regex(/^[A-Za-z0-9_-]{1,59}$/),
  description: z.string().max(600).optional(),
  annotations: z
    .object({
      readOnlyHint: z.boolean().optional(),
      destructiveHint: z.boolean().optional(),
    })
    .optional(),
});
const methods = [
  "list",
  "get",
  "create",
  "quote",
  "close",
  "restart",
  "decide",
  "document",
  "tools",
  "result",
];
export function connectionMetadata(c) {
  if (!c) return null;
  return {
    id: c.id,
    organization_id: c.organization_id,
    scope: c.scope,
    environment: c.environment,
    api_origin: c.api_origin,
    mcp_endpoint: c.mcp_endpoint,
    token_url: `${c.api_origin}/oauth2/token`,
    client_id: c.client_id,
    has_secret: !!c.sealed_secret,
    version: c.version,
    state: c.state,
    oauth_verified_at: c.oauth_verified_at,
    mcp_verified_at: c.mcp_verified_at,
    checked_at: c.checked_at,
    tools: c.tools,
    server_info: c.server_info,
    error_code: c.error_code,
  };
}
async function rpc(client, name, args) {
  const { data, error } = await client.rpc(name, args);
  if (!error) return data;
  if (/^PT(400|401|403|404|409)$/.test(error.code))
    throw new AppError(
      Number(error.code.slice(2)),
      "integration_request",
      error.message,
    );
  throw new AppError(
    503,
    "integration_store_unavailable",
    "Organization integrations need their database migration and server configuration.",
  );
}
export function createOrganizationIntegrations({
  env = process.env,
  fetcher = fetch,
  legacy,
  serviceClient,
  lookup,
} = {}) {
  const vault = secretVault(env);
  const service =
    serviceClient ??
    (env.SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY
      ? createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
          auth: {
            persistSession: false,
            autoRefreshToken: false,
            detectSessionInUrl: false,
          },
          global: { fetch: fetcher },
        })
      : null);
  const policy = endpointPolicy(env, { fetcher, lookup });
  const activeEnvironment = environment.parse(
    activeIntegrationEnvironment(env),
  );
  const records = new WeakMap();
  const adapters = new Map();
  const available = !!service && !!vault;
  async function store(
    org,
    scope,
    deploymentEnvironment,
    operation = "read",
    actor = null,
    payload = {},
  ) {
    if (!service)
      throw new AppError(
        503,
        "integration_store_unavailable",
        "Configure the server integration store before saving connections.",
      );
    return rpc(service, "worktime_integration_store", {
      target_organization: org,
      market_role: scope,
      deployment_environment: deploymentEnvironment,
      operation,
      actor_id: actor,
      payload,
    });
  }
  function adapter(c) {
    const cacheKey = `${c.id}:${c.version}`;
    if (adapters.has(cacheKey)) return adapters.get(cacheKey);
    if (!vault)
      throw new AppError(
        503,
        "credential_storage_unavailable",
        "Configure the server integration encryption key.",
      );
    policy.validate(c.api_origin, c.mcp_endpoint);
    const secret = vault.open(c.sealed_secret, connectionContext(c));
    const client = createNegotiator({
      origin: c.api_origin,
      mcpEndpoint: c.mcp_endpoint,
      credentials: (m) =>
        m.org_id === c.organization_id && m.scope === c.scope
          ? { client_id: c.client_id, client_secret: secret }
          : null,
      allowedReadTools:
        c.state === "mcp_verified"
          ? c.tools.filter((t) => t.approved).map((t) => t.name)
          : [],
      fetcher: policy.fetch,
    });
    if (adapters.size >= 500) adapters.delete(adapters.keys().next().value);
    adapters.set(cacheKey, client);
    return client;
  }
  function resolved(member) {
    const c = records.get(member);
    if (c === undefined || c === null) return legacy;
    if (!["oauth_verified", "mcp_verified"].includes(c.state) || !vault)
      throw new AppError(
        409,
        "integration_not_verified",
        "Save and verify this organization's connection before using it.",
      );
    return adapter(c);
  }
  const negotiator = {
    configured: (m) => {
      try {
        return resolved(m).configured(m);
      } catch {
        return false;
      }
    },
    mcpConfigured: (m) => {
      const c = records.get(m);
      return c ? c.state === "mcp_verified" && !!vault : !!legacy.configured(m);
    },
    ...Object.fromEntries(
      methods.map((name) => [
        name,
        (m, ...args) => {
          const c = records.get(m);
          if (
            c &&
            ["tools", "result"].includes(name) &&
            c.state !== "mcp_verified"
          )
            throw new AppError(
              409,
              "mcp_not_verified",
              "Test MCP for this organization and role before using its tools.",
            );
          return resolved(m)[name](m, ...args);
        },
      ]),
    ),
  };
  async function attach(member) {
    if (
      !service ||
      !member.org_id ||
      !z.uuid().safeParse(member.key).success ||
      !z.uuid().safeParse(member.org_id).success
    )
      return member;
    const c = await store(member.org_id, member.scope, activeEnvironment);
    records.set(member, c);
    member.negotiation_connected = negotiator.configured(member);
    member.integration_state =
      c?.state ??
      (member.negotiation_connected ? "legacy_configured" : "not_configured");
    return member;
  }
  async function requireOwner(req) {
    return rpc(req.authClient, "worktime_integration_owner", {
      target_organization: z.uuid().parse(req.params.org),
    });
  }
  function ready() {
    if (!available)
      throw new AppError(
        503,
        "integration_store_unavailable",
        "Configure the server integration store and encryption key before saving connections.",
      );
  }
  async function readConnections(organizationId, target) {
    return available
      ? Promise.all(
          ["buyer", "supplier"].map(async (scope) =>
            connectionMetadata(await store(organizationId, scope, target)),
          ),
        )
      : [];
  }
  function register(app) {
    const path = "/api/organizations/:org/integrations/negotiator";
    app.get(path, async (req, res) => {
      const organization = await requireOwner(req);
      const target = environment.parse(
        req.query.environment ?? activeEnvironment,
      );
      const connections = available
        ? await Promise.all(
            ["buyer", "supplier"].map(async (scope) =>
              connectionMetadata(await store(organization.id, scope, target)),
            ),
          )
        : [];
      res.json({
        organization,
        available,
        active_environment: activeEnvironment,
        environment: target,
        allowed_origins: policy.origins,
        connections,
      });
    });
    app.put(`${path}/:role`, async (req, res) => {
      const organization = await requireOwner(req);
      ready();
      const scope = role.parse(req.params.role);
      const input = z
        .strictObject({
          environment,
          version,
          api_origin: z.url(),
          mcp_endpoint: z.url(),
          client_id: z.string().trim().min(1).max(200),
          client_secret: z.string().min(1).max(8000).optional(),
        })
        .parse(req.body);
      const endpoints = policy.validate(input.api_origin, input.mcp_endpoint);
      const previous = await store(organization.id, scope, input.environment);
      if (
        !input.client_secret &&
        (!previous || previous.client_id !== input.client_id)
      )
        throw new AppError(
          400,
          "secret_required",
          "Enter a new client secret for this client ID.",
        );
      const context = {
        organization_id: organization.id,
        scope,
        environment: input.environment,
      };
      const sealed = input.client_secret
        ? vault.seal(input.client_secret, connectionContext(context))
        : previous.sealed_secret;
      const result = await store(
        organization.id,
        scope,
        input.environment,
        "save",
        req.userId,
        {
          ...endpoints,
          client_id: input.client_id,
          sealed_secret: sealed,
          version: input.version,
        },
      );
      adapters.clear();
      res.json(connectionMetadata(result));
    });
    app.post(`${path}/:role/disable`, async (req, res) => {
      const organization = await requireOwner(req);
      ready();
      const input = z.strictObject({ environment, version }).parse(req.body);
      const result = await store(
        organization.id,
        role.parse(req.params.role),
        input.environment,
        "disable",
        req.userId,
        input,
      );
      adapters.clear();
      res.json(connectionMetadata(result));
    });
    app.post(`${path}/:role/test`, async (req, res) => {
      const organization = await requireOwner(req);
      ready();
      const scope = role.parse(req.params.role);
      const input = z
        .strictObject({ environment, version, kind: z.enum(["oauth", "mcp"]) })
        .parse(req.body);
      const c = await store(organization.id, scope, input.environment);
      if (!c || c.state === "disabled" || c.version !== input.version)
        throw new AppError(
          409,
          "connection_changed",
          "Save the connection and refresh before testing it.",
        );
      // A fresh adapter makes Test OAuth verify the supplied credential instead of a cached access token.
      adapters.clear();
      const client = adapter(c);
      const member = { key: c.id, org_id: organization.id, scope };
      let verifiedOAuth = false;
      let check;
      try {
        const who = identity.parse(await client.identity(member));
        if (
          who.org_id !== organization.id ||
          who.scope !== scope ||
          who.client_id !== c.client_id
        )
          throw new AppError(
            409,
            "organization_mismatch",
            "The credential does not match this organization and role.",
          );
        verifiedOAuth = true;
        check = { state: "oauth_verified", tools: [] };
        if (input.kind === "mcp") {
          const discovery = await client.probeMcp(member);
          if (
            discovery.nextCursor ||
            !Array.isArray(discovery.tools) ||
            discovery.tools.length > 100
          )
            throw new AppError(
              502,
              "mcp_discovery_failed",
              "The server returned unsupported tool discovery.",
            );
          const tools = discovery.tools.map((raw) => {
            const t = toolSchema.parse({
              ...raw,
              description: String(raw.description ?? "").slice(0, 600),
            });
            return {
              name: t.name,
              description: t.description,
              read_only:
                t.annotations?.readOnlyHint === true &&
                t.annotations?.destructiveHint !== true,
              approved:
                t.name === "get_negotiation_result" &&
                t.annotations?.readOnlyHint === true &&
                t.annotations?.destructiveHint !== true,
            };
          });
          if (!tools.some((t) => t.approved))
            throw new AppError(
              403,
              "mcp_read_tool_missing",
              "The expected read-only negotiation result tool is unavailable.",
            );
          const info = z
            .object({ name: z.string().max(120), version: z.string().max(80) })
            .parse(discovery.serverInfo);
          check = { state: "mcp_verified", tools, server_info: info };
        }
      } catch (error) {
        const codes = new Set([
          "organization_mismatch",
          "integration_auth_failed",
          "integration_scope_mismatch",
          "mcp_error",
          "mcp_tool_error",
          "mcp_discovery_failed",
          "mcp_read_tool_missing",
          "endpoint_not_allowed",
          "credential_storage_unavailable",
        ]);
        check = {
          state: verifiedOAuth ? "oauth_verified" : "error",
          tools: [],
          error_code: codes.has(error.code)
            ? error.code
            : "connection_test_failed",
        };
      }
      const result = await store(
        organization.id,
        scope,
        input.environment,
        "check",
        req.userId,
        { ...check, version: input.version, check_kind: `test_${input.kind}` },
      );
      adapters.clear();
      res.json(connectionMetadata(result));
    });
  }
  return {
    attach,
    negotiator,
    register,
    available,
    activeEnvironment,
    readConnections,
  };
}
