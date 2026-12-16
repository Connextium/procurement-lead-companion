# Organization-scoped Negotiator connections

Owners select **Settings** in the left navigation. In a workplace, `#/app/settings` opens the page while keeping the workspace navigation. The signed-in `#/settings` page is also available before choosing a workspace, and **Your work → Your organizations → Settings** selects an organization directly. Select an owned organization and environment. The organization's UUID and display code come from the authenticated directory; members cannot read or change owner configuration.

The page has two independent sections:

| Section       | List view                                                                          | Configuration actions                                  |
| ------------- | ---------------------------------------------------------------------------------- | ------------------------------------------------------ |
| OAuth2 Client | Client ID, scope, token URL, status and credential availability                    | Add, update, delete, test and enable/disable           |
| MCP Connector | Connector name, endpoint, linked OAuth2 client, scope, status and discovered tools | Add, update, delete, test, activate and enable/disable |

Add and edit forms open within their respective sections. Settings is a React single-page view: mutations update the existing lists without navigation, a document reload or remounting the list components. A successful save closes only its own editor and shows an inline confirmation. Other drafts and the selected organization/environment remain in place. Workspace capabilities update in the background. Failed saves keep non-secret draft fields available for retry; secret entries are cleared after submission. If a write succeeds but the list read fails, the page explains that it was recorded and offers an in-place **Sync lists** action, blocking further mutations until synchronization succeeds.

The page uses the original workplace's heading, surface, button and editor-form classes, Figtree typography and neutral theme variables. Scoped Settings styles provide responsive tables and field grids without overriding other pages.

The OAuth2 form selects a scope and an existing client or automatic registration. The MCP form selects a verified OAuth2 client; its scope comes from that client. Buyer and Supplier are attributes of list entries. The existing backend contract still supports one OAuth2 client and one MCP connector per role/environment, with independent credentials and verification.

The same organization code can register a Buyer and Supplier client in each environment. Each client has its own role, secret, and retry receipt. The gateway selects the OAuth2 client for the workspace's organization, role, and active environment. MCP calls also require a verified, active connector paired with that client in the same environment. A request fails when its required setup is missing. Clients for the same organization and role access the same requisitions when their connections use the shared Negotiator database.

## Deployment order

1. Apply the Negotiator migrations through `20261215000100_organization_registration_environments.sql`. Deploy the backend before deploying the Companion gateway that sends the selected environment.
2. Apply the existing `20261214000100_organization_integrations.sql`, then `20261214000200_organization_connection_units.sql` and `20261214000300_connection_unit_crud.sql`, to the **Companion Auth database**. These are separate from the Negotiator database.
3. Configure the gateway settings below, then deploy the UI/gateway. Use isolated organizations to verify both roles before real sourcing work.

| Server setting                              | Purpose                                                                                                                |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `SUPABASE_SERVICE_ROLE_KEY`                 | Server-only credential for the Companion Auth database, used by the restricted integration RPC.                        |
| `INTEGRATION_ENCRYPTION_KEY`                | Random 32-byte key encoded as base64, used to seal OAuth client secrets.                                               |
| `INTEGRATION_PREVIOUS_ENCRYPTION_KEYS_JSON` | Optional JSON array of retained master keys during encryption-key rotation.                                            |
| `NEGOTIATOR_REGISTRATION_TOKEN`             | Separate random token of at least 32 bytes; identical to `ORGANIZATION_REGISTRATION_TOKEN` on the Negotiator backend.  |
| `NEGOTIATOR_ALLOWED_ORIGINS_JSON`           | Approved public HTTPS API origins; defaults to `NEGOTIATOR_API_ORIGIN` or `https://negotiator-api-support.vercel.app`. |
| `INTEGRATION_ENVIRONMENT`                   | Selects the gateway's connection environment. Defaults to `staging` for Vercel Preview and `production` otherwise.     |

Keep these values server-side without a `VITE_` prefix. Registration does not use the Quick bridge token. Secrets and registration receipts never appear in settings responses, model context, browser storage or logs. The registration token can provision credentials: store it only on the trusted servers, independently of role credentials.

## Owner workflow

1. Select the organization and Production or Staging. The panel shows the environment the application currently uses. Both environments can use the same Negotiator origin.
2. In **OAuth2 Client**, choose **Add OAuth2 Client**, select Buyer scope and **Register with Negotiator**, then choose **Register OAuth2 Client**. The gateway sends the authenticated organization ID and code, selected environment, and Buyer scope. It encrypts the issued secret. The UI displays the client ID and fixed token URL. The grant is Client Credentials with HTTP Basic authentication.
3. Choose **Test OAuth2**. The gateway obtains a Buyer token and checks `/v1/integration/identity`; organization, client ID and scope must all match. A token alone is insufficient proof.
4. In **MCP Connector**, choose **Add MCP Connector**, enter its name/endpoint and select the verified Buyer OAuth2 client. The selected client determines the connector scope. Choose **Test MCP**, then **Activate**. Discovery initializes the stateless Streamable HTTP connection and lists tools without invoking business writes. Advisor is allowed only `get_negotiation_result` when its annotations confirm read-only, non-destructive behavior.
5. Repeat the two setup units for Supplier. It receives a different client ID/secret and requests Supplier scope only.
6. Open an authorized workspace. Verified OAuth enables REST procurement actions. A verified, active matching connector also enables the MCP/Advisor tool catalog. Model-provider setup is separate.

A pending registration has a **Retry registration** action. Its receipt is saved before the upstream call; after a timeout, restart or lost response, retry recovers the same role credential rather than issuing another client. Backend signing-key rotation during a pending registration can prevent recovery and requires administrator reconciliation; keep the original key available until pending receipts are resolved. Organization-code conflicts and revoked registrations require administrator reconciliation, rather than automatic replacement.

## Add, update and delete

- **Add OAuth2:** choose **Add OAuth2 Client**, then select **Use existing client** to enter issued credentials or **Register with Negotiator** to provision a client for the selected scope. Manual setup does not require the automatic-registration token. One OAuth2 unit per role/environment is permitted.
- **Edit OAuth2 Client:** edit its approved API origin and client ID, or replace the secret. Leaving the secret blank retains it only for the unchanged client ID. Saving resets OAuth2 verification and the linked connector's discovery/activation; retest both before using MCP.
- **Delete OAuth2 Client:** confirm deletion on the Settings page. Companion clears its stored secret and removes the matching MCP Connector. Only redacted audit metadata and private registration receipts are retained, so re-adding can recover the original registered client. Deleted configurations are hidden from settings responses and cannot be re-enabled through stale actions. Upstream OAuth client revocation remains a separate backend operator action; the confirmation explains that distinction.
- **MCP Connectors:** add or update a connector using its matching verified OAuth2 registration. Updating clears previous discovery and activation. Deleting removes only that connector; the role's OAuth2 Client can be used to add it again.
- After deletion, the organization/environment remains managed and cannot fall back to old credentials, even if every visible setup unit was removed. All changes require owner authorization and current versions. The versioned internal RPC implementation is not executable by clients or by the service role directly.

## Lifecycle and compatibility

- Database uniqueness permits one OAuth unit and one MCP unit per organization, environment and role. Cross-role links, duplicate connectors, foreign unit IDs and stale versions are rejected. Parent OAuth versions are checked after network tests, so a concurrent disable or change cannot activate stale discovery.
- OAuth and MCP units are tested, disabled and re-enabled separately. Re-enabling requires another test. Disabling or failing OAuth invalidates only that role's connector. MCP discovery failure leaves verified OAuth available for REST. An already-running request may finish.
- Disabling an OAuth2 client blocks negotiation requests for its organization, role, and environment. Disabling an MCP connector blocks calls to that connector. Upstream client revocation remains a backend operator action on `oauth_clients.disabled_at` and immediately invalidates that client's token use there.
- Existing owner-only manual credential API routes and the earlier per-role store remain supported. Until an organization/environment has new units, existing explicit configuration continues to resolve. Once new units have been created, including after deletion, that organization/environment uses these units exclusively: missing, disabled, failed or unverified roles never fall back to earlier credentials.
- Tokens and adapters are cached by unit ID/version. Each incoming authorized workspace request reads current managed state. Role and organization are derived from authenticated workspace access, never from model arguments.
- Secrets are sealed with AES-256-GCM and authenticated context including organization, environment, role and unit ID. Retain old encryption keys until all relevant records have been re-sealed; losing a key makes existing ciphertext unreadable.
- Approved public HTTPS destinations are validated, private/local DNS results and redirects are rejected, and the internal Quick bridge is excluded. Every MCP result call rechecks tool annotations and the read allowlist. Explicit human form actions retain their REST validation and idempotency controls.

## Verification

`npm test` covers OAuth2/MCP add-update-delete flows after a gateway restart, secret retention/replacement, deleted-credential cleanup, cascaded role-specific deletion, re-add receipt recovery, protected Settings routes, registration receipt recovery, separate client credentials, identity mismatch, read-only discovery, two active role connectors, role-specific disablement, parent changes during discovery, cross-role links, stale versions, service-only database permissions, inherited workspace configuration and existing manual-route compatibility. SQL tests run on embedded PostgreSQL. `npm run build` checks TypeScript and the frontend; `npm run format:check` covers formatting.

After deployment, test one Buyer workspace and one Supplier workspace with isolated organizations. Verify their own result/documents, the shared draft agreement and explicit human decisions. Confirm that foreign organization records, private opposite-party documents and Advisor write calls remain denied. Connection tests themselves create no requisitions, quotes or decisions.
