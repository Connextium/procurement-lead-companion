# Connected private workspace persistence

The React interface now connects the merged PR #10 persistence prototype to the authenticated Work Companion gateway. This is an opt-in integration; merging the code does not enable storage for live users or apply database migrations.

## Buyer and Supplier case

This illustrative case follows the private draft persistence connected in [PR #12](https://github.com/Connextium/procurement-lead-companion/pull/12). It assumes the feature is enabled and ready. The sourcing event concerns **1,000 PCB-5410 units**.

![Separate Buyer and Supplier privacy boundaries, showing authorization, encryption, encrypted storage, save acknowledgement and restoration after refresh](diagrams/Work_Companion_Buyer_Supplier_Draft_Persistence.svg)

Open or download the diagram: [SVG](diagrams/Work_Companion_Buyer_Supplier_Draft_Persistence.svg) | [PDF](diagrams/Work_Companion_Buyer_Supplier_Draft_Persistence.pdf).

The two lanes are logical privacy boundaries. They use the same Work Companion backend, server key ring and database tables. Each private context is bound to its signed-in user, organization, database workspace and Buyer/Supplier role.

### Example drafts

| Perspective | Private draft in this case                                                                                                                                                    |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Buyer       | A sourcing-event title, requirements, quantity of 1,000 units, selected suppliers, an opening request and a confidential `buyer_mandate` with a ceiling of **C$10 per unit**. |
| Supplier    | A `supplier_opening_quote` of **C$9.80 per unit**, delivery terms, a confidential `supplier_mandate` with a minimum of **C$8.80 per unit**, and an optional signatory.        |

The snapshot also retains supported conversations, unsent messages, review notes and the active procurement editor. Product/specification edits and unfinished relationship invitation forms can be part of that editor state. Only the active module editor is included.

Generated Briefs and Draft Agreements continue through the existing document APIs. Private snapshots retain associated review inputs and selection context; document file bytes and document URLs are excluded.

### Save: encrypt and acknowledge

1. The UI collects the current workspace state. After approximately 900 ms without another edit, the save queue sends the snapshot over HTTPS; it waits for active model/procurement operations and serializes writes.
2. The backend verifies the signed-in database session and live workspace membership. It derives the user, organization and role from that verified context.
3. The backend splits the snapshot into two sections: **personal/UI context** (conversations, unsent inputs, review notes and interface state) and **commercial context** (Buyer creation inputs, Supplier quote drafts, mandates and the procurement editor). Both sections are private and encrypted.
4. Each section receives a fresh random 32-byte data-encryption key. AES-256-GCM encrypts the section, and the server key ring protects its data key. Buyer and Supplier persistence share the deployment's server key ring; their payload data keys are generated independently. Encryption binds the environment namespace, user, organization, workspace, role, record, revision and section.
5. Authorized database functions atomically save the encrypted sections and wrapped data keys with a revision check. `wc_persistence.records` holds the encrypted record, `wc_persistence.ui_heads` locates the user's current snapshot, and `wc_persistence.audit` records redacted operation metadata. The UI displays **Saved privately** after acknowledgement.

The database stores ciphertext for the C$10 Buyer ceiling and C$8.80 Supplier minimum. User/workspace identifiers, organization, role, revision and expiry remain database metadata. The server key ring stays in Vercel's server-only environment settings; database persistence functions receive encrypted envelopes and wrapped data keys.

### Refresh: restore the authorized context

After **Saved privately** appears, and while the snapshot remains active:

1. With a verified sign-in session, select the same workspace and perspective. The backend rechecks live membership and resolves that user's current snapshot.
2. The backend uses the matching server key to unwrap the data keys, decrypts both sections with their context bindings, and validates the restored state.
3. The UI hydrates the snapshot before opening its editors. The Buyer sees the C$10 ceiling in their draft; the Supplier sees their C$9.80 quote and C$8.80 minimum in their own context.

Switching workspace or perspective first flushes pending changes, then loads the selected context. Failed or unacknowledged saves remain visible as unsaved work; a refresh does not turn them into a durable save.

The backend is a trusted decryptor. Saving a draft does not submit a sourcing event, send a quote, share internal limits or automatically forward the saved snapshot to an LLM/MCP service. Submitted business records continue through their existing authorized APIs.

## User-visible behavior

When enabled and ready, choosing a workspace loads the signed-in user's current encrypted snapshot before mounting its editors. A failed read cannot start an empty save. The snapshot restores conversations, case-specific Advisor threads, unsent messages, Buyer requisition drafts, Supplier quote drafts, review notes/mandates, the active procurement editor, agent, navigation and filters. Procurement editor drafts include sourcing-event fields/lines, product edits and relationship invitations. Selecting a saved event/product ID only selects a currently authorized resource; business records are read afresh through the existing procurement API.

The original site surfaces, typography, buttons and modal style are retained. A compact status bar reports **Saved privately**, **Saving privately…**, **Unsaved private changes** or a reconciliation state. Updates debounce for 900 ms and run serially. An acknowledgement covers only the generation sent; edits made during a save remain dirty and are saved next. Autosave waits for an active model/procurement operation to finish. Business submission controls pause during a persistence write/reconciliation so a restored merge cannot discard an in-flight operation's result.

Switching workspace/role, choosing Your workspaces and navigation outside the workplace first flush pending private changes. Failed saves offer an explicit choice to stay or discard the unsaved browser version before leaving. A browser refresh/close with unsaved changes uses the native leave-page warning; no unacknowledged unload request is presented as a durable save. Offline/network failures remain visible; reconnect/retry reads the current server revision before attempting another write, including when a previous response was lost after commit.

Independent fields can merge after a revision conflict. Competing commercial fields and conversation arrays require explicit choices showing the local and saved values. The original values remain in memory until resolved or explicitly discarded. If the saved revision changes again, choices are requested again. Large/invalid snapshots stay unsaved with a visible limit error; live conversations are never silently truncated to fit storage.

**Clear private work** confirms the exact workspace/role effect, deletes its encrypted saved payload and creates a fresh current record ID. The new record remains discoverable after refresh or on another device. Old writers cannot resurrect the deleted record. Expired/deleted contexts require an explicit new context. Submitted sourcing records, quotes, decisions and generated documents are not deleted by this action.

Sign-out disposes pending requests and clears decrypted context before the server logout response. An unsuccessful server logout is reported with a retry action. Private persistence denials (401/403/404) clear the displayed private context. Membership refresh on focus/every minute removes unavailable workspaces. User, database workspace key, organization and Buyer/Supplier role bind each client lifecycle; disposed clients cannot apply late responses to another context.

With the feature disabled, connected users see **Session only** and retain the previous memory-only behavior. A tab opened in session mode is not silently replaced with a server snapshot when a background capability refresh changes; reload starts the saved context. Existing session-only drafts are not automatically imported. Demo accounts continue to use only synthetic browser storage and never call the private persistence API.

## Deployment setup

1. Apply both migrations to the **Companion Auth database**, after its existing workspace/procurement migrations:
   - `20261219000100_private_persistence.sql`
   - `20261219000200_private_workspace_heads.sql`
2. Provision a separate server key ring in the deployment environment. Each key is 32 random bytes encoded as base64. Keep a secure backup and retain old keys while records or recoverable backups require them. Do not reuse current or previous `INTEGRATION_ENCRYPTION_KEY` values.
3. Set the variables below on **work-companion**, then redeploy. The database connection is the existing authenticated `SUPABASE_URL`/publishable-key session connection. No persistence service-role key is used.

```dotenv
PRIVATE_PERSISTENCE_ENABLED=true
PRIVATE_PERSISTENCE_ACTIVE_KEY=context-v1
PRIVATE_PERSISTENCE_KEYS_JSON={"context-v1":"<separate-32-byte-base64-key>"}
```

Keep these server-only, without a `VITE_` prefix. Use isolated staging/production Supabase projects and environment-specific keys. The encryption namespace comes from the server's active integration environment. Pointing differently keyed/namespaced deployments at the same snapshot records will make those records unreadable; the UI blocks instead of replacing them.

The first migration also accepts the identical schema from a manually applied PR #10 prototype, preserving its records. The new UI does not automatically select arbitrary experimental prototype record IDs: its initial record ID is the database workspace UUID, then an authenticated head records explicit replacements. Existing prototype data needs an explicit migration/adoption plan if it must appear in the UI. Keep the original keys/namespace for any retained data.

The signed-in session reports `private_persistence.status`: `disabled`, `available`, or `unavailable`. **Available** requires valid configured keys and the versioned authenticated readiness RPC, not just an environment flag. Every subsequent context operation independently rechecks live database membership. Missing schema/keys, unknown encryption keys and failed decryption keep saved work closed. No browser disk, demo-store, empty-state or legacy credential fallback is used for an enabled private context.

Disable with `PRIVATE_PERSISTENCE_ENABLED=false` and redeploy. This preserves database snapshots; it does not erase them. The standalone prototype rollback now refuses to run when connected UI heads exist. Do not use a destructive prototype rollback on an integrated database.

## API and database

All routes use the existing verified Supabase session cookie, `X-Workspace` database UUID, same-origin mutation checks, per-process throttle and private/no-store responses. Only persistence JSON routes accept the larger 768 KiB transport limit; procurement keeps 64 KiB. Validated plaintext state is limited to 256 KiB. Body selectors for actor, tenant, role, ownership or team sharing are rejected.

| Route                                                 | Purpose                                                                                                             |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `GET /api/private-persistence/current`                | Resolve the caller's current record and decrypt its valid snapshot; explicit metadata for expired/deleted contexts. |
| `PUT /api/private-persistence/current/:record`        | Save `{state}` with `If-Match: "N"`; requires the current record ID and revision.                                   |
| `POST /api/private-persistence/current/:record/reset` | Clear and replace the current record with the acknowledged revision; no request body.                               |

The UI has no team-note endpoint. The separate loopback prototype retains its explicit team-note experiment; private snapshots cannot be promoted to shared notes by this UI.

| Private database object          | Purpose                                                                                                         |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `wc_persistence.records`         | Atomic, revisioned personal/commercial encrypted envelopes with expiry and deletion tombstones.                 |
| `wc_persistence.ui_heads`        | Current record pointer for the exact signed-in user and database workspace, bound to its organization and role. |
| `wc_persistence.audit`           | Redacted read/save/delete/expiry metadata; no draft, conversation, credential or document content.              |
| `wc_persistence_ui_*` RPCs       | Authenticated readiness, current discovery, scoped read/write and atomic reset.                                 |
| Existing context/read/write RPCs | Shared encryption/storage foundation used by both integrated and standalone adapters.                           |

Tables have RLS enabled with direct grants revoked. Narrow authenticated definer RPCs derive the actor from the verified database session and lock live workspace/membership scope. Environment-only membership JSON cannot grant private database access. Organization owners receive no override for another user's private snapshot. Commercial fields, including the active procurement editor, use their own envelope within the same atomic revision. Encryption remains server-side envelope encryption from PR #10; the server is a trusted decryptor, rather than an end-to-end encryption endpoint.

Saved context is never forwarded to an LLM or MCP service by persistence. Restoring a case ID is not permission to read its business record or documents. Those continue through the existing authorized API. Private state excludes tokens, sessions, credentials, document URLs/bytes and authoritative procurement resources.

## Verification and rollout limits

`npm test` now includes the original prototype suites, new authenticated gateway/database tests, queue/reconciliation tests and React UI tests. Tests cover hydration without empty writes, refresh/remount restoration, sourcing editor drafts, serial generations, lost acknowledgements, explicit conflicting-field choices, distinct Buyer/Supplier snapshots, large payloads, expiry/reset, deleted-record resurrection denial, revocation, cancellation and secret-free browser metadata. Existing sourcing, Settings, Gemini, document and procurement tests remain required. `npm run build` checks TypeScript and Vite; formatting includes the shared core and prototype wrappers.

These are local PostgreSQL/PGlite and simulated-session/browser tests, not evidence of a completed live Supabase rollout. Before enabling real accounts, complete a staging run with real verified sessions and two independent database connections; verify save latency/quota behavior, a second device, conflicting tabs, role switching, revoked access and sign-out. Managed KMS/rotation, scheduled expiry, backup deletion enforcement and account-wide export/erasure remain rollout work from the prototype.

Moving a workspace to another organization changes its encryption boundary. The current integration refuses old-scope contexts; it does not implement automatic attachment/rekey or silently copy private work. Plan that migration before attaching a workspace containing saved contexts. Only the active module editor is snapshotted; a catalogue of multiple independent unsent editors per page is a later extension.
