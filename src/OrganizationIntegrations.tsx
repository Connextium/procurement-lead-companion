import { useEffect, useRef, useState } from "react";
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
export function SystemSettings({
  organizations,
  initialOrganization,
  actions,
  onRefresh,
  onClose,
}: {
  organizations: { id: string; name: string }[];
  initialOrganization?: string;
  actions: IntegrationActions;
  onRefresh: () => Promise<void>;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [organization, setOrganization] = useState(
    initialOrganization ?? organizations[0]?.id ?? "",
  );
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      className="system-settings"
      aria-labelledby="system-settings-title"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) onClose();
      }}
    >
      <div className="workspace-actions settings-heading">
        <h2 id="system-settings-title">System settings</h2>
        <button
          type="button"
          className="text-button"
          disabled={busy}
          onClick={onClose}
        >
          Close settings
        </button>
      </div>
      <label>
        Organization
        <select
          value={organization}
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
      {organization ? (
        <OrganizationIntegrations
          key={organization}
          organizationId={organization}
          actions={actions}
          onRefresh={onRefresh}
          busy={busy}
          setBusy={setBusy}
        />
      ) : (
        <p>Create an organization to configure its integrations.</p>
      )}
    </dialog>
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
      </div>
    );
  }
  return (
    <section className="integration-role-section" aria-label={`${label} setup`}>
      <h3>{label}</h3>
      <div className="integration-unit-grid">
        <article className="integration-role">
          <h4>1 · {label} OAuth2 registration</h4>
          {state(oauth)}
          <p>Dedicated {scope} scope · Client Credentials</p>
          {(!oauth || oauth.state === "pending") && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void change(() =>
                  actions.registerOAuth(data.organization.id, scope, {
                    ...base,
                    version: oauth?.version ?? 0,
                    api_origin: origin,
                  }),
                );
              }}
            >
              <fieldset
                disabled={
                  busy || !data.available || !data.registration_available
                }
              >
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
                <button className="primary-button" type="submit">
                  {oauth ? "Retry registration" : `Register ${label} OAuth2`}
                </button>
              </fieldset>
            </form>
          )}
          {oauth?.client_id && (
            <>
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
          {oauth && controls(oauth)}
        </article>
        <article className="integration-role">
          <h4>2 · {label} MCP connector</h4>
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
                  value={oauth?.client_id ?? "Register and verify OAuth2 first"}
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
                Save {label} MCP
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
