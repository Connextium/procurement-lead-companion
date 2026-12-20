# Work Companion activation

Set production gateway values in the Work Companion project's server environment on Vercel.

## Supabase CLI

The [local Supabase configuration](../supabase/config.toml) lives in the Companion checkout. Link it to [procurement-worktime-auth](https://supabase.com/dashboard/project/ebnhmsolbkazixvxggtm) from the `procurement-lead-companion` directory.

```sh
supabase link --project-ref ebnhmsolbkazixvxggtm
```

Apply the workspace migration to that Auth project before deploying the gateway release.

```sh
supabase db push
```

The migration creates the private workspace schema and the authenticated functions used by the Companion. It is tracked under `supabase/migrations` in this checkout.

Run `supabase/tests/workspaces.sql` with `psql` against a migrated local test database to check ownership, grants, and workspace conversion. The script rolls back its fixtures.

## Google email sign-in

The gateway implements Supabase Auth with Google OAuth and a PKCE callback. Create a Web application OAuth client in Google Auth Platform. Add `https://worktime.procurement-lead.ca` as an authorized JavaScript origin and the callback shown in the Supabase Google provider settings as an authorized redirect URI. Save the Google client ID and secret in those provider settings. Add `https://worktime.procurement-lead.ca/api/auth/callback` to the Supabase redirect allowlist.

Set:

| Variable                   | Production value                           |
| -------------------------- | ------------------------------------------ |
| `APP_ORIGIN`               | `https://worktime.procurement-lead.ca`     |
| `SUPABASE_URL`             | `https://ebnhmsolbkazixvxggtm.supabase.co` |
| `SUPABASE_PUBLISHABLE_KEY` | The Auth project's publishable key         |
| `VITE_SAMPLE_MODE`         | `false`                                    |

Store the Google client secret in the Supabase provider settings. After signing in, users can create personal workspaces and organizations. Organization creation now requires a globally unique organization code (for example a stock-code format) in addition to the name. Users request organization access by ID. Owners approve membership and may grant selected workspaces in the same action. The authorization rules and user flows are in [Organizations and workspaces](ROLE_SPACES.md).

For existing server-managed assignments, the `WORKSPACE_MEMBERSHIPS_JSON` compatibility setting accepts a map keyed by verified Supabase user UUID.

```json
{
  "REPLACE-WITH-VERIFIED-USER-UUID": [
    {
      "key": "acme-buyer",
      "org_id": "acme",
      "scope": "buyer",
      "name": "Acme Electronics"
    }
  ]
}
```

## Organization integration

Set `NEGOTIATOR_API_ORIGIN` to the deployed Negotiation API origin. Provision an OAuth client for the organization's ID and the workspace's role using the existing backend provisioning process. Store its credentials in `WORKSPACE_INTEGRATIONS_JSON`, keyed by the Workspace ID shown in the Companion. Existing server-managed assignments continue to use their membership key.

```json
{
  "WORKSPACE-ID": { "client_id": "SERVER-ONLY", "client_secret": "SERVER-ONLY" }
}
```

The gateway requests short-lived bearer tokens and checks role scope. Result reads also verify the returned buyer/supplier ID. Verify a buyer and supplier account against a non-production requisition before enabling real submissions. Check that the existing Quick bridge is running and that both principals can retrieve their own brief and the shared draft agreement.

## Advisor model

For Google Gemini, set `ADVISOR_PROVIDER=gemini`, a server-only `GEMINI_API_KEY`, and optionally `GEMINI_MODEL` (defaults to `gemini-4-hydrogen`). The gateway uses Google's fixed OpenAI-compatible endpoint and does not use the existing `ADVISOR_API_*` or `ADVISOR_MODEL` settings in Gemini mode. All agent profiles share the selected provider connection. See the [Gemini setup and document-review guide](GEMINI_SETUP.md) for Vercel configuration, registry JSON and verification.

For the existing provider, leave `ADVISOR_PROVIDER` unset or use `openai-compatible`.

Set `ADVISOR_API_ORIGIN` to an HTTPS OpenAI-compatible API base such as `https://api.openai.com/v1`, `ADVISOR_API_KEY` to a server-only key and `ADVISOR_MODEL` to an available tool-calling model. The model must support Chat Completions function tools and `max_completion_tokens`. The user question, authorized tool results and requested document excerpts may be sent to that provider. Agree the provider, residency, retention and commercial data policy before connecting confidential procurement records.

This first implementation does not silently choose a paid model. If the model is unconfigured, chat returns a clear setup response and forms remain separate. Additional MCP agents use the [registry contract](AGENT_REGISTRY.md).

## Hosting and launch verification

Vercel serves the frontend and the Node gateway under the same HTTPS origin. Redeploy after setting the production variables, then visit the configured `APP_ORIGIN` so the browser sends the sign-in cookie to the OAuth callback.

Validate Google login, logout and re-login; expired and revoked sessions; unauthorized users; separate buyer and supplier access; real result/document reads; explicit review actions and idempotent decision retries. Use an isolated test case and monitor the existing Quick bridge. Keep billing unavailable until the reserved ledger and Stripe work is complete.

Primary implementation references:

- [Supabase Google login](https://supabase.com/docs/guides/auth/social-sign-in/auth-google)
- [Supabase server-side clients](https://supabase.com/docs/guides/auth/server-side/creating-a-client)
- [Model Context Protocol TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk)

## Workspace and private-space access

One verified identity can have both Buyer and Supplier workspaces for the same organization. Each role uses its own credential scope. The UI restores each private space independently during the browser session. See [Organizations and workspaces](ROLE_SPACES.md).

## Procurement modules and trading invitations

Apply `20261213000100_procurement_modules.sql` after the workspace migration. The implementation and boundaries are in [Procurement modules](PROCUREMENT_MODULES.md). Run `npm test` to exercise both SQL policy suites against PostgreSQL before applying to staging.

To enable invitation email, configure `RESEND_API_KEY` and a verified `RELATIONSHIP_EMAIL_FROM` on the server. Without them, invitations are saved and clearly marked **Email not sent**. Confirm `APP_ORIGIN` is the deployed application origin. Verify invitation delivery and acceptance with separate Buyer and Supplier accounts before enabling it for customers.

## Organization-owned OAuth2 and MCP settings

Owners configure **two OAuth2 registrations and two MCP connectors** in **Settings** in the left navigation, or **Your organizations → Settings**. Apply the backend registration migration and deploy the backend first. Apply the Companion Auth migrations in the order listed in [Organization connections](ORGANIZATION_INTEGRATIONS.md). Configure the integration store, encryption key and matching server-only registration tokens on both services.

## Private drafts and conversations

The [private persistence integration](PRIVATE_PERSISTENCE.md) connects the UI to encrypted private snapshots behind `PRIVATE_PERSISTENCE_ENABLED`. Apply both `20261219000100_private_persistence.sql` and `20261219000200_private_workspace_heads.sql` to the Companion Auth database, provision a separate server key ring with `PRIVATE_PERSISTENCE_KEYS_JSON`/`PRIVATE_PERSISTENCE_ACTIVE_KEY`, and validate the staging workflow before setting the flag to `true` and redeploying. It does not require Negotiator OAuth setup to save private work. Merging code alone does not apply migrations or activate live persistence.
