import { useEffect, useState } from "react";
import type {
  IntegrationActions,
  IntegrationUnit,
  IntegrationSettings,
  Scope,
} from "./types";

const labels: Record<IntegrationUnit["state"], string> = {
  pending: "Registration pending — retry to recover",
  configured: "Configured — test next",
  verified: "Verified",
  disabled: "Disabled",
  error: "Connection check failed",
};
const errors: Record<string, string> = {
  organization_mismatch:
    "The credential does not match this organization and role.",
  integration_auth_failed:
    "Client authentication failed. Check the backend registration.",
  integration_scope_mismatch: "The client is not permitted for this role.",
  mcp_read_tool_missing: "The expected read-only result tool is unavailable.",
  connection_test_failed:
    "Check the endpoint and backend configuration, then test again.",
  endpoint_not_allowed: "The endpoint is not an approved public destination.",
};
export function SettingsPage({
  organizations,
  initialOrganization,
  actions,
  onRefresh,
}: {
  organizations: { id: string; name: string }[];
  initialOrganization?: string;
  actions: IntegrationActions;
  onRefresh: () => Promise<void>;
}) {
  const [organization, setOrganization] = useState(
    organizations.some((org) => org.id === initialOrganization)
      ? initialOrganization!
      : (organizations[0]?.id ?? ""),
  );
  const [busy, setBusy] = useState(false);
  const selected = organizations.some((org) => org.id === organization)
    ? organization
    : (organizations[0]?.id ?? "");
  return (
    <section className="settings-page" aria-labelledby="settings-title">
      <span className="entry-eyebrow">ORGANIZATION SETTINGS</span>
      <h1 id="settings-title">Settings</h1>
      <p>
        Manage OAuth2 registrations and MCP connectors for each organization.
        Buyer and Supplier use separate credentials and connectors.
      </p>
      {organizations.length ? (
        <>
          <label>
            Organization
            <select
              value={selected}
              disabled={busy}
              onChange={(e) => setOrganization(e.target.value)}
            >
              {organizations.map((org) => (
                <option key={org.id} value={org.id}>
                  {org.name}
                </option>
              ))}
            </select>
          </label>
          <OrganizationIntegrations
            key={selected}
            organizationId={selected}
            actions={actions}
            onRefresh={onRefresh}
            busy={busy}
            setBusy={setBusy}
          />
        </>
      ) : (
        <p className="workspace-notice">
          Only organization owners can configure connections. Create an
          organization under Your work, or ask its owner to manage these
          settings.
        </p>
      )}
    </section>
  );
}
export default function OrganizationIntegrations({
  organizationId,
  actions,
  onRefresh,
  busy,
  setBusy,
}: {
  organizationId: string;
  actions: IntegrationActions;
  onRefresh: () => Promise<void>;
  busy: boolean;
  setBusy: (busy: boolean) => void;
}) {
  const [data, setData] = useState<IntegrationSettings | null>(null);
  const [environment, setEnvironment] = useState<"production" | "staging">();
  const [error, setError] = useState("");
  const [epoch, setEpoch] = useState(0);
  useEffect(() => {
    let active = true;
    setData(null);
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
      await onRefresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setEpoch((e) => e + 1);
      setBusy(false);
    }
  }
  return (
    <section
      className="organization-integrations"
      aria-label="Negotiator integration settings"
    >
      <h3>Negotiator connections</h3>
      {error && (
        <div className="error-banner" role="alert">
          {error}
          <button
            className="text-button"
            disabled={busy}
            onClick={() => {
              setError("");
              setEpoch((e) => e + 1);
            }}
          >
            Refresh settings
          </button>
        </div>
      )}
      {!data && !error && <p role="status">Loading settings…</p>}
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
            Environment
            <select
              disabled={busy}
              value={data.environment}
              onChange={(e) => {
                setError("");
                setEnvironment(e.target.value as "production" | "staging");
              }}
            >
              <option value="production">Production</option>
              <option value="staging">Staging</option>
            </select>
          </label>
          <p>
            The application uses {data.active_environment} connections.
            Workspaces inherit the configuration for their organization and
            role.
          </p>
          {!data.available && (
            <p className="workspace-notice">
              Connection setup is unavailable. Ask your administrator to enable
              the integration store.
            </p>
          )}
          {data.available && !data.registration_available && (
            <p className="workspace-notice">
              Automatic registration is unavailable. Ask your administrator to
              enable it.
            </p>
          )}
          {(["buyer", "supplier"] as Scope[]).map((scope) => (
            <RoleUnits
              key={`${data.environment}-${scope}-${epoch}`}
              scope={scope}
              data={data}
              busy={busy}
              change={change}
              actions={actions}
            />
          ))}
        </>
      )}
    </section>
  );
}
function RoleUnits({
  scope,
  data,
  busy,
  change,
  actions,
}: {
  scope: Scope;
  data: IntegrationSettings;
  busy: boolean;
  change: (action: () => Promise<unknown>) => Promise<void>;
  actions: IntegrationActions;
}) {
  const oauth = data.units.find((u) => u.scope === scope && u.kind === "oauth");
  const connector = data.units.find(
    (u) => u.scope === scope && u.kind === "mcp",
  );
  const label = scope === "buyer" ? "Buyer" : "Supplier";
  const [origin, setOrigin] = useState(
    oauth?.api_origin ?? data.allowed_origins[0] ?? "",
  );
  const [clientName, setClientName] = useState(oauth?.client_name ?? "");
  const [clientId, setClientId] = useState(oauth?.client_id ?? "");
  const [secret, setSecret] = useState("");
  const [editingOAuth, setEditingOAuth] = useState(false);
  const [deleting, setDeleting] = useState<IntegrationUnit | null>(null);
  const [name, setName] = useState(connector?.name ?? `${label} MCP`);
  const [endpoint, setEndpoint] = useState(
    connector?.mcp_endpoint ?? `${origin}/mcp`,
  );
  const base = { environment: data.environment };
  const act = (
    unit: IntegrationUnit,
    action: "test" | "disable" | "enable" | "activate",
  ) =>
    change(() =>
      actions.unitAction(data.organization.id, unit.id, action, {
        ...base,
        version: unit.version,
      }),
    );
  function clientNameInput(readOnly = false) {
    return (
      <label>
        Client name
        <input
          required={!readOnly}
          readOnly={readOnly}
          maxLength={100}
          value={clientName}
          onChange={(e) => setClientName(e.target.value)}
        />
      </label>
    );
  }
  function state(unit?: IntegrationUnit) {
    return (
      <>
        <p className="workspace-access-tag">
          {unit
            ? `${labels[unit.state]}${unit.is_primary ? " · Active" : ""}`
            : "Not configured"}
        </p>
        {unit?.error_code && (
          <p className="error-banner" role="alert">
            {errors[unit.error_code] ??
              "This unit needs another successful check."}
          </p>
        )}
        {unit?.checked_at && (
          <small>
            Last checked {new Date(unit.checked_at).toLocaleString()}
          </small>
        )}
      </>
    );
  }
  function controls(unit: IntegrationUnit) {
    return (
      <div className="workspace-actions">
        <button
          type="button"
          className="soft-button"
          disabled={
            busy ||
            !data.available ||
            unit.state === "pending" ||
            unit.state === "disabled" ||
            (unit.kind === "mcp" && oauth?.state !== "verified")
          }
          onClick={() => void act(unit, "test")}
        >
          {unit.kind === "oauth" ? "Test OAuth2" : "Test MCP / Discover tools"}
        </button>
        <button
          type="button"
          className="text-button"
          disabled={busy || !data.available || unit.state === "pending"}
          onClick={() =>
            void act(unit, unit.state === "disabled" ? "enable" : "disable")
          }
        >
          {unit.state === "disabled" ? "Enable" : "Disable"}
        </button>
        {unit.kind === "mcp" && (
          <button
            type="button"
            className="soft-button"
            disabled={
              busy ||
              !data.available ||
              unit.state !== "verified" ||
              oauth?.state !== "verified" ||
              unit.is_primary
            }
            onClick={() => void act(unit, "activate")}
          >
            {unit.is_primary ? "Active connector" : "Activate connector"}
          </button>
        )}
        <button
          type="button"
          className="text-button settings-delete"
          disabled={busy || !data.available}
          onClick={() => setDeleting(unit)}
        >
          Delete{" "}
          {unit.kind === "oauth" ? "OAuth2 configuration" : "MCP connector"}
        </button>
      </div>
    );
  }
  return (
    <section className="integration-role-section" aria-label={`${label} setup`}>
      <h3>{label}</h3>
      {deleting && (
        <div className="settings-delete-confirm" role="alert">
          <strong>
            Delete {label}{" "}
            {deleting.kind === "oauth"
              ? "OAuth2 configuration"
              : "MCP connector"}
            ?
          </strong>
          <p>
            {deleting.kind === "oauth"
              ? `This removes the stored credential and the linked ${label} MCP connector from Companion. The OAuth2 client on the Negotiator server must be revoked separately.`
              : "This removes the MCP connector configuration from this organization."}
          </p>
          <div className="workspace-actions">
            <button
              type="button"
              className="soft-button settings-delete"
              disabled={busy}
              onClick={() =>
                void change(() =>
                  actions.deleteUnit(data.organization.id, deleting.id, {
                    ...base,
                    version: deleting.version,
                  }),
                )
              }
            >
              Confirm delete
            </button>
            <button
              type="button"
              className="text-button"
              disabled={busy}
              onClick={() => setDeleting(null)}
            >
              Cancel
            </button>
          </div>
        </div>
      )}
      <div className="integration-unit-grid">
        <article className="integration-role">
          <h4>{label} OAuth2</h4>
          {state(oauth)}
          <p>Dedicated {scope} scope · Client Credentials · HTTP Basic</p>
          {(!oauth || oauth.state === "pending") && !editingOAuth && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void change(() =>
                  actions.registerOAuth(data.organization.id, scope, {
                    ...base,
                    version: oauth?.version ?? 0,
                    api_origin: origin,
                    client_name: clientName,
                  }),
                );
              }}
            >
              <fieldset
                disabled={
                  busy || !data.available || !data.registration_available
                }
              >
                {clientNameInput(!!oauth?.client_name)}
                <label>
                  API origin
                  <select
                    value={origin}
                    disabled={!!oauth}
                    onChange={(e) => {
                      setOrigin(e.target.value);
                      setEndpoint(`${e.target.value}/mcp`);
                    }}
                  >
                    {data.allowed_origins.map((o) => (
                      <option key={o} value={o}>
                        {o}
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  className="primary-button"
                  type="submit"
                  disabled={!clientName.trim()}
                >
                  {oauth
                    ? "Retry registration"
                    : `Add ${label} OAuth2 registration`}
                </button>
              </fieldset>
            </form>
          )}
          {!editingOAuth && (
            <>
              {oauth?.client_id && (
                <>
                  <label>
                    Client name
                    <input
                      readOnly
                      value={oauth.client_name ?? `${label} OAuth2 client`}
                    />
                  </label>
                  <label>
                    Client ID
                    <input readOnly value={oauth.client_id} />
                  </label>
                  <label>
                    Token URL
                    <input readOnly value={oauth.token_url ?? ""} />
                  </label>
                  <p>
                    {oauth.has_secret
                      ? "Client secret is stored securely."
                      : "Registration is incomplete."}
                  </p>
                </>
              )}
              <button
                type="button"
                className="soft-button"
                disabled={busy || !data.available}
                onClick={() => setEditingOAuth(true)}
              >
                {oauth ? "Update OAuth2" : "Add existing OAuth2 client"}
              </button>
            </>
          )}
          {editingOAuth && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const entered = secret;
                setSecret("");
                void change(() =>
                  actions.saveOAuth(data.organization.id, scope, {
                    ...base,
                    version: oauth?.version ?? 0,
                    ...(oauth ? { id: oauth.id } : {}),
                    api_origin: origin,
                    client_name: clientName,
                    client_id: clientId,
                    ...(entered ? { client_secret: entered } : {}),
                  }),
                );
              }}
            >
              <fieldset disabled={busy || !data.available}>
                {clientNameInput()}
                <label>
                  API origin
                  <select
                    value={origin}
                    onChange={(e) => setOrigin(e.target.value)}
                  >
                    {data.allowed_origins.map((o) => (
                      <option key={o} value={o}>
                        {o}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Token URL
                  <input readOnly value={`${origin}/oauth2/token`} />
                </label>
                <label>
                  Client ID
                  <input
                    required
                    maxLength={200}
                    value={clientId}
                    onChange={(e) => setClientId(e.target.value)}
                  />
                </label>
                <label>
                  {oauth?.has_secret
                    ? "Replace client secret"
                    : "Client secret"}
                  <input
                    type="password"
                    autoComplete="new-password"
                    maxLength={8000}
                    value={secret}
                    required={
                      !oauth?.has_secret || clientId !== oauth.client_id
                    }
                    placeholder={
                      oauth?.has_secret
                        ? "Leave blank to retain the stored secret"
                        : "Enter the issued client secret"
                    }
                    onChange={(e) => setSecret(e.target.value)}
                  />
                </label>
                <p>
                  Saving requires a new OAuth2 check and a new MCP check before
                  activation.
                </p>
                <div className="workspace-actions">
                  <button
                    className="primary-button"
                    type="submit"
                    disabled={!clientName.trim()}
                  >
                    {oauth ? "Save OAuth2 changes" : "Add OAuth2 configuration"}
                  </button>
                  <button
                    type="button"
                    className="text-button"
                    onClick={() => {
                      setClientName(oauth?.client_name ?? "");
                      setSecret("");
                      setEditingOAuth(false);
                    }}
                  >
                    Cancel
                  </button>
                </div>
              </fieldset>
            </form>
          )}
          {oauth && controls(oauth)}
        </article>
        <article className="integration-role">
          <h4>{label} MCP connector</h4>
          {state(connector)}
          <p>Uses only the {label} OAuth2 registration.</p>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void change(() =>
                actions.saveConnector(data.organization.id, {
                  ...base,
                  scope,
                  version: connector?.version ?? 0,
                  ...(connector ? { id: connector.id } : {}),
                  name,
                  mcp_endpoint: endpoint,
                }),
              );
            }}
          >
            <fieldset
              disabled={busy || !data.available || oauth?.state !== "verified"}
            >
              <label>
                Connector name
                <input
                  required
                  maxLength={100}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </label>
              <label>
                OAuth2 client
                <input
                  readOnly
                  value={
                    oauth?.client_name ??
                    oauth?.client_id ??
                    "Add and verify OAuth2 first"
                  }
                />
              </label>
              <label>
                MCP endpoint
                <input
                  required
                  type="url"
                  maxLength={600}
                  value={endpoint}
                  onChange={(e) => setEndpoint(e.target.value)}
                />
              </label>
              <button className="primary-button" type="submit">
                {connector ? `Update ${label} MCP` : `Add ${label} MCP`}
              </button>
            </fieldset>
          </form>
          {connector && controls(connector)}
          {connector?.server_info && (
            <p>
              {connector.server_info.name} · {connector.server_info.version}
            </p>
          )}
          {!!connector?.tools.length && (
            <details>
              <summary>Discovered tools ({connector.tools.length})</summary>
              <ul>
                {connector.tools.map((t) => (
                  <li key={t.name}>
                    <code>{t.name}</code> ·{" "}
                    {t.approved
                      ? "Approved read tool"
                      : "Unavailable to Advisor"}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </article>
      </div>
    </section>
  );
}
