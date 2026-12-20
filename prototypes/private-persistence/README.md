# Work Companion private persistence prototype

Design and executable prototype for [issue #2](https://github.com/Connextium/procurement-lead-companion/issues/2). Reviewed against Companion `main` at `df391de4f66c2e66337aa42a3e5b54708b3546cb` on December 17, 2026.

PR #10 originally kept all changes isolated in this directory. The subsequent [gated UI integration](../../docs/PRIVATE_PERSISTENCE.md) promotes its shared service/encryption core, adds normal migrations and connects the React entry point. Compatibility exports retain the standalone prototype and its tests. The standalone server remains local/staging-only; no production data, credentials or services are used by its tests.

## Data boundaries

| Record/compartment                        | Contents                                                                                                 | Readers                                                   | Writers                                          | Default / maximum retention                             |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- | ------------------------------------------------ | ------------------------------------------------------- |
| Private personal context                  | General chat, case Advisor threads, unsent messages, review notes, selected case, navigation and filters | The author with current workspace access                  | Same author                                      | 30 / 30 days after the last save                        |
| Private commercial compartment            | Buyer requisition draft **or** Supplier quotation drafts, private mandates and limits                    | Same author in that workspace and market role             | Same author; opposite-role draft shapes rejected | Same atomic revision and expiry as personal context     |
| Explicit team note                        | A deliberately entered title and body                                                                    | Current grantees and manager of that exact workspace/role | Note author or workspace manager                 | 90 / 90 days after the last save                        |
| Negotiator business records and documents | Requisitions, published quotes, private briefs, agreements and document bytes                            | Existing gateway/Negotiator policies                      | Existing procurement APIs                        | Existing business-record policy; outside this prototype |

Organization owners can administer workspaces and team notes. They receive no override for another user's private contexts. Two workspaces in the same organization and role still have separate private persistence records. An organization catalogue membership alone is insufficient: nonowners need both live organization membership and a workspace grant.

Conversation text and review notes may themselves mention commercial facts; they remain encrypted and user-private. Splitting structured commercial fields is an additional compartment, not automatic information classification. No snapshot-to-team promotion, private document upload, embedding, analytics export, MCP access or LLM forwarding is implemented. Explicit team sharing does not share anything with the opposite commercial party. Buyer/Supplier exchanges continue through authorized procurement actions.

## Implementation

`migrations/20261217000100_private_persistence.sql` creates an unexposed `wc_persistence` schema. RLS is enabled, with no direct application table grants or permissive policies. Narrow `SECURITY DEFINER` RPCs use an empty search path, derive the actor from `auth.uid()`, and recheck existing `worktime` membership on **every** operation. Public/anonymous execution is revoked; only the expiry RPC is granted to `service_role`.

The browser supplies a workspace UUID and record UUID as selectors. It supplies no actor, tenant, owner or role authority. Legacy environment-only memberships and synthetic demo identities do not create database authorization. Scope comes from the existing workspace tables. Workspace, organization, membership and grant locks keep scope changes/revocation serialized with an operation. A request whose authorization completed before revocation can finish; later requests are denied. Revocation cannot retract plaintext already delivered to a browser.

`vault.js` uses envelope encryption: a fresh random 256-bit data key per compartment, AES-256-GCM payload encryption, and AES-256-GCM wrapping of that data key under a separate context key. Both layers use authenticated additional data binding namespace, organization, workspace, Buyer/Supplier role, private owner, record ID, visibility, revision and compartment. Nonces are random 96-bit values and tags are fixed at 128 bits. Swapping ciphertext between these scopes fails authentication. Personal and commercial envelopes commit together in one database transaction.

The server is a trusted decryptor; this is server-side encryption, not end-to-end encryption. Database contents expose identifiers, role, visibility, revision, sizes and timing. KEKs stay outside the database and browser. For this prototype they are provided via isolated server environment variables, separate from integration credential keys. The key ring can read old keys and write the active key. Production needs a managed KMS, access control, recovery and an explicit rotation job; never discard an old key while its envelopes or recoverable backups are needed. A rotation job should read/decrypt and save with the current revision, producing new AAD and fresh envelopes.

The authenticated RPCs accept ciphertext, not plaintext. Authorized callers could deliberately corrupt records they can already edit by bypassing the HTTP payload validator. They still cannot select another user's private owner slot or bypass membership; authentication failure returns a generic error. Restricting all mutation RPCs to a dedicated gateway database role is a further deployment option.

## Revision, retention and deletion behavior

Reads return a revision and an ETag. Saves/deletes require `If-Match: "N"`; `"0"` creates a new record. SQL serializes writers and compares the revision before mutation. A stale writer receives 409 without overwriting the winner. A lost HTTP response is treated as uncertain: reload and compare before retrying; there is no blind retry or last-writer-wins behavior.

`client.js` supplies a browser-compatible private-context adapter and three-way reconciliation. Independent fields can merge. Competing field edits, delete-versus-edit changes and message-array edits return explicit conflict paths while retaining the caller's original local and remote objects. A resolved state must be saved against the newly loaded revision; another intervening save can still conflict. The adapter aborts outstanding requests and rejects late responses on disposal.

Expired records are unreadable and cannot be saved even before maintenance runs. Delete immediately removes both ciphertext envelopes and their wrapped keys from the live row. A metadata-only tombstone retains the advanced revision so stale clients cannot resurrect the record. The prototype caps each private owner/workspace slot and team/workspace slot at 100 records, including tombstones; normal integration uses one stable private snapshot ID. A new record ID is required after expiry/deletion.

`wc_persistence_expire()` wipes up to 1,000 expired records per call and removes audit events older than 90 days. Run repeatedly until it returns zero, using a separate maintenance identity. A production scheduler is deliberately not configured. Audit events contain only actor/workspace/record IDs, operation, visibility, revision and time; no content, credentials, email or raw exceptions. The audit covers successful reads/mutations and expiry; denial monitoring would be a separate redacted gateway event stream. Tombstones remain until account/workspace cleanup. Private rows cascade when their user is deleted; retained team authorship/audit actor IDs become null. Existing ownership references elsewhere in `worktime` must be resolved by an account-deletion workflow first.

Live-row deletion does not purge backups, WAL, replicas, exports or a user's downloaded copies. Backup expiry and restore-time reapplication of deletion/expiry records must be defined before real data is enabled. This prototype makes no backup erasure or per-user cryptographic erasure claim.

A personal workspace attached to an organization has a different encryption scope. Existing snapshots fail closed with 409 until an authorized scope migration reencrypts them. There is no automatic transfer of private content to organization readers. Coordinate attachment/rekeying in the eventual integration, before changing the workspace scope.

## Run the executable tests

From the repository root, with the existing locked dependencies installed:

```sh
npm ci
node --experimental-strip-types --test --test-concurrency=1 prototypes/private-persistence/tests/*.test.js
```

The suite applies **all nine existing migrations plus this prototype migration** to PGlite's actual PostgreSQL engine. It uses synthetic users and no network calls. It exercises encrypted round trips across service recreation and file-backed database reopening, anonymous/direct-table denial, cross-user/organization/workspace/role isolation, team opt-in and editing, forged scopes, ciphertext transplantation, missing revisions, conflict reconciliation, stale writes, membership revocation, expiry, deletion, redacted audits, account removal, rollback and HTTP protections.

Recorded validation on December 17, 2026:

| Check                                            | Result                                 |
| ------------------------------------------------ | -------------------------------------- |
| Prototype database, API, crypto and client suite | 24 passed, 0 failed, 0 skipped         |
| Existing application suite (`npm test`)          | 69 passed, 0 failed, 0 skipped         |
| Existing application build (`npm run build`)     | Passed TypeScript check and Vite build |
| Existing formatting and prototype formatting     | Passed                                 |

The build emitted the existing Lucide `use client` bundling notices; it completed successfully.

The competing-save test verifies atomic CAS using queued transactions in PGlite. Separate PostgreSQL connections, lock contention/deadlocks, Supabase PostgREST/JWT behavior and actual OAuth cookie refresh still require staging validation. The tests' injected auth factory is not a live authentication mechanism.

## Run against an isolated Supabase project

1. Create a disposable local/staging Supabase project and apply the repository's existing migrations, then this directory's migration **explicitly**. Do not move it into `supabase/migrations` or run it against the production project.
2. Use this directory's `.env.example` to create an ignored local env file such as `.env.persistence-prototype`. Set the dedicated `PERSISTENCE_SUPABASE_*` values and a fresh 32-byte base64 key. Do not reuse production or `INTEGRATION_ENCRYPTION_KEY` credentials.
3. Start the loopback-only server:

```sh
node --env-file=.env.persistence-prototype prototypes/private-persistence/index.js
```

The standalone app has persistence endpoints only. Use a verified session issued by the same isolated Supabase project, for example an existing local Companion sign-in on the same hostname; do not paste auth tokens into chat or commit them. The server checks `getUser()` and SQL checks `auth.uid()` independently. Simulated sign-in never supplies an account. The app refuses disabled/production configuration and listens only on `127.0.0.1`. It does not automatically start a Supabase instance, deploy anything, issue OAuth credentials or change redirect configuration.

For disposal, `rollback.sql` removes only prototype functions and the prototype schema, including its test content. Apply it only to the disposable database. It is tested to preserve existing workspace functionality.

## Next integration work

See [INTEGRATION.md](INTEGRATION.md) for API details, the exact gateway mount point and the frontend lifecycle proposal. Complete async hydration/save status, account-wide erase/export, document authorization checks, workspace attachment rekeying, maintenance scheduling, key custody and a multi-connection staging run before considering real-account rollout. Issue #2 remains a rollout milestone.

Implementation references: [Supabase database functions](https://supabase.com/docs/guides/database/functions), [Supabase RLS](https://supabase.com/docs/guides/database/postgres/row-level-security), and [Node.js authenticated encryption](https://nodejs.org/download/release/v24.22.2/docs/api/crypto.html). These describe mechanisms; they do not establish that this prototype is production-ready.
