import { AppError, safeId } from "./contracts.js";
export function createNegotiator({
  origin,
  integrations = {},
  credentials,
  mcpEndpoint = `${origin}/mcp`,
  allowedReadTools,
  fetcher = fetch,
}) {
  const tokens = new Map();
  async function token(member) {
    const c = credentials ? credentials(member) : integrations[member.key];
    if (!c)
      throw new AppError(
        503,
        "integration_pending",
        "The organization integration is not configured.",
      );
    const old = tokens.get(member.key);
    if (old && old.expires > Date.now()) return old.token;
    const basic = Buffer.from(
      `${encodeURIComponent(c.client_id)}:${encodeURIComponent(c.client_secret)}`,
    ).toString("base64");
    const r = await fetcher(`${origin}/oauth2/token`, {
      method: "POST",
      headers: {
        Authorization: `Basic ${basic}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({
        grant_type: "client_credentials",
        scope: member.scope,
      }),
      signal: AbortSignal.timeout(15000),
    });
    if (!r.ok)
      throw new AppError(
        502,
        "integration_auth_failed",
        "The negotiation service could not authenticate this organization.",
      );
    const data = await r.json();
    if (!data.access_token || data.scope !== member.scope)
      throw new AppError(
        502,
        "integration_scope_mismatch",
        "The configured integration does not match this workspace role.",
      );
    tokens.set(member.key, {
      token: data.access_token,
      expires:
        Date.now() + Math.max(0, (Number(data.expires_in) || 60) - 30) * 1000,
    });
    return data.access_token;
  }
  async function request(
    member,
    path,
    { method = "GET", body, key, raw = false } = {},
  ) {
    const access = await token(member);
    const r = await fetcher(`${origin}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${access}`,
        ...(body ? { "Content-Type": "application/json" } : {}),
        ...(key ? { "Idempotency-Key": key } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(raw ? 30000 : 15000),
      redirect: "error",
    });
    if (!r.ok) {
      if (r.status === 401) tokens.delete(member.key);
      let detail;
      try {
        detail = await r.json();
      } catch {}
      throw new AppError(
        r.status >= 500 ? 502 : r.status,
        detail?.error ?? "negotiator_error",
        detail?.message ??
          "The negotiation service could not complete the request.",
      );
    }
    return raw ? r : r.json();
  }
  let sequence = 1;
  function assertParty(member, record) {
    const own =
      member.scope === "buyer" ? record.buyer_org_id : record.supplier_org_id;
    if (own !== member.org_id)
      throw new AppError(
        403,
        "organization_mismatch",
        "The configured integration does not match this organization.",
      );
    return record;
  }
  async function get(member, id) {
    return assertParty(
      member,
      await request(member, `/v1/requisitions/${safeId(id)}`),
    );
  }
  // The upstream server is stateless, JSON-enabled Streamable HTTP. Each request needs both Accept media types.
  async function mcp(member, method, params, withInfo = false) {
    let protocol = "2025-03-26";
    const access = await token(member);
    const call = async (method, params) => {
      const r = await fetcher(mcpEndpoint, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${access}`,
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
          "MCP-Protocol-Version": protocol,
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: sequence++,
          method,
          params,
        }),
        signal: AbortSignal.timeout(15000),
        redirect: "error",
      });
      if (!r.ok) {
        if (r.status === 401) tokens.delete(member.key);
        throw new AppError(
          r.status >= 500 ? 502 : r.status,
          "mcp_error",
          "The negotiation tool is unavailable.",
        );
      }
      const data = await r.json();
      if (data.error || data.result?.isError)
        throw new AppError(
          409,
          "mcp_tool_error",
          "The requested tool result is unavailable to this workspace.",
        );
      return data.result;
    };
    const initialization = await call("initialize", {
      protocolVersion: "2025-03-26",
      capabilities: {},
      clientInfo: { name: "procurement-workspace", version: "0.1.0" },
    });
    if (/^\d{4}-\d{2}-\d{2}$/.test(initialization.protocolVersion ?? ""))
      protocol = initialization.protocolVersion;
    const result = await call(method, params);
    return withInfo
      ? { ...result, serverInfo: initialization.serverInfo }
      : result;
  }
  return {
    configured: (m) => !!(credentials ? credentials(m) : integrations[m.key]),
    identity: (m) => request(m, "/v1/integration/identity"),
    probeMcp: (m) => mcp(m, "tools/list", {}, true),
    list: async (m, status) => {
      const data = await request(
        m,
        `/v1/requisitions?${new URLSearchParams({ party_org_id: m.org_id, ...(status ? { status } : {}) })}`,
      );
      for (const record of data.requisitions ?? []) assertParty(m, record);
      return data;
    },
    get,
    create: (m, body) => {
      if (m.scope !== "buyer")
        throw new AppError(
          403,
          "buyer_required",
          "Only buyers can create requisitions.",
        );
      return request(m, "/v1/requisitions", {
        method: "POST",
        body: { ...body, buyer_org_id: m.org_id },
      });
    },
    quote: async (m, id, body) => {
      if (m.scope !== "supplier")
        throw new AppError(
          403,
          "supplier_required",
          "Only suppliers can submit a quote.",
        );
      await get(m, id);
      return request(m, `/v1/requisitions/${safeId(id)}/quote`, {
        method: "POST",
        body,
      });
    },
    close: async (m, id) => {
      await get(m, id);
      return assertParty(
        m,
        await request(m, `/v1/requisitions/${safeId(id)}/close`, {
          method: "POST",
        }),
      );
    },
    restart: async (m, id) => {
      await get(m, id);
      return request(m, `/v1/requisitions/${safeId(id)}/restart`, {
        method: "POST",
      });
    },
    decide: async (m, id, body, key) => {
      await get(m, id);
      return request(m, `/v1/requisitions/${safeId(id)}/decision`, {
        method: "POST",
        body,
        key,
      });
    },
    document: async (m, id, kind) => {
      if (
        !["buyer-brief", "supplier-brief", "draft-agreement"].includes(kind) ||
        (kind === "buyer-brief" && m.scope !== "buyer") ||
        (kind === "supplier-brief" && m.scope !== "supplier")
      )
        throw new AppError(404, "document_not_found", "Document not found.");
      await get(m, id);
      return request(m, `/v1/requisitions/${safeId(id)}/documents/${kind}`, {
        raw: true,
      });
    },
    tools: (m) => mcp(m, "tools/list", {}),
    result: async (m, id) => {
      if (allowedReadTools) {
        if (!allowedReadTools.includes("get_negotiation_result"))
          throw new AppError(
            403,
            "tool_not_allowed",
            "The result tool is not approved for this connection.",
          );
        const discovery = await mcp(m, "tools/list", {});
        const tool = discovery.tools?.find(
          (tool) => tool.name === "get_negotiation_result",
        );
        if (
          tool?.annotations?.readOnlyHint !== true ||
          tool.annotations?.destructiveHint === true
        )
          throw new AppError(
            403,
            "tool_not_read_only",
            "The result tool is no longer available as a read-only operation.",
          );
      }
      const r = await mcp(m, "tools/call", {
        name: "get_negotiation_result",
        arguments: { requisition_id: safeId(id) },
      });
      const data =
        r.structuredContent ??
        JSON.parse(r.content?.find((x) => x.type === "text")?.text ?? "{}");
      return assertParty(m, data);
    },
  };
}
