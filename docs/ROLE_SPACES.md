# Organizations and workspaces

Every Google-verified user can create a personal workspace or an organization from **Your work**. Each new workspace has one market role, Buyer or Supplier. Ownership controls who can administer the workspace. The market role controls the procurement actions available in it.

## Personal workspaces

Choose **Create workspace**, enter a name, select Buyer or Supplier, and leave the type set to **Personal workspace**. The person who creates it owns it. The owner can prepare a requisition or quote draft in the workspace.

To convert it, create or select an organization you own and choose **Attach to organization** on the workspace card. The workspace keeps its ID, name, and role. Drafts in the current browser session follow the same workspace ID. After attachment, the owner can share the workspace and accept access requests.

## Organization workspaces

Choose **Create organization** and enter its name and organization code. The code must be globally unique and can follow your stock-code convention. The creator owns the organization and manages its workspaces. Choose **Create workspace**, select that organization, and select Buyer or Supplier. You can create multiple workspaces in an organization and grant access to each individually.

1. The owner shares the **Organization ID** shown under **Your organizations**. The **Organization code** is a globally unique business identifier for procurement and reporting.
2. A signed-in user selects **Join organization** and enters that ID. While the request is pending, the organization’s workspace catalogue is private.
3. Under **Organization requests to review**, the owner can select Buyer or Supplier workspaces to grant and choose **Approve organization access**. Organization membership and all selected workspace grants take effect in one transaction. An approval with zero selected workspaces grants catalogue access.
4. Approved members see the organization’s workspace catalogue and can request access to additional workspaces from the list or by Workspace ID.

The owner reviews individual workspace requests under **Access requests to review**. The owner can also choose **Grant access** on a workspace card and enter an approved organization member’s verified sign-in email. The grant applies to that workspace’s market role. Requesters can use **Refresh** to check the result.

## Authorization and storage

The Companion database records organizations, organization memberships, workspaces, grants, and access requests. Its tables are in a private schema. Authenticated database functions derive the actor from the Supabase session. Organization approval gates catalogue visibility, and a workspace grant gives access to the workspace itself. Owners can manage every workspace in their own organization.

Personal workspaces and organizations awaiting an integration support drafting. A connected organization workspace sends live procurement requests using a server-side Negotiator credential for its organization and market role. The Negotiator API scopes records by organization and role. Two connected workspaces with the same organization and role can access the same negotiation records. Each party’s private brief is role-scoped, and the draft agreement is shared with the authorized parties on a case.

Private drafts and Advisor context in live workspaces are keyed by user, workspace, and role in the current browser session. The demo stores synthetic context in browser storage. The [private workspace persistence milestone](RESERVED_TASKS.md) covers durable draft and conversation storage.

## Existing assignments and live procurement

Existing assignments in `WORKSPACE_MEMBERSHIPS_JSON` continue to appear alongside database-backed workspaces. They retain their existing IDs, roles, and integration keys. Create and share new workspaces through the application.

For a database-backed organization workspace, provision a Negotiator OAuth client with the organization’s displayed ID and the workspace’s Buyer or Supplier scope. Use the workspace’s displayed ID as the credential key in `WORKSPACE_INTEGRATIONS_JSON`. See [activation](ACTIVATION.md) for the gateway settings and migration.
