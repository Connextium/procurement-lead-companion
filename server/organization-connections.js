import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import { AppError } from "./contracts.js";
import { createNegotiator } from "./negotiator.js";
import { createOrganizationIntegrations as createLegacy } from "./organization-integrations.js";
import { endpointPolicy, secretVault } from "./integration-security.js";

const environment = z.enum(["production", "staging"]);
const role = z.enum(["buyer", "supplier"]);
const oauthForRole = (units, scope) =>
  units.find((unit) => unit.kind === "oauth" && unit.scope === scope);
const baseInput = { environment, version: z.number().int().nonnegative() };
const clientName = z.string().trim().min(1).max(100).optional();
const context = (c) =>
  JSON.stringify([
    "negotiator",
    c.organization_id,
    c.environment,
    "role-oauth",
    c.scope,
    c.id,
  ]);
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
export function unitMetadata(c) {
  if (!c) return null;
  const s = c.settings;
  // Explicit fields only: neither sealed credentials nor registration receipts
  // may leave the gateway, including in error or pending states.
  return {
    id: c.id,
    kind: c.kind,
    scope: c.scope,
    environment: c.environment,
    version: c.version,
    state: c.state,
    is_primary: c.is_primary,
    checked_at: c.checked_at,
    error_code: c.error_code,
    api_origin: s.api_origin,
    token_url: s.api_origin ? `${s.api_origin}/oauth2/token` : undefined,
    client_id: s.client_id,
    client_name: c.client_name ?? undefined,
    has_secret: !!c.sealed_secret,
    name: s.name,
    mcp_endpoint: s.mcp_endpoint,
    oauth_id: s.oauth_id,
    tools: s.tools ?? [],
    server_info: s.server_info ?? null,
  };
}
export function createOrganizationIntegrations(options = {}) {
  const { env = process.env, fetcher = fetch, lookup } = options;
  const old = createLegacy(options);
  const service =
    options.serviceClient ??
    (env.SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY
      ? createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
          auth: { persistSession: false, autoRefreshToken: false },
          global: { fetch: fetcher },
        })
      : null);
  const vault = secretVault(env),
    policy = endpointPolicy(env, { fetcher, lookup });
  const activeEnvironment = old.activeEnvironment,
    records = new WeakMap(),
    adapters = new Map();
  const environmentName =
    activeEnvironment === "production" ? "Production" : "Staging";
  const available = !!service && !!vault;
  const registrationAvailable =
    available &&
    Buffer.byteLength(env.NEGOTIATOR_REGISTRATION_TOKEN ?? "") >= 32;
  async function store(
    org,
    target,
    operation = "read",
    actor = null,
    unit = null,
    payload = {},
  ) {
    if (!service)
      throw new AppError(
        503,
        "integration_store_unavailable",
        "Configure the server integration store.",
      );
    const { data, error } = await service.rpc("worktime_connection_units", {
      target_organization: org,
      deployment_environment: target,
      operation,
      actor_id: actor,
      unit_id: unit,
      payload,
    });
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
      "Apply the organization connection units migration and configure the server integration store.",
    );
  }
  function ready() {
    if (!available)
      throw new AppError(
        503,
        "integration_store_unavailable",
        "Configure the integration store and encryption key first.",
      );
  }
  function client(oauth, connector) {
    if (!vault)
      throw new AppError(
        503,
        "credential_storage_unavailable",
        "Configure the integration encryption key.",
      );
    policy.validate(
      oauth.settings.api_origin,
      connector?.settings.mcp_endpoint,
    );
    const key = `${oauth.id}:${oauth.version}:${connector?.id ?? "rest"}:${connector?.version ?? 0}`;
    if (adapters.has(key)) return adapters.get(key);
    const secret = vault.open(oauth.sealed_secret, context(oauth));
    const adapter = createNegotiator({
      origin: oauth.settings.api_origin,
      mcpEndpoint: connector?.settings.mcp_endpoint,
      credentials: (m) =>
        m.org_id === oauth.organization_id && m.scope === oauth.scope
          ? { client_id: oauth.settings.client_id, client_secret: secret }
          : null,
      allowedReadTools:
        connector?.state === "verified"
          ? connector.settings.tools
              .filter((t) => t.approved)
              .map((t) => t.name)
          : [],
      fetcher: policy.fetch,
    });
    if (adapters.size >= 500) adapters.clear();
    adapters.set(key, adapter);
    return adapter;
  }
  function resolve(m, mcp = false) {
    const connection = records.get(m);
    if (!connection) return old.negotiator;
    const { oauth, connector } = connection;
    if (oauth?.state !== "verified")
      throw new AppError(
        409,
        "integration_not_verified",
        `Verify the organization’s ${m.scope === "supplier" ? "Supplier" : "Buyer"} OAuth2 client for ${environmentName} in Settings.`,
      );
    if (mcp && !connector)
      throw new AppError(
        409,
        "mcp_not_verified",
        `Verify and activate the MCP connector for ${environmentName} in Settings.`,
      );
    return client(oauth, mcp ? connector : undefined);
  }
  const negotiator = {
    configured: (m) => {
      try {
        return resolve(m).configured(m);
      } catch {
        return false;
      }
    },
    mcpConfigured: (m) => {
      try {
        resolve(m, true);
        return records.has(m) || old.negotiator.mcpConfigured(m);
      } catch {
        return false;
      }
    },
    ...Object.fromEntries(
      methods.map((name) => [
        name,
        (m, ...args) =>
          resolve(m, ["tools", "result"].includes(name))[name](m, ...args),
      ]),
    ),
  };
  async function attach(m) {
    if (
      !service ||
      !z.uuid().safeParse(m.org_id).success ||
      !z.uuid().safeParse(m.key).success
    )
      return old.attach(m);
    const units = await store(m.org_id, activeEnvironment);
    if (!units.length) {
      records.delete(m);
      return old.attach(m);
    }
    const oauth = oauthForRole(units, m.scope);
    const connector = units.find(
      (unit) =>
        unit.kind === "mcp" &&
        unit.scope === m.scope &&
        unit.is_primary &&
        unit.state === "verified" &&
        unit.settings.oauth_id === oauth?.id,
    );
    records.set(m, { oauth, connector });
    m.negotiation_connected = negotiator.configured(m);
    m.integration_state = oauth?.state ?? "not_configured";
    return m;
  }
  async function owner(req) {
    const { data, error } = await req.authClient.rpc(
      "worktime_integration_owner",
      { target_organization: z.uuid().parse(req.params.org) },
    );
    if (error)
      throw new AppError(
        error.code === "PT404" ? 404 : 503,
        "integration_access",
        "Organization settings are available to the owner only.",
      );
    return data;
  }
  async function getUnit(org, target, id, expected) {
    const units = await store(org, target),
      c = units.find((c) => c.id === id);
    if (!c || c.version !== expected)
      throw new AppError(
        409,
        "connection_changed",
        "Refresh this setup unit before continuing.",
      );
    return {
      c,
      oauth: oauthForRole(units, c.scope),
    };
  }
  async function checkIdentity(adapter, oauth, scope) {
    const who = await adapter.identity({
      key: `${oauth.id}:${scope}`,
      org_id: oauth.organization_id,
      scope,
    });
    if (
      who.org_id !== oauth.organization_id ||
      who.scope !== scope ||
      who.client_id !== oauth.settings.client_id
    )
      throw new AppError(
        409,
        "organization_mismatch",
        "The credential does not match this organization and role.",
      );
  }
  function register(app) {
    const path = "/api/organizations/:org/integrations/negotiator";
    app.get(path, async (req, res) => {
      const organization = await owner(req),
        target = environment.parse(req.query.environment ?? activeEnvironment);
      let units = [],
        configured = available;
      if (configured) {
        try {
          units = await store(organization.id, target);
        } catch (e) {
          if (e.code !== "integration_store_unavailable") throw e;
          configured = false;
        }
      }
      res.json({
        organization,
        available: configured,
        registration_available: configured && registrationAvailable,
        environment: target,
        active_environment: activeEnvironment,
        allowed_origins: policy.origins,
        units: units.filter((c) => c.state !== "deleted").map(unitMetadata),
        connections:
          configured && !units.length
            ? await old.readConnections(organization.id, target)
            : [],
      });
    });
    app.post(`${path}/oauth/:role/register`, async (req, res) => {
      const org = await owner(req);
      ready();
      if (!registrationAvailable)
        throw new AppError(
          503,
          "registration_unavailable",
          "Configure the trusted organization registration token on both servers first.",
        );
      const scope = role.parse(req.params.role);
      const input = z
        .strictObject({
          ...baseInput,
          api_origin: z.url(),
          client_name: clientName,
        })
        .parse(req.body);
      const endpoint = policy.validate(input.api_origin);
      const c = await store(
        org.id,
        input.environment,
        "begin_registration",
        req.userId,
        null,
        { ...input, ...endpoint, scope },
      );
      if (c.state !== "pending") return res.json(unitMetadata(c));
      // A durable receipt is saved before the network call. Retrying recovers
      // the same backend client after a timeout, restart or lost response.
      let response;
      try {
        response = await policy.fetch(
          `${c.settings.api_origin}/v1/organizations/register`,
          {
            method: "POST",
            headers: {
              Authorization: `Bearer ${env.NEGOTIATOR_REGISTRATION_TOKEN}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              org_id: org.id,
              org_code: org.code,
              name: org.name,
              request_id: c.settings.request_id,
              scope,
              environment: input.environment,
            }),
            signal: AbortSignal.timeout(20000),
          },
        );
      } catch {
        throw new AppError(
          502,
          "registration_failed",
          "Registration was not confirmed. Retry this unit to recover the same registration.",
        );
      }
      if (!response.ok)
        throw new AppError(
          response.status === 409 ? 409 : 502,
          "registration_failed",
          response.status === 409
            ? `The organization code or OAuth2 registration is already in use in ${input.environment}. Contact the administrator to reconcile it.`
            : "Registration could not complete. Check backend configuration and retry this unit.",
        );
      const result = z
        .object({
          org_id: z.uuid(),
          org_code: z.string(),
          client_id: z.string().min(1).max(200),
          client_secret: z.string().min(20).max(8000),
          scope: role,
          environment: environment.optional(),
        })
        .parse(await response.json());
      if (
        result.org_id !== org.id ||
        result.org_code !== org.code ||
        result.scope !== scope ||
        result.environment !== input.environment
      )
        throw new AppError(
          502,
          "organization_mismatch",
          "Backend registration did not match this organization, role, and environment.",
        );
      let saved;
      try {
        saved = await store(
          org.id,
          input.environment,
          "complete_registration",
          req.userId,
          c.id,
          {
            version: c.version,
            client_id: result.client_id,
            sealed_secret: vault.seal(result.client_secret, context(c)),
          },
        );
      } catch (e) {
        if (e.status !== 409) throw e;
        saved = (await store(org.id, input.environment)).find(
          (u) => u.id === c.id,
        );
        if (
          saved?.state !== "configured" ||
          !saved.sealed_secret ||
          saved.settings.client_id !== result.client_id
        )
          throw e;
      }
      adapters.clear();
      res.json(unitMetadata(saved));
    });
    app.put(`${path}/oauth/:role`, async (req, res) => {
      const org = await owner(req);
      ready();
      const scope = role.parse(req.params.role);
      const input = z
        .strictObject({
          ...baseInput,
          id: z.uuid().optional(),
          api_origin: z.url(),
          client_name: clientName,
          client_id: z.string().trim().min(1).max(200),
          client_secret: z.string().min(1).max(8000).optional(),
        })
        .parse(req.body);
      const endpoints = policy.validate(input.api_origin);
      const units = await store(org.id, input.environment);
      const previous = oauthForRole(units, scope);
      const restore = !input.id && previous?.state === "deleted";
      if (
        (input.id &&
          (input.id !== previous?.id || previous?.state === "deleted")) ||
        (!input.id && previous && !restore) ||
        (restore && input.version !== 0)
      )
        throw new AppError(
          409,
          "connection_changed",
          "Refresh this role's OAuth2 configuration before saving.",
        );
      if (
        !input.client_secret &&
        (!previous?.sealed_secret ||
          previous.settings.client_id !== input.client_id)
      )
        throw new AppError(
          400,
          "secret_required",
          "Enter a client secret when adding or changing the client ID.",
        );
      const c = previous ?? {
        id: randomUUID(),
        organization_id: org.id,
        environment: input.environment,
        scope,
      };
      const sealed = input.client_secret
        ? vault.seal(input.client_secret, context(c))
        : previous.sealed_secret;
      const result = await store(
        org.id,
        input.environment,
        "save_oauth",
        req.userId,
        previous?.id ?? null,
        {
          scope,
          ...endpoints,
          client_name: input.client_name,
          client_id: input.client_id,
          sealed_secret: sealed,
          version: restore ? previous.version : input.version,
          restore,
          new_id: c.id,
        },
      );
      adapters.clear();
      res.json(unitMetadata(result));
    });
    app.delete(`${path}/units/:unit`, async (req, res) => {
      const org = await owner(req);
      ready();
      const input = z.strictObject(baseInput).parse(req.body),
        id = z.uuid().parse(req.params.unit);
      await store(org.id, input.environment, "delete", req.userId, id, input);
      adapters.clear();
      res.json({ deleted: true });
    });
    app.put(`${path}/connectors`, async (req, res) => {
      const org = await owner(req);
      ready();
      const input = z
        .strictObject({
          ...baseInput,
          scope: role,
          id: z.uuid().optional(),
          name: z.string().trim().min(1).max(100),
          mcp_endpoint: z.url(),
        })
        .parse(req.body);
      const units = await store(org.id, input.environment),
        oauth = units.find(
          (c) => c.kind === "oauth" && c.scope === input.scope,
        );
      if (oauth?.state !== "verified")
        throw new AppError(
          409,
          "oauth_not_verified",
          "Register and test organization OAuth first.",
        );
      const endpoints = policy.validate(
        oauth.settings.api_origin,
        input.mcp_endpoint,
      );
      const previous = units.find(
        (c) => c.kind === "mcp" && c.scope === input.scope,
      );
      const restore = !input.id && previous?.state === "deleted";
      if (restore && input.version !== 0)
        throw new AppError(
          409,
          "connection_changed",
          "Refresh settings before adding the connector.",
        );
      const result = await store(
        org.id,
        input.environment,
        "save_connector",
        req.userId,
        input.id ?? (restore ? previous.id : null),
        {
          scope: input.scope,
          version: restore ? previous.version : input.version,
          restore,
          oauth_version: oauth.version,
          settings: {
            name: input.name,
            mcp_endpoint: endpoints.mcp_endpoint,
            oauth_id: oauth.id,
          },
        },
      );
      adapters.clear();
      res.json(unitMetadata(result));
    });
    app.post(`${path}/units/:unit/:action`, async (req, res) => {
      const org = await owner(req);
      ready();
      const input = z.strictObject(baseInput).parse(req.body),
        id = z.uuid().parse(req.params.unit);
      const action = z
        .enum(["test", "disable", "enable", "activate"])
        .parse(req.params.action);
      const { c, oauth } = await getUnit(
        org.id,
        input.environment,
        id,
        input.version,
      );
      let payload = { version: input.version, oauth_version: oauth?.version },
        operation = action;
      if (action === "test") {
        if (
          ["pending", "disabled", "deleted"].includes(c.state) ||
          !oauth?.sealed_secret ||
          (c.kind === "mcp" && oauth.state !== "verified")
        )
          throw new AppError(
            409,
            "oauth_not_verified",
            "Complete or enable this unit and verify its OAuth configuration first.",
          );
        adapters.clear();
        try {
          const adapter = client(oauth, c.kind === "mcp" ? c : undefined);
          {
            const scope = c.scope;
            await checkIdentity(adapter, oauth, scope);
            if (c.kind === "mcp") {
              const discovery = await adapter.probeMcp({
                key: `${oauth.id}:${scope}`,
                org_id: org.id,
                scope,
              });
              if (
                discovery.nextCursor ||
                !Array.isArray(discovery.tools) ||
                discovery.tools.length > 100
              )
                throw new Error("discovery");
              const tools = discovery.tools.map((t) => ({
                name: z
                  .string()
                  .regex(/^[A-Za-z0-9_-]{1,59}$/)
                  .parse(t.name),
                read_only:
                  t.annotations?.readOnlyHint === true &&
                  t.annotations?.destructiveHint !== true,
                approved:
                  t.name === "get_negotiation_result" &&
                  t.annotations?.readOnlyHint === true &&
                  t.annotations?.destructiveHint !== true,
              }));
              if (!tools.some((t) => t.approved))
                throw new AppError(
                  403,
                  "mcp_read_tool_missing",
                  "Expected read tool missing.",
                );
              const info = z
                .object({
                  name: z.string().max(120),
                  version: z.string().max(80),
                })
                .parse(discovery.serverInfo);
              payload.discovery = { tools, server_info: info };
            }
          }
          payload.state = "verified";
        } catch (e) {
          payload = {
            version: input.version,
            oauth_version: oauth?.version,
            state: "error",
            error_code: [
              "organization_mismatch",
              "integration_auth_failed",
              "integration_scope_mismatch",
              "mcp_read_tool_missing",
              "endpoint_not_allowed",
              "credential_storage_unavailable",
            ].includes(e.code)
              ? e.code
              : "connection_test_failed",
          };
        }
        operation = "check";
      }
      const result = await store(
        org.id,
        input.environment,
        operation,
        req.userId,
        id,
        payload,
      );
      adapters.clear();
      res.json(unitMetadata(result));
    });
    // Preserve existing owner-only manual credential routes during migration.
    old.register(app);
  }
  return { attach, negotiator, register, available, activeEnvironment };
}
