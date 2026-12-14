import { useEffect, useRef, useState, type ReactNode } from "react";
import { Plus, RefreshCw, LoaderCircle } from "lucide-react";
import "./settings.css";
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
  change: (
    action: () => Promise<unknown>,
    message?: string,
  ) => Promise<boolean>;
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
      <div className="page-heading">
        <div className="eyebrow">ORGANIZATION SETTINGS</div>
        <h1 id="settings-title">Settings</h1>
        <p>Manage OAuth2 Clients and MCP Connectors for your organization.</p>
      </div>
      {organizations.length ? (
        <>
          <OrganizationIntegrations
            key={selected}
            organizationSelector={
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
            }
            organizationId={selected}
            actions={actions}
            onRefresh={onRefresh}
            busy={busy}
            setBusy={setBusy}
          />
        </>
      ) : (
        <p className="form-notice">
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
  organizationSelector,
  actions,
  onRefresh,
  busy,
  setBusy,
}: {
  organizationId: string;
  organizationSelector?: ReactNode;
  actions: IntegrationActions;
  onRefresh: () => Promise<void>;
  busy: boolean;
  setBusy: (busy: boolean) => void;
}) {
  const [data, setData] = useState<IntegrationSettings | null>(null);
  const [environment, setEnvironment] = useState<"production" | "staging">();
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [syncing, setSyncing] = useState(false);
  const [needsSync, setNeedsSync] = useState(false);
  const readVersion = useRef(0),
    mutationLock = useRef(false),
    live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  useEffect(() => {
    const version = ++readVersion.current;
    setData(null);
    setError("");
    setNotice("");
    setNeedsSync(false);
    setSyncing(false);
    actions
      .read(organizationId, environment)
      .then((d) => {
        if (live.current && readVersion.current === version) setData(d);
      })
      .catch((e) => {
        if (live.current && readVersion.current === version)
          setError(e.message);
      });
    return () => {
      readVersion.current++;
    };
  }, [organizationId, environment, actions]);
  async function sync() {
    if (mutationLock.current || syncing) return;
    const version = ++readVersion.current;
    setSyncing(true);
    setError("");
    try {
      const latest = await actions.read(
        organizationId,
        data?.environment ?? environment,
      );
      if (live.current && readVersion.current === version) {
        setData(latest);
        setNeedsSync(false);
      }
    } catch (e) {
      if (live.current && readVersion.current === version)
        setError((e as Error).message);
    } finally {
      if (live.current && readVersion.current === version) setSyncing(false);
    }
  }
  async function change(
    action: () => Promise<unknown>,
    message = "Changes saved.",
  ) {
    if (mutationLock.current || busy || syncing || needsSync || !data)
      return false;
    mutationLock.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    const version = readVersion.current;
    const current = () => live.current && readVersion.current === version;
    try {
      const result = await action();
      if (!current()) return false;
      const failedCheck =
        result &&
        typeof result === "object" &&
        "state" in result &&
        result.state === "error";
      if (failedCheck) {
        const code =
          "error_code" in result && typeof result.error_code === "string"
            ? result.error_code
            : "connection_test_failed";
        setError(errors[code] ?? "The connection check failed.");
      } else setNotice(message);
      // Read the authoritative list without removing mounted rows or other editors.
      // This also includes server-side cascades and linked connector invalidation.
      try {
        const latest = await actions.read(organizationId, data.environment);
        if (current()) {
          setData(latest);
          setNeedsSync(false);
        }
      } catch {
        if (current()) {
          setNeedsSync(true);
          setError(
            "The change was recorded, but the updated lists could not be loaded. Sync the lists to continue.",
          );
        }
      }
      // Workspace capabilities refresh independently; settings stay mounted.
      if (current()) void onRefresh().catch(() => {});
      return !failedCheck;
    } catch (e) {
      if (!current()) return false;
      setError((e as Error).message);
      // An interrupted registration may have a durable pending receipt.
      try {
        const latest = await actions.read(organizationId, data.environment);
        if (current()) {
          setData(latest);
          setNeedsSync(false);
        }
      } catch {
        if (current()) setNeedsSync(true);
      }
      return false;
    } finally {
      mutationLock.current = false;
      setBusy(false);
    }
  }
  return (
    <section
      className="organization-integrations"
      aria-label="Organization connection settings"
    >
      <div className="surface editor-form configuration-context-panel">
        <div className="section-title">
          <h2>Organization connections</h2>
          <button
            className="soft-button"
            type="button"
            disabled={busy || syncing}
            onClick={() => void sync()}
          >
            <RefreshCw size={15} className={syncing ? "spin" : undefined} />
            {syncing ? "Syncing…" : "Sync lists"}
          </button>
        </div>
        <div className="configuration-form-grid">
          {organizationSelector}
          <label>
            Environment
            <select
              disabled={busy || syncing || !data}
              value={data?.environment ?? environment ?? "production"}
              onChange={(e) =>
                setEnvironment(e.target.value as "production" | "staging")
              }
            >
              <option value="production">Production</option>
              <option value="staging">Staging</option>
            </select>
          </label>
        </div>
        {data && (
          <p className="configuration-metadata">
            <span>
              Organization ID <code>{data.organization.id}</code>
            </span>
            <span>Active environment · {data.active_environment}</span>
          </p>
        )}
      </div>
      {error && (
        <div className="error-banner" role="alert">
          {error}
          <button
            className="text-button"
            type="button"
            disabled={busy || syncing}
            onClick={() => void sync()}
          >
            Sync lists
          </button>
        </div>
      )}
      {notice && (
        <p role="status" className="notice configuration-notice">
          {notice}
        </p>
      )}
      <div className="configuration-progress" role="status" aria-live="polite">
        {busy ? (
          <>
            <LoaderCircle size={14} className="spin" />
            Saving changes…
          </>
        ) : syncing ? (
          "Syncing lists…"
        ) : null}
      </div>
      {!data && !error && (
        <p role="status" className="loading">
          Loading settings…
        </p>
      )}
      {data && (
        <>
          {!data.available && (
            <p className="form-notice">
              Connection setup is unavailable. Ask your administrator to enable
              the integration store.
            </p>
          )}
          <ConfigurationLists
            key={data.environment}
            data={data}
            actions={actions}
            busy={busy || syncing || needsSync}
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
    change(
      () =>
        actions.unitAction(data.organization.id, unit.id, action, {
          environment: data.environment,
          version: unit.version,
        }),
      action === "test"
        ? "Connection verified."
        : action === "activate"
          ? "MCP Connector activated."
          : action === "disable"
            ? "Connection disabled."
            : "Connection enabled. Test it before use.",
    );
  const identifier =
    unit.kind === "oauth"
      ? (unit.client_name ?? unit.client_id ?? `${roleName(unit.scope)} client`)
      : (unit.name ?? "MCP Connector");
  return (
    <div className="configuration-actions">
      <button
        className="soft-button"
        disabled={disabled}
        onClick={onEdit}
        aria-label={`Edit ${identifier}`}
      >
        Edit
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
        Delete {unit.kind === "oauth" ? "OAuth2 Client" : "MCP Connector"}?
      </strong>
      <p>
        {unit.kind === "oauth"
          ? `This removes the stored credential${linked.length ? " and its linked MCP Connector" : ""} from Companion. Revoke the client on the Negotiator server separately to invalidate its tokens.`
          : "This removes the MCP Connector configuration from this organization."}
      </p>
      <div className="workspace-actions">
        <button
          className="soft-button settings-delete"
          disabled={busy}
          onClick={() =>
            void change(
              () =>
                actions.deleteUnit(data.organization.id, unit.id, {
                  environment: data.environment,
                  version: unit.version,
                }),
              unit.kind === "oauth"
                ? "OAuth2 Client deleted."
                : "MCP Connector deleted.",
            ).then((saved) => {
              if (saved) onCancel();
            })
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
  const [editing, setEditing] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<IntegrationUnit | null>(null);
  const edited = data.units.find((u) => u.id === editing);
  return (
    <section
      className="configuration-section surface"
      aria-labelledby="oauth-configurations-title"
    >
      <div className="configuration-heading">
        <div>
          <h2 id="oauth-configurations-title">
            OAuth2 Client{" "}
            <span className="configuration-count">{clients.length}</span>
          </h2>
          <p>OAuth2 Clients, scopes, token endpoints and connection status.</p>
        </div>
        <button
          className="primary-button"
          disabled={busy || !data.available || !availableScopes.length}
          onClick={() => {
            setDeleting(null);
            setEditing("new");
          }}
        >
          <Plus size={16} />
          Add OAuth2 Client
        </button>
      </div>
      <div
        className="configuration-table-wrap"
        role="region"
        aria-label="OAuth2 Client list"
        tabIndex={0}
      >
        <table className="configuration-table">
          <caption className="sr-only">OAuth2 Client list</caption>
          <thead>
            <tr>
              <th scope="col">Client</th>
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
                    {unit.client_name && (
                      <div>
                        <strong>{unit.client_name}</strong>
                      </div>
                    )}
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
                        setEditing(unit.id);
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
                  No OAuth2 Clients configured. Add an OAuth2 Client to get
                  started.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {!availableScopes.length && (
        <p className="configuration-help">
          Buyer and Supplier clients are configured. Edit or delete an existing
          client to replace its configuration.
        </p>
      )}
      {deleting && (
        <DeleteConfirmation
          {...props}
          unit={deleting}
          onCancel={() => setDeleting(null)}
        />
      )}
      {editing && (editing === "new" || edited) && (
        <OAuthEditor
          key={editing}
          {...props}
          unit={editing === "new" ? undefined : edited}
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
  const [clientName, setClientName] = useState(unit?.client_name ?? "");
  const [clientId, setClientId] = useState(unit?.client_id ?? "");
  const [secret, setSecret] = useState("");
  const [mode, setMode] = useState<"existing" | "register">(
    unit?.state === "pending" ? "register" : "existing",
  );
  const registrationName = mode === "register" ? unit?.client_name : undefined;
  const submittedName = (registrationName ?? clientName).trim();
  const canSubmit =
    !!submittedName && (mode !== "register" || data.registration_available);
  return (
    <form
      className="configuration-editor editor-form"
      aria-label={unit ? "Edit OAuth2 Client" : "Add OAuth2 Client"}
      onSubmit={(e) => {
        e.preventDefault();
        if (!canSubmit) return;
        const entered = secret;
        setSecret("");
        const base = {
          environment: data.environment,
          version: unit?.version ?? 0,
          api_origin: origin,
          client_name: submittedName,
        };
        void change(
          () =>
            mode === "register"
              ? actions.registerOAuth(data.organization.id, scope, base)
              : actions.saveOAuth(data.organization.id, scope, {
                  ...base,
                  ...(unit ? { id: unit.id } : {}),
                  client_id: clientId,
                  ...(entered ? { client_secret: entered } : {}),
                }),
          unit ? "OAuth2 Client updated." : "OAuth2 Client added.",
        ).then((saved) => {
          if (saved) onCancel();
        });
      }}
    >
      <h3>{unit ? "Edit OAuth2 Client" : "Add OAuth2 Client"}</h3>
      <fieldset disabled={busy || !data.available}>
        <div className="configuration-form-grid">
          <label>
            Client name
            <input
              required
              maxLength={100}
              readOnly={registrationName !== undefined}
              value={registrationName ?? clientName}
              onChange={(e) => setClientName(e.target.value)}
            />
          </label>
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
            API URL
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
          and a new check of linked MCP Connectors.
        </p>
        {mode === "register" && !data.registration_available && (
          <p className="form-notice">
            Automatic registration is unavailable. Ask your administrator to
            enable it, or use an existing client.
          </p>
        )}
        <div className="workspace-actions">
          <button
            className="primary-button"
            type="submit"
            disabled={!canSubmit}
          >
            {mode === "register"
              ? unit
                ? "Retry registration"
                : "Register OAuth2 Client"
              : unit
                ? "Save Client"
                : "Add OAuth2 Client"}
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
  const [editing, setEditing] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<IntegrationUnit | null>(null);
  const edited = data.units.find((u) => u.id === editing);
  return (
    <section
      className="configuration-section surface"
      aria-labelledby="mcp-configurations-title"
    >
      <div className="configuration-heading">
        <div>
          <h2 id="mcp-configurations-title">
            MCP Connector{" "}
            <span className="configuration-count">{connectors.length}</span>
          </h2>
          <p>
            Connectors, server endpoints and their OAuth2 Client associations.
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
          <Plus size={16} />
          Add MCP Connector
        </button>
      </div>
      <div
        className="configuration-table-wrap"
        role="region"
        aria-label="MCP Connector list"
        tabIndex={0}
      >
        <table className="configuration-table">
          <caption className="sr-only">MCP Connector list</caption>
          <thead>
            <tr>
              <th scope="col">Connector</th>
              <th scope="col">MCP URL</th>
              <th scope="col">OAuth2 Client</th>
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
                      <strong>{unit.name ?? "MCP Connector"}</strong>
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
                      {oauth?.client_name && (
                        <div>
                          <strong>{oauth.client_name}</strong>
                        </div>
                      )}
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
                          setEditing(unit.id);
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
                  No MCP Connectors configured. Add a connector after verifying
                  an OAuth2 Client.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {!availableClients.length && (
        <p className="configuration-help">
          {clients.some((c) => c.state === "verified")
            ? "Each verified scope already has a connector. Edit or delete a connector to replace it."
            : "Verify an OAuth2 Client before adding an MCP Connector."}
        </p>
      )}
      {deleting && (
        <DeleteConfirmation
          {...props}
          unit={deleting}
          onCancel={() => setDeleting(null)}
        />
      )}
      {editing && (editing === "new" || edited) && (
        <McpEditor
          key={editing}
          {...props}
          unit={editing === "new" ? undefined : edited}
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
      className="configuration-editor editor-form"
      aria-label={unit ? "Edit MCP Connector" : "Add MCP Connector"}
      onSubmit={(e) => {
        e.preventDefault();
        if (!oauth) return;
        void change(
          () =>
            actions.saveConnector(data.organization.id, {
              environment: data.environment,
              scope: oauth.scope,
              version: unit?.version ?? 0,
              ...(unit ? { id: unit.id } : {}),
              name,
              mcp_endpoint: endpoint,
            }),
          unit ? "MCP Connector updated." : "MCP Connector added.",
        ).then((saved) => {
          if (saved) onCancel();
        });
      }}
    >
      <h3>{unit ? "Edit MCP Connector" : "Add MCP Connector"}</h3>
      {!clients.length && (
        <p className="form-notice">
          Verify the linked OAuth2 Client before saving this connector.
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
            OAuth2 Client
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
                <option value="">No verified OAuth2 Client</option>
              )}
              {clients.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.client_name ?? c.client_id} ({c.scope})
                </option>
              ))}
            </select>
          </label>
          <label>
            Scope
            <input readOnly value={oauth?.scope ?? unit?.scope ?? ""} />
          </label>
          <label>
            MCP URL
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
            {unit ? "Save Connector" : "Add MCP Connector"}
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
