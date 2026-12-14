# Organization-scoped Negotiator integration

Owners configure **Your work → Your organizations → Integrations → Negotiator**. The organization UUID is required and read-only. Its display code is not a replacement for that UUID. Buyer and Supplier have separate client IDs/secrets and connection state. Multiple granted workspaces inherit the connection for their organization and role.

## Deployment order

1. Deploy the companion backend change that adds `GET /v1/integration/identity` to `Connextium/Negotiator-API-MCP-ExternalSupport`. This returns the bearer token's authoritative organization ID, scope and client ID. Existing REST and MCP contracts remain in place.
2. Apply `supabase/migrations/20261214000100_organization_integrations.sql` to the Work Companion Auth database after the existing organization/workspace migrations.
3. Configure the gateway values below, deploy this UI/gateway release, and verify with isolated organizations before production use. No real credential is bundled with the code.

| Server setting                              | Purpose                                                                                                                                                                                 |
| ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SUPABASE_SERVICE_ROLE_KEY`                 | Server-only credential for the Companion Auth database; used exclusively by a separate client for the integration store's restricted RPC. Never use the Negotiator database's key here. |
| `INTEGRATION_ENCRYPTION_KEY`                | Independently generated random 32-byte key encoded as base64. Required to encrypt/decrypt OAuth client secrets.                                                                         |
| `INTEGRATION_PREVIOUS_ENCRYPTION_KEYS_JSON` | Optional JSON array of previous base64 keys while encrypted rows are being re-saved under a new master key. Retain old keys until all relevant records are re-sealed.                   |
| `NEGOTIATOR_ALLOWED_ORIGINS_JSON`           | Operator-controlled list of approved public HTTPS API origins, e.g. `["https://negotiator-api-support.vercel.app"]`. Defaults to `NEGOTIATOR_API_ORIGIN` or that production origin.     |
| `INTEGRATION_ENVIRONMENT`                   | `production` or `staging`; defaults to `staging` for a Vercel Preview and `production` otherwise. Runtime workspaces use this environment only.                                         |

Keep these settings server-side without a `VITE_` prefix. Generating an encryption key can be done with `node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"` in a private terminal; put the result directly into the deployment secret store. Back up the master key securely: changing or losing it without retaining the previous key makes existing ciphertext unreadable. Never include a real key in an issue, commit or application log.

The service credential never authenticates an end user or calls procurement operations. All requests first verify the user's Supabase session. Settings routes then call a user-authenticated database function that requires organization ownership; the service-only mutation function independently checks the actor's ownership. Runtime credential reads follow an authenticated workspace grant and its server-derived organization and role. The private tables have RLS enabled and no client table grants; authenticated/anonymous clients cannot invoke the store RPC or forge connection verification state.

## Owner workflow

1. Open an owned organization and select Production or Staging. Each environment has independent Buyer and Supplier records; the UI also identifies the application's active environment.
2. Provision an OAuth client in the Negotiator backend with its existing `scripts/create-client.js <organization-uuid> <buyer|supplier>` command. The backend operator supplies the issued client ID and one-time secret securely to the organization owner.
3. Select the approved API origin, enter the client ID/secret and confirm its `/mcp` endpoint. The token endpoint is fixed to `/oauth2/token`. The grant is Client Credentials with HTTP Basic authentication; scopes are fixed to Buyer or Supplier. Internal Quick bridge credentials are excluded.
4. Save. The connection becomes **Configured** and remains inactive. Empty secret entry on a later save retains the stored secret, provided the client ID has not changed. Entering a new secret replaces it.
5. Choose **Test OAuth**. The gateway exchanges the credential and calls `/v1/integration/identity`; all three returned identity fields must match the selected organization, role and configured client ID. A valid password or empty requisition list is insufficient proof.
6. Choose **Test MCP / Discover tools**. The gateway repeats OAuth identity verification, initializes the stateless Streamable HTTP server and discovers its tools. Only `get_negotiation_result`, explicitly annotated read-only and non-destructive, is currently approved for the built-in Advisor. The UI displays other tools as unavailable to Advisor.
7. Refresh/open an authorized workspace. OAuth-verified connections enable REST procurement actions. MCP-verified connections additionally enable the built-in MCP/Advisor tool catalog. Model-provider setup is separate.

Tests do not create requisitions, send invitations, submit quotes, approve agreements or spend credits. A controlled business-flow validation is a separate explicit operation on test data. OAuth failures leave the connection inactive; MCP discovery failures can leave REST enabled if OAuth identity was successfully verified, with the MCP error displayed.

## Runtime and compatibility

- Connection resolution is keyed by organization, provider, environment and Buyer/Supplier role. Tokens and adapters are cached by connection ID/version and role-bound credentials; each request rereads the managed record after authorization. All cached requests use the authenticated workspace's identity.
- A managed record takes precedence over the legacy `WORKSPACE_INTEGRATIONS_JSON` entry. A disabled, failed or unverified managed record does not fall back to legacy credentials. When no managed record exists, existing explicit workspace configuration remains usable.
- Save, secret replacement, test and disable operations use optimistic version checks and record a redacted actor/time audit entry. Changing endpoints or credentials resets verification. Owner changes require no application restart.
- Disabling blocks new Companion operations; an already running request may finish. It does not revoke the upstream OAuth client. The backend operator must disable its `oauth_clients` row to invalidate that client and its tokens there.
- Secrets are AES-256-GCM encrypted with organization/environment/role authenticated context and never returned from settings endpoints. OAuth tokens are server-memory only. Secret-entry state is cleared after submission, and the application does not persist it in browser storage.
- Destinations are restricted to the operator-approved HTTPS origins and their `/mcp` endpoints. Private/local addresses and redirects are rejected. DNS results are checked before requests; use trusted operator-controlled hosts and retain network-level egress restrictions as an additional deployment boundary.
- Every MCP result call checks the approved read tool and its current annotations again. Existing human form actions use their REST validation and idempotency controls; this feature does not give a model permission to use backend write tools.

## Verification

`npm test` exercises encryption/context binding, endpoint restrictions, owner authorization, no secret readback, separate role credentials, identity mismatch, read-only discovery, workspace inheritance, optimistic updates, rotation/disable behavior and token denial. SQL tests run the new migration and RPC permission/ownership checks in PostgreSQL via PGlite. `npm run build` and `npm run format:check` check the UI and gateway.

Before activation, use two test organizations and separate Buyer/Supplier credentials. Verify read-only connection tests, then create a sourcing-linked negotiation, submit a supplier quote, simulate/complete the isolated bridge run, read each party's authorized result/documents and record a human decision. Confirm that foreign organization records, private opposite-party documents and Advisor write calls remain denied. Do not substitute production data for this validation.
