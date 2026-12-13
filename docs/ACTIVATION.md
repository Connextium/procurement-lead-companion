# Work Companion activation

Set production gateway values in the Work Companion project's server environment on Vercel.

## Supabase CLI

The [local Supabase configuration](../supabase/config.toml) lives in the Companion checkout. Link it to [procurement-worktime-auth](https://supabase.com/dashboard/project/ebnhmsolbkazixvxggtm) from the `procurement-lead-companion` directory.

```sh
supabase link --project-ref ebnhmsolbkazixvxggtm
```

## Google email sign-in

The gateway implements Supabase Auth with Google OAuth and a PKCE callback. Create a Web application OAuth client in Google Auth Platform. Add `https://worktime.procurement-lead.ca` as an authorized JavaScript origin and the callback shown in the Supabase Google provider settings as an authorized redirect URI. Save the Google client ID and secret in those provider settings. Add `https://worktime.procurement-lead.ca/api/auth/callback` to the Supabase redirect allowlist.

Set:

| Variable                   | Production value                           |
| -------------------------- | ------------------------------------------ |
| `APP_ORIGIN`               | `https://worktime.procurement-lead.ca`     |
| `SUPABASE_URL`             | `https://ebnhmsolbkazixvxggtm.supabase.co` |
| `SUPABASE_PUBLISHABLE_KEY` | The Auth project's publishable key         |
| `VITE_SAMPLE_MODE`         | `false`                                    |

The Google client secret belongs in Supabase provider settings. A successful Google login establishes identity only; it does not grant organization access. Register the verified Supabase user UUID in the explicit membership map. Do not grant roles by an unverified email suffix or a user-editable organization claim.

Example non-secret policy:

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

Store this as `WORKSPACE_MEMBERSHIPS_JSON`. For team administration, replace the environment allowlist with a durable membership repository and retain the same authorization boundary.

## Organization integration

Set `NEGOTIATOR_API_ORIGIN` to the deployed Negotiation API origin. Provision one OAuth integration credential per organization and role using the existing backend's provisioning process. Save credentials under the same membership key in `WORKSPACE_INTEGRATIONS_JSON`:

```json
{
  "acme-buyer": { "client_id": "SERVER-ONLY", "client_secret": "SERVER-ONLY" }
}
```

The gateway requests short-lived bearer tokens and checks role scope. Result reads also verify the returned buyer/supplier ID. Verify a buyer and supplier account against a non-production requisition before enabling real submissions. Check that the existing Quick bridge is running and that both principals can retrieve their own brief and the shared draft agreement.

## Advisor model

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

One verified identity can have both Buyer and Supplier membership contexts for the same organization. Use a stable `workspace_id` on those contexts and separate credential keys for each OAuth scope. The UI restores each private space independently. The full model and configuration example are in [ROLE_SPACES.md](ROLE_SPACES.md). Durable live context storage remains a production requirement.
