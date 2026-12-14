import { useEffect, useState } from "react";
import type {
  IntegrationActions,
  IntegrationConnection,
  IntegrationSettings,
  Scope,
} from "./types";

const labels: Record<string, string> = {
  configured: "Configured — test OAuth next",
  oauth_verified: "OAuth verified",
  mcp_verified: "OAuth and MCP verified",
  disabled: "Disabled",
  error: "Connection check failed",
};
const errors: Record<string, string> = {
  organization_mismatch:
    "These credentials belong to a different organization or role.",
  integration_auth_failed:
    "Client authentication failed. Check the client ID and replace its secret.",
  integration_scope_mismatch:
    "The client is not permitted for this Buyer or Supplier role.",
  mcp_error: "MCP could not be reached or authenticated.",
  mcp_read_tool_missing: "The expected read-only result tool is unavailable.",
  connection_test_failed:
    "The connection could not be verified. Check the endpoint, credential and backend identity endpoint.",
  endpoint_not_allowed: "The endpoint is not an approved public destination.",
};
export default function OrganizationIntegrations({
  organizationId,
  actions,
  onRefresh,
  onClose,
}: {
  organizationId: string;
  actions: IntegrationActions;
  onRefresh: () => Promise<void>;
  onClose: () => void;
}) {
  const [data, setData] = useState<IntegrationSettings | null>(null),
    [environment, setEnvironment] = useState<
      "production" | "staging" | undefined
    >(),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [epoch, setEpoch] = useState(0);
  useEffect(() => {
    let active = true;
    setData(null);
    setError("");
    actions
      .read(organizationId, environment)
      .then((d) => {
        if (active) setData(d);
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [organizationId, environment, actions, epoch]);
  async function change(action: () => Promise<unknown>) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await action();
      setEpoch((e) => e + 1);
      await onRefresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section
      className="organization-integrations workspace-edit"
      aria-label="Organization integrations"
    >
      <div className="workspace-actions">
        <h2>Organization integrations · Negotiator</h2>
        <button className="text-button" disabled={busy} onClick={onClose}>
          Close settings
        </button>
      </div>
      {error && (
        <div className="error-banner" role="alert">
          {error}
        </div>
      )}
      {!data && !error && <p role="status">Loading integration settings…</p>}
      {data && (
        <>
          <p>
            <strong>{data.organization.name}</strong> · {data.organization.code}
          </p>
          <label>
            Organization ID
            <input readOnly value={data.organization.id} />
          </label>
          <label>
            Connection environment
            <select
              disabled={busy}
              value={data.environment}
              onChange={(e) =>
                setEnvironment(e.target.value as "production" | "staging")
              }
            >
              <option value="production">Production</option>
              <option value="staging">Staging</option>
            </select>
          </label>
          <p>
            The active application uses {data.active_environment} connections.
            Workspaces inherit their organization’s configuration for their
            Buyer or Supplier role.
          </p>
          {!data.available && (
            <p className="workspace-notice" role="status">
              The server integration store needs its migration, service
              credential and encryption key. Configure these deployment settings
              before saving credentials.
            </p>
          )}
          <div className="integration-role-grid">
            {(["buyer", "supplier"] as Scope[]).map((scope) => (
              <ConnectionEditor
                key={`${organizationId}-${data.environment}-${scope}-${epoch}`}
                scope={scope}
                data={data}
                connection={
                  data.connections.find((c) => c?.scope === scope) ?? null
                }
                busy={busy}
                change={change}
                actions={actions}
              />
            ))}
          </div>
        </>
      )}
    </section>
  );
}
function ConnectionEditor({
  scope,
  data,
  connection: c,
  busy,
  change,
  actions,
}: {
  scope: Scope;
  data: IntegrationSettings;
  connection: IntegrationConnection | null;
  busy: boolean;
  change: (action: () => Promise<unknown>) => Promise<void>;
  actions: IntegrationActions;
}) {
  const [api, setApi] = useState(
      c?.api_origin ?? data.allowed_origins[0] ?? "",
    ),
    [mcp, setMcp] = useState(c?.mcp_endpoint ?? `${api}/mcp`),
    [clientId, setClientId] = useState(c?.client_id ?? ""),
    [secret, setSecret] = useState("");
  const base = { environment: data.environment, version: c?.version ?? 0 };
  return (
    <article className="integration-role">
      <h3>{scope === "buyer" ? "Buyer" : "Supplier"} connection</h3>
      <p className="workspace-access-tag">
        {c ? labels[c.state] : "Not configured"}
      </p>
      {c?.error_code && (
        <p className="error-banner" role="alert">
          {errors[c.error_code] ??
            "This connection needs another successful check."}
        </p>
      )}
      {c?.checked_at && (
        <small>Last checked {new Date(c.checked_at).toLocaleString()}</small>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const entered = secret;
          setSecret("");
          void change(() =>
            actions.save(data.organization.id, scope, {
              ...base,
              api_origin: api,
              mcp_endpoint: mcp,
              client_id: clientId,
              ...(entered ? { client_secret: entered } : {}),
            }),
          );
        }}
      >
        <fieldset disabled={busy || !data.available}>
          <label>
            API origin
            <select
              value={api}
              onChange={(e) => {
                setApi(e.target.value);
                setMcp(`${e.target.value}/mcp`);
              }}
            >
              {data.allowed_origins.map((origin) => (
                <option key={origin} value={origin}>
                  {origin}
                </option>
              ))}
            </select>
          </label>
          <label>
            OAuth2 token URL
            <input readOnly value={`${api}/oauth2/token`} />
          </label>
          <p>Client Credentials · HTTP Basic · scope: {scope}</p>
          <label>
            Client ID
            <input
              required
              value={clientId}
              maxLength={200}
              onChange={(e) => setClientId(e.target.value)}
            />
          </label>
          <label>
            {c?.has_secret ? "Replace client secret" : "Client secret"}
            <input
              type="password"
              autoComplete="new-password"
              value={secret}
              maxLength={8000}
              required={!c?.has_secret}
              placeholder={
                c?.has_secret
                  ? "Leave blank to retain the stored secret"
                  : "Enter the issued client secret"
              }
              onChange={(e) => setSecret(e.target.value)}
            />
          </label>
          <label>
            MCP endpoint
            <input
              required
              type="url"
              value={mcp}
              maxLength={600}
              onChange={(e) => setMcp(e.target.value)}
            />
          </label>
          <p>
            Streamable HTTP · uses this role’s OAuth2 token. Only approved read
            tools are available to Advisor.
          </p>
          <div className="workspace-actions">
            <button type="submit" className="primary-button">
              {busy ? "Working…" : "Save connection"}
            </button>
          </div>
        </fieldset>
      </form>
      {c && (
        <div className="workspace-actions">
          <button
            className="soft-button"
            disabled={busy || c.state === "disabled" || !data.available}
            onClick={() =>
              void change(() =>
                actions.test(data.organization.id, scope, {
                  ...base,
                  kind: "oauth",
                }),
              )
            }
          >
            Test OAuth
          </button>
          <button
            className="soft-button"
            disabled={busy || c.state === "disabled" || !data.available}
            onClick={() =>
              void change(() =>
                actions.test(data.organization.id, scope, {
                  ...base,
                  kind: "mcp",
                }),
              )
            }
          >
            Test MCP / Discover tools
          </button>
          <button
            className="text-button"
            disabled={busy || c.state === "disabled" || !data.available}
            onClick={() =>
              void change(() =>
                actions.disable(data.organization.id, scope, base),
              )
            }
          >
            Disable connection
          </button>
        </div>
      )}
      {c?.server_info && (
        <p>
          MCP server: {c.server_info.name} · {c.server_info.version}
        </p>
      )}
      {!!c?.tools.length && (
        <details>
          <summary>Discovered tools ({c.tools.length})</summary>
          <ul>
            {c.tools.map((t) => (
              <li key={t.name}>
                <code>{t.name}</code> ·{" "}
                {t.approved ? "Approved read tool" : "Unavailable to Advisor"}
              </li>
            ))}
          </ul>
        </details>
      )}
      <p>
        <small>
          Disabling this connection stops new Companion requests. Revoke the
          OAuth client in the Negotiator backend to invalidate its tokens there.
        </small>
      </p>
    </article>
  );
}
