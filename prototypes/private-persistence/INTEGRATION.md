# Proposed API and Companion integration

The connected UI/API integration is now implemented behind a deployment gate. See [the current setup, routes and rollout limits](../../docs/PRIVATE_PERSISTENCE.md). This document preserves the original proposal and standalone prototype endpoint contract. Shared encryption/service modules now live under `server/private-persistence/`, with compatibility exports here.

This is a proposal with an executable service/adapter, not a change to the live UI. Paths are intentionally prefixed `prototype`.

## HTTP contract

Every endpoint requires a server-verified Supabase session cookie and `X-Workspace: <database-workspace-uuid>`. The workspace selector is checked against live database membership; it is not an authorization claim. State-changing requests require the exact application Origin. No wildcard CORS or bearer demo identity is accepted. Responses use `Cache-Control: private, no-store`.

| Method and path                                     | Request                                                                               | Result                                                                                            |
| --------------------------------------------------- | ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `GET /api/prototype/persistence/private/:record`    | No body                                                                               | `{record: null}` when never created, or `{record: {state, revision, expires_at}}` and `ETag: "N"` |
| `PUT /api/prototype/persistence/private/:record`    | `If-Match: "N"`; `{state, retention_days?: 1..30}`                                    | `{revision, expires_at, deleted: false}`; 201 on creation, otherwise 200                          |
| `DELETE /api/prototype/persistence/private/:record` | `If-Match: "N"`; no body                                                              | `{revision, expires_at, deleted: true}`                                                           |
| `GET /api/prototype/persistence/team/:record`       | No body                                                                               | `{record: null}` or `{record: {note: {title, body}, revision, expires_at}}`                       |
| `PUT /api/prototype/persistence/team/:record`       | `If-Match: "N"`; `{confirm_share: true, note: {title, body}, retention_days?: 1..90}` | Revision metadata; author/manager checks apply on existing notes                                  |
| `DELETE /api/prototype/persistence/team/:record`    | `If-Match: "N"`; no body                                                              | Tombstone revision metadata; author/manager only                                                  |

Record identifiers are UUIDs. Record existence is scoped to the derived private user or the explicitly shared team slot. The same record UUID in another user, workspace or role does not address the original data. Use `"0"` only after a successful read returned `record: null`. Unknown input fields, including user/organization/role selectors, are rejected. A missing precondition returns 428; malformed input returns 400; authentication failure 401; unauthorized workspace access 404; unauthorized team edit 403; stale revision or changed workspace scope 409; expired/deleted record 410; payload/quota limit 413; unavailable database/key/decryption 503. Raw database messages and content are never reflected.

The private payload preserves `PrivateSpaceState` including case-specific Advisor threads, unsent chat/Advisor input, Buyer `create`, Supplier `quoteDrafts`, review notes/mandate/mode/case, selected case, decision key, agent, page and filters. `contracts.js` also accepts the current optional CreateInput/QuoteInput signatory, item and agreement fields. It rejects opposite-role commercial draft shapes. The total private JSON is capped at 256 KiB. There is no automatic truncation of live conversations; surface the limit instead of silently dropping messages.

Private content is never sent to the Advisor or another MCP server by the persistence service. Rehydrating stored case IDs is not authorization to fetch case details or documents. Load those through the existing authenticated, role-scoped procurement endpoints; handle a revoked/deleted case as unavailable and keep its unsent private draft private. Never cache signed document URLs, document bytes, credentials, Supabase sessions or provider tokens in `PrivateSpaceState`.

## Backend insertion point

The existing `server/app.js` authenticates with `getUser()`, registers organization/workspace management, resolves `req.workspaceMember`, and then applies the Negotiator connection requirement. In an eventual opt-in integration:

1. Construct the context vault from **separate** keys and create the persistence service.
2. Mount `registerPersistenceRoutes(app, service)` after authenticated `req.authClient`/`req.userId` are established and **before** any Negotiator credential lookup or connection-required middleware. Persistence is useful for personal and unconnected workspaces as well.
3. Let the persistence RPC resolve database scope itself. Do not authorize with `WORKSPACE_MEMBERSHIPS_JSON`, `req.body`, cached directory membership, or the service-role client used for integration credentials.
4. Raise the JSON body limit only on the persistence routes (768 KiB transport ceiling; 256 KiB plaintext state limit). Keep existing procurement route limits. Preserve the current Origin, cookie, no-store, rate and error protections. The standalone prototype has these protections separately; its loopback settings are not deployment settings.
5. Expose a server-derived capability flag only after verifying that the isolated database migration and keys are available. Disabled/unavailable persistence should never masquerade as a successful durable save.

No production imports, route registration or migration discovery have been changed here.

## Frontend lifecycle

The current `src/Entry.tsx` calls a synchronous in-memory store and passes `initialState`/`onSaveState` into `Workplace`. Network hydration cannot safely replace that synchronous read with an empty default. The proposal is:

1. After sign-in, create one private context client for an immutable **user ID + workspace ID + organization ID + market role + record ID** lifecycle. User/organization/role remain local cache identities; only workspace and record selectors go on the wire. Use one stable private snapshot UUID per workspace (the database supplies the user slot), and a new UUID only after explicit reset of a deleted/expired record.
2. On choosing a workspace, await `client.load()` before mounting `Workplace` or navigating to its remembered page. Mount the restored state only if the same user/workspace lifecycle is still active. `record: null` is the sole normal empty-initial-state case. A failed read must not trigger an empty save.
3. Keep current local edits in memory. Debounce saves and serialize them within a workspace; track `baseState`, `revision`, a local change generation and the latest pending snapshot. Acknowledging one save advances only its captured generation. Edits made during that request remain dirty and must be saved next against the returned revision. Display Loading, Saving, Saved, Unsaved or Conflict based on actual acknowledgements.
4. On 409, stop the save queue, reload, and call `reconcileContexts(baseState, localState, remoteState)`. Save a conflict-free result against `remote.revision`; otherwise show the conflicting fields and preserve both versions for an explicit choice. Never silently merge competing cost/mandate edits or conversation arrays. A scope-change 409 needs the attachment/rekey workflow, not a merge retry.
5. On switch, either await an acknowledged flush or surface the unsaved state before navigating. Dispose the old client, cancel its debounce and clear its in-memory objects. The provided client aborts requests and rejects late responses. A server may already have committed an aborted save; reload the original workspace to resolve that uncertainty.
6. On 401/403/404 or membership refresh removing a workspace, stop its queue and clear that workspace's in-memory context. Sign-out clears every context, pending timer and reference. Abort/dispose before changing identities; do not place a revoked draft in another workspace to preserve it. A shared-device sign-out must never leave the private draft visible.
7. Handle 410 as an explicit expired/deleted state. Do not retry the old record ID with revision zero. An explicit new draft can choose a fresh UUID. Never use `localStorage`, IndexedDB, a service-worker cache or the demo store as a fallback for live private content.

`client.js` implements HTTP load/save/delete, disposal and pure three-way reconciliation. Debounced autosave, hydration UI, generation tracking and the complete React lifecycle above are integration work. They are not claimed as already implemented.

Team notes require their own UI: identify the destination workspace and role, collect only the note title/body, and require an explicit Share action. A private snapshot must never be passed to the team endpoint. The first prototype deliberately has no arbitrary team-context import or share toggle.

## Before enabling real accounts

Prioritize frontend hydration/acknowledgement and revocation handling, then a Supabase staging run with real verified sessions and two database connections, followed by KMS/rotation, scheduled expiry, restore-time deletion enforcement and account-wide erasure/export. Add a coordinated workspace-attachment rekey path, authorized case/document resolution tests and redacted denial monitoring. Measure save size/latency, handle network-offline state explicitly, and retain the production feature gate until those behaviors are verified.
