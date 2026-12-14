import { useEffect, useRef, useState, type FormEvent } from "react";
import { Building2, DoorOpen, Plus, RefreshCw } from "lucide-react";
import { SystemSettings } from "./OrganizationIntegrations";
import type {
  IntegrationActions,
  Scope,
  WorkspaceActions,
  WorkspaceDirectory,
} from "./types";

export type WorkspaceTask =
  | { kind: "organization" | "workspace" | "organizationRequest" | "request" }
  | { kind: "anchor" | "grant"; id: string; name: string };

const titles = {
  organization: "Create an organization",
  workspace: "Create a workspace",
  organizationRequest: "Request organization access",
  request: "Request workspace access",
  anchor: "Attach to an organization",
  grant: "Grant workspace access",
};
const confirmation = {
  organization: "Organization created.",
  workspace: "Workspace created.",
  organizationRequest: "Organization request sent to the owner.",
  request: "Access request sent to the organization owner.",
  anchor: "Workspace attached to the organization.",
  grant: "Workspace access granted.",
};

export default function WorkspaceManagement({
  directory,
  actions,
  task,
  onTask,
  refresh,
  integrations,
}: {
  directory: WorkspaceDirectory;
  integrations: IntegrationActions;
  actions: WorkspaceActions;
  task: WorkspaceTask | null;
  onTask: (task: WorkspaceTask | null) => void;
  refresh: () => Promise<void>;
}) {
  const [integrationOrg, setIntegrationOrg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const ownedOrganizations = directory.organizations.filter(
    (org) => org.can_manage,
  );
  const memberOrganizations = directory.organizations.filter(
    (org) => !org.can_manage,
  );
  const editor = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (task) editor.current?.scrollIntoView({ block: "nearest" });
  }, [task]);

  async function run(change: () => Promise<void>, done = "") {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await change();
      if (done) setMessage(done);
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!task) return;
    const fields = new FormData(event.currentTarget);
    const field = (key: string) => String(fields.get(key) ?? "").trim();
    void run(async () => {
      switch (task.kind) {
        case "organization":
          await actions.createOrganization(field("name"), field("code"));
          break;
        case "workspace":
          await actions.createWorkspace({
            name: field("name"),
            scope: field("scope") as Scope,
            organization_id: field("organization") || undefined,
          });
          break;
        case "organizationRequest":
          await actions.requestOrganizationAccess(field("organization"));
          break;
        case "request":
          await actions.requestAccess(field("workspace"));
          break;
        case "anchor":
          await actions.anchorWorkspace(task.id, field("organization"));
          break;
        case "grant":
          await actions.grantAccess(task.id, field("email"));
          break;
      }
      onTask(null);
      await refresh();
    }, confirmation[task.kind]);
  }

  return (
    <section className="workspace-management" aria-label="Manage workspaces">
      <div className="workspace-actions">
        <button
          type="button"
          className="primary-button"
          disabled={busy}
          onClick={() => onTask({ kind: "workspace" })}
        >
          <Plus size={17} /> Create workspace
        </button>
        <button
          type="button"
          className="soft-button"
          disabled={busy}
          onClick={() => onTask({ kind: "organization" })}
        >
          <Building2 size={17} /> Create organization
        </button>
        <button
          type="button"
          className="soft-button"
          disabled={busy}
          onClick={() => onTask({ kind: "organizationRequest" })}
        >
          <DoorOpen size={17} /> Join organization
        </button>
        {memberOrganizations.length > 0 && (
          <button
            type="button"
            className="soft-button"
            disabled={busy}
            onClick={() => onTask({ kind: "request" })}
          >
            Request workspace access
          </button>
        )}
        <button
          type="button"
          className="text-button"
          disabled={busy}
          onClick={() => void run(refresh)}
        >
          <RefreshCw size={16} /> Refresh
        </button>
      </div>
      {error && (
        <div className="error-banner" role="alert">
          {error}
        </div>
      )}
      {message && (
        <p className="workspace-notice" role="status">
          {message}
        </p>
      )}
      {task && (
        <form
          className="workspace-edit"
          ref={editor}
          onSubmit={submit}
          key={`${task.kind}-${"id" in task ? task.id : ""}`}
        >
          <h2>{titles[task.kind]}</h2>
          {"name" in task && <p>{task.name}</p>}
          <fieldset disabled={busy}>
            {(task.kind === "organization" || task.kind === "workspace") && (
              <label>
                {task.kind === "organization"
                  ? "Organization name"
                  : "Workspace name"}
                <input name="name" required maxLength={120} autoFocus />
              </label>
            )}
            {task.kind === "organization" && (
              <label>
                Organization code
                <input
                  name="code"
                  required
                  maxLength={24}
                  pattern="[A-Za-z0-9-]{2,24}"
                  title="Use 2-24 letters, numbers, or hyphens."
                />
              </label>
            )}
            {task.kind === "workspace" && (
              <label>
                <span id="managed-workspace-scope-label">Role</span>
                <select
                  name="scope"
                  aria-labelledby="managed-workspace-scope-label"
                >
                  <option value="buyer">Buyer</option>
                  <option value="supplier">Supplier</option>
                </select>
              </label>
            )}
            {(task.kind === "workspace" || task.kind === "anchor") && (
              <label>
                <span id="managed-workspace-organization-label">
                  {task.kind === "workspace"
                    ? "Workspace type"
                    : "Organization"}
                </span>
                <select
                  name="organization"
                  aria-labelledby="managed-workspace-organization-label"
                  required={task.kind === "anchor"}
                  autoFocus={task.kind === "anchor"}
                >
                  {task.kind === "workspace" ? (
                    <option value="">Personal workspace</option>
                  ) : (
                    <option value="">Choose an organization</option>
                  )}
                  {ownedOrganizations.map((org) => (
                    <option key={org.id} value={org.id}>
                      {org.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {task.kind === "anchor" && (
              <p>
                The workspace keeps its ID and role. You can grant access after
                attaching it.
              </p>
            )}
            {task.kind === "request" && (
              <label>
                Workspace ID
                <input name="workspace" required maxLength={36} autoFocus />
              </label>
            )}
            {task.kind === "organizationRequest" && (
              <label>
                Organization ID
                <input name="organization" required maxLength={36} autoFocus />
              </label>
            )}
            {task.kind === "grant" && (
              <label>
                Sign-in email
                <input
                  name="email"
                  type="email"
                  required
                  maxLength={254}
                  autoFocus
                />
              </label>
            )}
            <div className="workspace-actions">
              <button type="submit" className="primary-button">
                {busy
                  ? "Saving…"
                  : {
                      organization: "Create organization",
                      workspace: "Create workspace",
                      organizationRequest: "Send organization request",
                      request: "Send request",
                      anchor: "Attach workspace",
                      grant: "Grant access",
                    }[task.kind]}
              </button>
              <button
                type="button"
                className="soft-button"
                onClick={() => onTask(null)}
              >
                Cancel
              </button>
            </div>
          </fieldset>
        </form>
      )}
      {integrationOrg && (
        <SystemSettings
          key={integrationOrg}
          organizations={ownedOrganizations}
          initialOrganization={integrationOrg}
          actions={integrations}
          onRefresh={refresh}
          onClose={() => setIntegrationOrg(null)}
        />
      )}
      {ownedOrganizations.length > 0 && (
        <details className="workspace-requests">
          <summary>Your organizations</summary>
          <ul>
            {ownedOrganizations.map((organization) => (
              <li key={organization.id}>
                <strong>{organization.name}</strong>
                <button
                  className="soft-button"
                  onClick={() => setIntegrationOrg(organization.id)}
                >
                  System settings
                </button>
                <span>
                  Organization code <code>{organization.code}</code>
                </span>
                <span>
                  Organization ID <code>{organization.id}</code>
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
      {memberOrganizations.map((organization) => (
        <div className="workspace-requests" key={organization.id}>
          <h2>{organization.name} workspaces</h2>
          {organization.workspaces.length === 0 ? (
            <p>The organization has no workspaces yet.</p>
          ) : (
            <ul>
              {organization.workspaces.map((space) => (
                <li key={space.id}>
                  <div>
                    <strong>{space.name}</strong>
                    <p>
                      {space.scope === "buyer" ? "Buyer" : "Supplier"} ·{" "}
                      <code>{space.id}</code>
                    </p>
                  </div>
                  {space.can_open ? (
                    <span>Access granted</span>
                  ) : space.request_status === "pending" ? (
                    <span>Request pending</span>
                  ) : (
                    <button
                      type="button"
                      className="soft-button"
                      disabled={busy}
                      aria-label={`Request access to ${space.name}`}
                      onClick={() =>
                        void run(async () => {
                          await actions.requestAccess(space.id);
                          await refresh();
                        }, "Access request sent to the organization owner.")
                      }
                    >
                      {space.request_status === "declined"
                        ? "Request again"
                        : "Request access"}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      ))}
      {directory.incoming_organization_requests.length > 0 && (
        <div className="workspace-requests">
          <h2>Organization requests to review</h2>
          <ul>
            {directory.incoming_organization_requests.map((request) => {
              const organization = ownedOrganizations.find(
                (org) => org.id === request.organization_id,
              );
              return (
                <li key={`${request.organization_id}-${request.requester_id}`}>
                  <form
                    className="organization-approval"
                    onSubmit={(event) => {
                      event.preventDefault();
                      const selected = new FormData(event.currentTarget)
                        .getAll("workspace")
                        .map(String);
                      void run(async () => {
                        await actions.decideOrganizationAccess(
                          request.organization_id,
                          request.requester_id,
                          "approved",
                          selected,
                        );
                        await refresh();
                      }, "Organization access approved.");
                    }}
                  >
                    <strong>{request.email ?? "Organization applicant"}</strong>
                    <p>{request.organization_name}</p>
                    {!!organization?.workspaces.length && (
                      <fieldset disabled={busy}>
                        <legend>Workspaces to grant with approval</legend>
                        {organization.workspaces.map((space) => (
                          <label key={space.id}>
                            <input
                              type="checkbox"
                              name="workspace"
                              value={space.id}
                            />
                            {space.name} ·{" "}
                            {space.scope === "buyer" ? "Buyer" : "Supplier"}
                          </label>
                        ))}
                      </fieldset>
                    )}
                    <div className="workspace-actions">
                      <button
                        type="submit"
                        className="primary-button"
                        disabled={busy}
                      >
                        Approve organization access
                      </button>
                      <button
                        type="button"
                        className="soft-button"
                        disabled={busy}
                        onClick={() =>
                          void run(async () => {
                            await actions.decideOrganizationAccess(
                              request.organization_id,
                              request.requester_id,
                              "declined",
                              [],
                            );
                            await refresh();
                          }, "Organization request declined.")
                        }
                      >
                        Decline
                      </button>
                    </div>
                  </form>
                </li>
              );
            })}
          </ul>
        </div>
      )}
      {directory.outgoing_organization_requests.length > 0 && (
        <div className="workspace-requests">
          <h2>Your organization requests</h2>
          <ul>
            {directory.outgoing_organization_requests.map((request) => (
              <li key={request.organization_id}>
                <code>{request.organization_id}</code>
                <span className="workspace-request-status">
                  {request.status}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {directory.incoming_requests.length > 0 && (
        <div className="workspace-requests">
          <h2>Access requests to review</h2>
          <ul>
            {directory.incoming_requests.map((request) => (
              <li key={`${request.workspace_id}-${request.requester_id}`}>
                <div>
                  <strong>{request.email ?? "Workspace applicant"}</strong>
                  <p>{request.workspace_name}</p>
                </div>
                <div className="workspace-actions">
                  <button
                    type="button"
                    className="primary-button"
                    disabled={busy}
                    onClick={() =>
                      void run(async () => {
                        await actions.decideAccess(
                          request.workspace_id,
                          request.requester_id,
                          "approved",
                        );
                        await refresh();
                      }, "Access request approved.")
                    }
                  >
                    Approve
                  </button>
                  <button
                    type="button"
                    className="soft-button"
                    disabled={busy}
                    onClick={() =>
                      void run(async () => {
                        await actions.decideAccess(
                          request.workspace_id,
                          request.requester_id,
                          "declined",
                        );
                        await refresh();
                      }, "Access request declined.")
                    }
                  >
                    Decline
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
      {directory.outgoing_requests.length > 0 && (
        <div className="workspace-requests">
          <h2>Your access requests</h2>
          <ul>
            {directory.outgoing_requests.map((request) => (
              <li key={request.workspace_id}>
                <code>{request.workspace_id}</code>
                <span className="workspace-request-status">
                  {request.status}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
