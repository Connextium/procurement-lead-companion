# Work Companion architecture

## First implementation

Use a dedicated React frontend and a small Node gateway alongside the existing Negotiation API. The custom UI supports private mandates, shared asks, supplier quotes, stateful negotiation results and explicit human review. These are application workflows that would require substantial changes to a general chat frontend such as Open WebUI. Reusing the existing API/MCP contract keeps a future chat-shell integration possible without making an Open WebUI fork a prerequisite.

```mermaid
flowchart TD
  U["Browser workspace"] --> G["Node gateway"]
  G --> A["Supabase Auth"]
  G --> R["Agent registry"]
  R --> N["Negotiation API and MCP"]
  R --> X["Additional MCP services"]
  G --> M["Advisor model"]
  N --> Q["Existing Quick bridge"]
  N --> D["Private documents and requisitions"]
```

The public landing page leads to login, then an authorized workspace/private-space chooser. Demo login creates a clearly labeled synthetic session and never supplies credentials to the live gateway. See [role spaces](ROLE_SPACES.md).

The browser sends same-origin requests and a workspace key. The gateway verifies the user through Supabase and resolves the workspace against database grants or existing server-managed assignments. The Companion's private Supabase schema stores organizations, workspaces, grants, and access requests. Live procurement uses server-only Negotiator credentials scoped to organization and market role. Personal workspaces support drafting and can be attached to an organization owned by the creator.

The Advisor receives the question and the active workspace/case context. It can call only the selected profile's approved read tools. It does not receive raw private mandates through the result API. Reading a generated brief requires a role-authorized document request. Model calls have a maximum of three iterations and six tool requests per question. Conversation and draft context is partitioned by user, workspace and Buyer/Supplier space. Demo contexts persist separately in browser storage. The gated private persistence integration restores encrypted server snapshots before mounting the connected editors, with serial autosave, explicit conflicts and distinct user/workspace/organization/role lifecycles; disabled deployments remain visibly session-only. See [private persistence](PRIVATE_PERSISTENCE.md).

## UI and contract mapping

| User action           | Gateway route                               | Existing service                                         |
| --------------------- | ------------------------------------------- | -------------------------------------------------------- |
| View requisitions     | `GET /api/requisitions`                     | `GET /v1/requisitions` with server-derived organization  |
| View case             | `GET /api/requisitions/:id`                 | `GET /v1/requisitions/:id`                               |
| Submit buyer ask      | `POST /api/requisitions`                    | `POST /v1/requisitions`; buyer ID forced from membership |
| Submit supplier quote | `POST /api/requisitions/:id/quote`          | Existing quote endpoint                                  |
| Review outcome        | `POST /api/requisitions/:id/decision`       | Existing decision endpoint plus UUID idempotency key     |
| Download a document   | `GET /api/requisitions/:id/documents/:kind` | Role-authorized document proxy                           |
| Read a result in chat | Internal Advisor tool                       | `get_negotiation_result` via existing MCP                |
| Select an assistant   | `GET /api/agents`                           | Server-approved registry                                 |
| Ask Advisor           | `POST /api/advisor`                         | Configured model and approved MCP/API read tools         |

The client uses the API's actual states. Queued or active attempts poll every five seconds. The Quick bridge remains responsible for negotiation execution and result publication; this frontend does not replace it.

Relationships are derived from authorized requisitions, giving buyers a supplier view and suppliers a customer view. External SRM/CRM synchronization is an agent integration milestone. The API list currently provides identifiers and status rather than item titles or a round transcript. Live UI labels therefore fall back to requisition IDs, and the interface does not invent unavailable round data.

## Security boundaries

- Supabase server-side PKCE login, HTTP-only cookies, verified `getUser()` calls and explicit membership mapping.
- Same-origin mutation checks, HTTPS in deployment, private/no-store API responses and restrictive content security policy.
- Integration secrets and model keys stay on the server; they are not Vite variables.
- Party identity is server-derived. Reads verify returned organization IDs, and document kinds are limited to the caller's brief and shared agreement.
- Model outputs render as escaped text. Tool outputs and documents are evidence, not executable instructions.
- DOCX processing has a 6 MiB download cap, 1 MiB expanded document-XML cap and a 24,000-character output cap. It never executes document content.
- No automatic retries of mutations. The application closes the action after acknowledgment even if refreshing the view fails. Decision retries retain the original UUID. Initial creation and quote submission have no upstream idempotency contract; ambiguous network failures must be reconciled before resubmission.

Workspace memberships are an explicit operator-managed allowlist in this version. An authorized buyer or supplier member can perform that party's supported actions, including human review. Separate requester, approver and billing-admin permissions require a durable membership service before a larger rollout.

The current throttle is per process and IP. Production needs distributed rate limits, durable audit events, fine-grained permissions, tested session lifecycle, infrastructure observability, and agreed model/data retention and residency settings. This code is an integration foundation and review build; those launch requirements are tracked separately.

## Deployment boundary

The private static review Site is built with sample mode enabled and has no live API gateway. Deploy `workspace/server` plus the regular `dist/` build to a Node host for live use. Route `/api` and static content under the same HTTPS origin. The original API deployment stays independent. No original API routes, migrations, domain settings or showcase pages are changed by this implementation.

The [procurement modules](PROCUREMENT_MODULES.md) add managed workspace product revisions, immutable sourcing snapshots, trading relationships and supplier session lineage. Their authenticated Supabase functions are independent of the organization/role-scoped Negotiator API. Relationship acceptance does not grant workspace membership. Agent/MCP profiles continue to use the existing configurable gateway; no module write is delegated to a read-only Advisor.

Organization-owned [integration settings](ORGANIZATION_INTEGRATIONS.md) use a separate service client for a restricted integration-store RPC after verified owner/workspace authorization. Secrets are encrypted before persistence and never included in session/member metadata. The gateway verifies the upstream organization identity and caches only role-bound, versioned tokens. Legacy workspace credential entries remain a fallback only when no managed connection record exists.

## Role-specific connection units

The Settings page in the left navigation presents separate **OAuth2 Client** and **MCP Connector** lists, each with add/edit/delete forms. Updates reconcile authoritative data within the mounted React view, keep unrelated editor drafts, and refresh workspace capabilities in the background. Shared site surfaces, typography and form controls define the Settings appearance. Scope and client associations are properties of the entries. It manages two OAuth2 client registrations and two linked MCP connectors per environment. Buyer workspaces resolve Buyer OAuth2 → Buyer MCP, and Supplier workspaces resolve Supplier OAuth2 → Supplier MCP. The backend records the organization once and issues separate fixed-scope role clients through a trusted gateway-only registration endpoint. Registration receipts survive retries; secrets are encrypted on the server and never returned to the browser. Each connector's verification/activation is independent, and disabling a role's OAuth invalidates only its matching connector. Owners can add, update and delete these configurations per organization. Deleting clears the stored secret and same-role connector while retaining a private receipt for re-add recovery and preventing legacy fallback. See [Organization connections](ORGANIZATION_INTEGRATIONS.md).
