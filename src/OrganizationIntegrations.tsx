import { useEffect, useState } from "react";
import type {
  IntegrationActions,
  IntegrationUnit,
  IntegrationSettings,
  Scope,
} from "./types";

const roles: Scope[] = ["buyer", "supplier"];
const roleName = (scope: Scope) => (scope === "buyer" ? "Buyer" : "Supplier");
const labels: Record<IntegrationUnit["state"], string> = {
  pending: "Registration pending",
  configured: "Configured",
  verified: "Verified",
  disabled: "Disabled",
  error: "Check failed",
};
const errors: Record<string, string> = {
  organization_mismatch:
    "The credential does not match this organization and scope.",
  integration_auth_failed:
    "Client authentication failed. Check the client ID and secret.",
  integration_scope_mismatch: "The client is not permitted for this scope.",
  mcp_read_tool_missing: "The expected read-only result tool is unavailable.",
  connection_test_failed: "Check the endpoint and credential, then test again.",
  endpoint_not_allowed: "The endpoint is not an approved public destination.",
};
type CatalogProps = {
  data: IntegrationSettings;
  busy: boolean;
  actions: IntegrationActions;
  change: (action: () => Promise<unknown>) => Promise<void>;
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
      <p>Manage OAuth2 clients and MCP connectors for each organization.</p>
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
      aria-label="Organization connection settings"
    >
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
          <div className="configuration-context">
            <p>
              <strong>{data.organization.name}</strong> ·{" "}
              {data.organization.code}
            </p>
            <button
              className="text-button"
              disabled={busy}
              onClick={() => setEpoch((e) => e + 1)}
            >
              Refresh lists
            </button>
          </div>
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
            Workspaces use the clients and connectors for their organization and
            scope.
          </p>
          {!data.available && (
            <p className="workspace-notice">
              Connection setup is unavailable. Ask your administrator to enable
              the integration store.
            </p>
          )}
          <ConfigurationLists
            key={`${data.environment}-${epoch}`}
            data={data}
            actions={actions}
            busy={busy}
            change={change}
          />
        </>
      )}
    </section>
  );
}
/** Type-based catalogs share organization/environment selection and keep CRUD independent. */
export function ConfigurationLists(props: CatalogProps) {
  return (
    <div className="configuration-catalogs">
      <OAuthConfigurations {...props} />
      <McpConfigurations {...props} />
    </div>
  );
}
function UnitStatus({ unit }: { unit: IntegrationUnit }) {
  return (
    <div className="configuration-status">
      <span className="workspace-access-tag">
        {labels[unit.state]}
        {unit.is_primary ? " · Active" : ""}
      </span>
      {unit.error_code && (
        <small className="settings-delete">
          {errors[unit.error_code] ?? "Another successful check is required."}
        </small>
      )}
      {unit.checked_at && (
        <small>Checked {new Date(unit.checked_at).toLocaleString()}</small>
      )}
    </div>
  );
}
function UnitActions({
  unit,
  oauth,
  onEdit,
  onDelete,
  ...props
}: CatalogProps & {
  unit: IntegrationUnit;
  oauth?: IntegrationUnit;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const { data, busy, actions, change } = props;
  const disabled = busy || !data.available;
  const act = (action: "test" | "enable" | "disable" | "activate") =>
    change(() =>
      actions.unitAction(data.organization.id, unit.id, action, {
        environment: data.environment,
        version: unit.version,
      }),
    );
  const identifier =
    unit.kind === "oauth"
      ? (unit.client_id ?? `${roleName(unit.scope)} client`)
      : (unit.name ?? "MCP connector");
  return (
    <div className="configuration-actions">
      <button
        className="soft-button"
        disabled={disabled}
        onClick={onEdit}
        aria-label={`Update ${identifier}`}
      >
        Update
      </button>
      <button
        className="text-button"
        disabled={
          disabled ||
          unit.state === "disabled" ||
          unit.state === "pending" ||
          (unit.kind === "mcp" && oauth?.state !== "verified")
        }
        onClick={() => void act("test")}
      >
        {unit.kind === "oauth" ? "Test OAuth2" : "Test MCP"}
      </button>
      <button
        className="text-button"
        disabled={disabled || unit.state === "pending"}
        onClick={() =>
          void act(unit.state === "disabled" ? "enable" : "disable")
        }
      >
        {unit.state === "disabled" ? "Enable" : "Disable"}
      </button>
      {unit.kind === "mcp" && !unit.is_primary && (
        <button
          className="text-button"
          disabled={
            disabled || unit.state !== "verified" || oauth?.state !== "verified"
          }
          onClick={() => void act("activate")}
        >
          Activate
        </button>
      )}
      <button
        className="text-button settings-delete"
        disabled={disabled}
        onClick={onDelete}
        aria-label={`Delete ${identifier}`}
      >
        Delete
      </button>
    </div>
  );
}
function DeleteConfirmation({
  unit,
  onCancel,
  ...props
}: CatalogProps & { unit: IntegrationUnit; onCancel: () => void }) {
  const { data, busy, change, actions } = props;
  const linked = data.units.filter(
    (u) => u.kind === "mcp" && u.oauth_id === unit.id,
  );
  return (
    <div className="settings-delete-confirm" role="alert">
      <strong>
        Delete{" "}
        {unit.kind === "oauth" ? "OAuth2 configuration" : "MCP connector"}?
      </strong>
      <p>
        {unit.kind === "oauth"
          ? `This removes the stored credential${linked.length ? " and its linked MCP connector" : ""} from Companion. The OAuth2 client on the Negotiator server must be revoked separately.`
          : "This removes the MCP connector configuration from this organization."}
      </p>
      <div className="workspace-actions">
        <button
          className="soft-button settings-delete"
          disabled={busy}
          onClick={() =>
            void change(() =>
              actions.deleteUnit(data.organization.id, unit.id, {
                environment: data.environment,
                version: unit.version,
              }),
            )
          }
        >
          Confirm delete
        </button>
        <button className="text-button" disabled={busy} onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  );
}
function OAuthConfigurations(props: CatalogProps) {
  const { data, busy } = props;
  const clients = data.units.filter((u) => u.kind === "oauth");
  const availableScopes = roles.filter(
    (scope) => !clients.some((c) => c.scope === scope),
  );
  const [editing, setEditing] = useState<IntegrationUnit | "new" | null>(null);
  const [deleting, setDeleting] = useState<IntegrationUnit | null>(null);
  return (
    <section
      className="configuration-section"
      aria-labelledby="oauth-configurations-title"
    >
      <div className="configuration-heading">
        <div>
          <h2 id="oauth-configurations-title">
            OAuth2 configuration{" "}
            <span className="configuration-count">{clients.length}</span>
          </h2>
          <p>OAuth2 clients, scopes, token endpoints and connection status.</p>
        </div>
        <button
          className="primary-button"
          disabled={busy || !data.available || !availableScopes.length}
          onClick={() => {
            setDeleting(null);
            setEditing("new");
          }}
        >
          Add OAuth2 configuration
        </button>
      </div>
      <div
        className="configuration-table-wrap"
        role="region"
        aria-label="OAuth2 client list"
        tabIndex={0}
      >
        <table className="configuration-table">
          <caption className="sr-only">OAuth2 client list</caption>
          <thead>
            <tr>
              <th scope="col">Client ID</th>
              <th scope="col">Scope</th>
              <th scope="col">Token URL</th>
              <th scope="col">Status</th>
              <th scope="col">Actions</th>
            </tr>
          </thead>
          <tbody>
            {clients.length ? (
              clients.map((unit) => (
                <tr key={unit.id}>
                  <td>
                    <code>{unit.client_id ?? "Registration pending"}</code>
                    <small>
                      {unit.has_secret ? "Secret stored" : "Credential pending"}
                    </small>
                  </td>
                  <td>{unit.scope}</td>
                  <td className="configuration-endpoint">
                    {unit.token_url ?? "—"}
                  </td>
                  <td>
                    <UnitStatus unit={unit} />
                  </td>
                  <td>
                    <UnitActions
                      {...props}
                      unit={unit}
                      onEdit={() => {
                        setDeleting(null);
                        setEditing(unit);
                      }}
                      onDelete={() => {
                        setEditing(null);
                        setDeleting(unit);
                      }}
                    />
                  </td>
                </tr>
              ))
            ) : (
              <tr>
                <td colSpan={5} className="configuration-empty">
                  No OAuth2 clients configured. Add a configuration to get
                  started.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {!availableScopes.length && (
        <p className="configuration-help">
          Buyer and Supplier clients are configured. Update or delete an
          existing client to replace its configuration.
        </p>
      )}
      {deleting && (
        <DeleteConfirmation
          {...props}
          unit={deleting}
          onCancel={() => setDeleting(null)}
        />
      )}
      {editing && (
        <OAuthEditor
          key={editing === "new" ? "new" : editing.id}
          {...props}
          unit={editing === "new" ? undefined : editing}
          availableScopes={availableScopes}
          onCancel={() => setEditing(null)}
        />
      )}
    </section>
  );
}
function OAuthEditor({
  unit,
  availableScopes,
  onCancel,
  ...props
}: CatalogProps & {
  unit?: IntegrationUnit;
  availableScopes: Scope[];
  onCancel: () => void;
}) {
  const { data, busy, change, actions } = props;
  const [scope, setScope] = useState<Scope>(
    unit?.scope ?? availableScopes[0] ?? "buyer",
  );
  const [origin, setOrigin] = useState(
    unit?.api_origin ?? data.allowed_origins[0] ?? "",
  );
  const [clientId, setClientId] = useState(unit?.client_id ?? "");
  const [secret, setSecret] = useState("");
  const [mode, setMode] = useState<"existing" | "register">(
    unit?.state === "pending" ? "register" : "existing",
  );
  return (
    <form
      className="configuration-editor integration-role"
      aria-label={
        unit ? "Update OAuth2 configuration" : "Add OAuth2 configuration"
      }
      onSubmit={(e) => {
        e.preventDefault();
        const entered = secret;
        setSecret("");
        const base = {
          environment: data.environment,
          version: unit?.version ?? 0,
          api_origin: origin,
        };
        void change(() =>
          mode === "register"
            ? actions.registerOAuth(data.organization.id, scope, base)
            : actions.saveOAuth(data.organization.id, scope, {
                ...base,
                ...(unit ? { id: unit.id } : {}),
                client_id: clientId,
                ...(entered ? { client_secret: entered } : {}),
              }),
        );
      }}
    >
      <h3>
        {unit ? "Update OAuth2 configuration" : "Add OAuth2 configuration"}
      </h3>
      <fieldset disabled={busy || !data.available}>
        <div className="configuration-form-grid">
          <label>
            Scope
            <select
              disabled={!!unit}
              value={scope}
              onChange={(e) => setScope(e.target.value as Scope)}
            >
              {(unit ? [unit.scope] : availableScopes).map((s) => (
                <option key={s} value={s}>
                  {roleName(s)}
                </option>
              ))}
            </select>
          </label>
          {!unit?.client_id && (
            <label>
              Setup method
              <select
                value={mode}
                onChange={(e) => {
                  setSecret("");
                  setMode(e.target.value as "existing" | "register");
                }}
              >
                <option value="existing">Use existing client</option>
                <option
                  value="register"
                  disabled={!data.registration_available}
                >
                  Register with Negotiator
                </option>
              </select>
            </label>
          )}
          <label>
            API origin
            <select
              value={origin}
              disabled={mode === "register" && !!unit}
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
          {mode === "existing" && (
            <>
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
                {unit?.has_secret ? "Replace client secret" : "Client secret"}
                <input
                  type="password"
                  autoComplete="new-password"
                  maxLength={8000}
                  value={secret}
                  required={!unit?.has_secret || clientId !== unit.client_id}
                  placeholder={
                    unit?.has_secret
                      ? "Leave blank to retain the stored secret"
                      : "Enter the issued client secret"
                  }
                  onChange={(e) => setSecret(e.target.value)}
                />
              </label>
            </>
          )}
        </div>
        <p>
          Client Credentials · HTTP Basic. Saving requires a new OAuth2 check
          and a new check of linked MCP connectors.
        </p>
        {mode === "register" && !data.registration_available && (
          <p className="workspace-notice">
            Automatic registration is unavailable. Ask your administrator to
            enable it, or use an existing client.
          </p>
        )}
        <div className="workspace-actions">
          <button
            className="primary-button"
            type="submit"
            disabled={mode === "register" && !data.registration_available}
          >
            {mode === "register"
              ? unit
                ? "Retry registration"
                : "Register OAuth2 client"
              : unit
                ? "Save OAuth2 changes"
                : "Add OAuth2 configuration"}
          </button>
          <button className="text-button" type="button" onClick={onCancel}>
            Cancel
          </button>
        </div>
      </fieldset>
    </form>
  );
}
function McpConfigurations(props: CatalogProps) {
  const { data, busy } = props;
  const connectors = data.units.filter((u) => u.kind === "mcp");
  const clients = data.units.filter((u) => u.kind === "oauth");
  const availableClients = clients.filter(
    (c) =>
      c.state === "verified" && !connectors.some((m) => m.scope === c.scope),
  );
  const [editing, setEditing] = useState<IntegrationUnit | "new" | null>(null);
  const [deleting, setDeleting] = useState<IntegrationUnit | null>(null);
  return (
    <section
      className="configuration-section"
      aria-labelledby="mcp-configurations-title"
    >
      <div className="configuration-heading">
        <div>
          <h2 id="mcp-configurations-title">
            MCP configuration{" "}
            <span className="configuration-count">{connectors.length}</span>
          </h2>
          <p>
            Connectors, server endpoints and their OAuth2 client associations.
          </p>
        </div>
        <button
          className="primary-button"
          disabled={busy || !data.available || !availableClients.length}
          onClick={() => {
            setDeleting(null);
            setEditing("new");
          }}
        >
          Add MCP connector
        </button>
      </div>
      <div
        className="configuration-table-wrap"
        role="region"
        aria-label="MCP connector list"
        tabIndex={0}
      >
        <table className="configuration-table">
          <caption className="sr-only">MCP connector list</caption>
          <thead>
            <tr>
              <th scope="col">Connector</th>
              <th scope="col">Endpoint</th>
              <th scope="col">OAuth2 client</th>
              <th scope="col">Scope</th>
              <th scope="col">Status</th>
              <th scope="col">Actions</th>
            </tr>
          </thead>
          <tbody>
            {connectors.length ? (
              connectors.map((unit) => {
                const oauth = clients.find(
                  (c) => c.id === unit.oauth_id && c.scope === unit.scope,
                );
                return (
                  <tr key={unit.id}>
                    <td>
                      <strong>{unit.name ?? "MCP connector"}</strong>
                      {unit.server_info && (
                        <small>
                          {unit.server_info.name} · {unit.server_info.version}
                        </small>
                      )}
                      {!!unit.tools.length && (
                        <details>
                          <summary>Tools ({unit.tools.length})</summary>
                          <ul>
                            {unit.tools.map((t) => (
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
                    </td>
                    <td className="configuration-endpoint">
                      {unit.mcp_endpoint}
                    </td>
                    <td>
                      <code>{oauth?.client_id ?? "Client unavailable"}</code>
                    </td>
                    <td>{unit.scope}</td>
                    <td>
                      <UnitStatus unit={unit} />
                    </td>
                    <td>
                      <UnitActions
                        {...props}
                        unit={unit}
                        oauth={oauth}
                        onEdit={() => {
                          setDeleting(null);
                          setEditing(unit);
                        }}
                        onDelete={() => {
                          setEditing(null);
                          setDeleting(unit);
                        }}
                      />
                    </td>
                  </tr>
                );
              })
            ) : (
              <tr>
                <td colSpan={6} className="configuration-empty">
                  No MCP connectors configured. Add a connector after verifying
                  an OAuth2 client.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {!availableClients.length && (
        <p className="configuration-help">
          {clients.some((c) => c.state === "verified")
            ? "Each verified scope already has a connector. Update or delete a connector to replace it."
            : "Verify an OAuth2 client before adding an MCP connector."}
        </p>
      )}
      {deleting && (
        <DeleteConfirmation
          {...props}
          unit={deleting}
          onCancel={() => setDeleting(null)}
        />
      )}
      {editing && (
        <McpEditor
          key={editing === "new" ? "new" : editing.id}
          {...props}
          unit={editing === "new" ? undefined : editing}
          onCancel={() => setEditing(null)}
        />
      )}
    </section>
  );
}
function McpEditor({
  unit,
  onCancel,
  ...props
}: CatalogProps & { unit?: IntegrationUnit; onCancel: () => void }) {
  const { data, busy, change, actions } = props;
  const otherConnectors = data.units.filter(
    (u) => u.kind === "mcp" && u.id !== unit?.id,
  );
  const clients = data.units.filter(
    (c) =>
      c.kind === "oauth" &&
      c.state === "verified" &&
      (unit
        ? c.scope === unit.scope
        : !otherConnectors.some((m) => m.scope === c.scope)),
  );
  const [oauthId, setOAuthId] = useState(
    unit?.oauth_id ?? clients[0]?.id ?? "",
  );
  const oauth = clients.find((c) => c.id === oauthId);
  const [name, setName] = useState(unit?.name ?? "");
  const [endpoint, setEndpoint] = useState(
    unit?.mcp_endpoint ?? (oauth?.api_origin ? `${oauth.api_origin}/mcp` : ""),
  );
  return (
    <form
      className="configuration-editor integration-role"
      aria-label={unit ? "Update MCP connector" : "Add MCP connector"}
      onSubmit={(e) => {
        e.preventDefault();
        if (!oauth) return;
        void change(() =>
          actions.saveConnector(data.organization.id, {
            environment: data.environment,
            scope: oauth.scope,
            version: unit?.version ?? 0,
            ...(unit ? { id: unit.id } : {}),
            name,
            mcp_endpoint: endpoint,
          }),
        );
      }}
    >
      <h3>{unit ? "Update MCP connector" : "Add MCP connector"}</h3>
      {!clients.length && (
        <p className="workspace-notice">
          Verify the linked OAuth2 client before saving this connector.
        </p>
      )}
      <fieldset disabled={busy || !data.available || !clients.length}>
        <div className="configuration-form-grid">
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
            <select
              required
              value={oauthId}
              onChange={(e) => {
                setOAuthId(e.target.value);
                const client = clients.find((c) => c.id === e.target.value);
                if (!unit && client?.api_origin)
                  setEndpoint(`${client.api_origin}/mcp`);
              }}
            >
              {!clients.length && (
                <option value="">No verified OAuth2 client</option>
              )}
              {clients.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.client_id} ({c.scope})
                </option>
              ))}
            </select>
          </label>
          <label>
            Scope
            <input readOnly value={oauth?.scope ?? unit?.scope ?? ""} />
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
        </div>
        <p>
          Saving clears previous tool discovery and activation. Test the
          connector, then activate it.
        </p>
        <div className="workspace-actions">
          <button className="primary-button" type="submit" disabled={!oauth}>
            {unit ? "Save MCP changes" : "Add MCP connector"}
          </button>
        </div>
      </fieldset>
      <button
        className="text-button"
        type="button"
        disabled={busy}
        onClick={onCancel}
      >
        Cancel
      </button>
    </form>
  );
}
