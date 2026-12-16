# Sourcing, products and trading relationships

The primary navigation is **Sourcing**, with **New sourcing event** as the buyer creation action. **Products & specifications** is available in both market roles. Relationship navigation reads **Suppliers** for a buyer and **Customers** for a supplier. Existing `/app/requisitions` links redirect to Sourcing; the Negotiator API's requisition identifiers and endpoints remain unchanged.

## Implemented scope

| Module                    | Buyer                                                                                                                               | Supplier                                                                                                                                        |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Products & specifications | Own catalog, numbered draft revisions, explicit approval, withdrawal, side-by-side comparison                                       | Independent catalog and revision workflow; never inherits the buyer's private catalog                                                           |
| Trading relationships     | Owner invites a supplier by email; tracks delivery and invitation state                                                             | Owner accepts or declines using the invited verified email and an opposite-role organization workspace; can also initiate a customer invitation |
| Sourcing                  | Multiple product lines and selected active suppliers; fixed approved revision snapshots; repeat purchase; close/reopen with reasons | Shared customer events, frozen requirements and the supplier's linked negotiations                                                              |
| Negotiation               | Separate supplier session; private mandate; shared frozen specification and commercial brief                                        | Own quote and mandate; outcome review and re-negotiation                                                                                        |
| Documents                 | Existing private buyer brief and shared draft agreement per session                                                                 | Existing private supplier brief and shared draft agreement per session                                                                          |

This milestone manages generated documents by negotiation session. It does not upload arbitrary attachments, execute contracts, issue orders, perform payments, implement external CRM/SRM synchronization, or provide a complete engineering-change/PLM system. Amendment publication and supplier acknowledgements are reserved below; published event snapshots are deliberately immutable in this release. Repeat purchase creates another event and explicitly selects approved revisions, quantity and commercial requirements.

## Ownership and access

Apply the migrations in `supabase/migrations` to the Companion's Auth database. All records live in the private `worktime` schema, use RLS with no direct authenticated table grants, and are exposed by authenticated functions that derive identity with `auth.uid()`. A granted workspace member can manage its products and sourcing records. Trading invitations and acceptance require workspace management rights. This is separate from procurement approval segregation, which remains a future policy layer.

A trading link connects two organization workspaces with opposite market roles. Acceptance requires the invited, confirmed sign-in email and an organization workspace owned/managed by that actor. It grants no organization membership or workspace access. Pending invitations expire after 14 days and may be revoked. Either connected party can suspend an active relationship; establishing a new relationship then requires another invitation and acceptance. A suspended link prevents new event creation and negotiation starts; historical negotiations remain accessible through the Negotiator API's existing party authorization.

Suppliers can read sourcing events that select an accepted relationship with their organization from any Supplier workspace they can open in that organization. Each event shows the buyer's frozen requirements and the sessions linked to that organization's selected relationships, including successors. Shared events remain available after a relationship is suspended. Staging and production share the event and session index when they use the same Companion database. Opening a negotiation requires the organization's verified Supplier OAuth2 client in the active environment. Both environments access the same organization and role's negotiations when they use the shared Negotiator database. See [organization-scoped connections](ORGANIZATION_INTEGRATIONS.md).

Personal workspaces support product drafting. Events and trading invitations require an organization workspace. Legacy environment-only memberships can continue existing Negotiator operations, but the new modules require managed workspace IDs. Organization/workspace creation and integration setup are documented in `ACTIVATION.md`.

Product revisions are numbered per product and capture their creation reason and actor. Approval records its actor and time. Approved content cannot be edited through the exposed functions. Withdrawal prevents use in new sourcing events; existing event snapshots stay unchanged. Multiple approved revisions may coexist, allowing distinct qualified applications. Date effectivity, new-item versus revision policy and formal engineering approvals are future configuration requirements.

## API and integration boundaries

- `GET /api/procurement` returns the workspace's catalog and relationships, plus its owned or shared events and visible sessions.
- `POST /api/procurement/commands`: validated typed product, relationship and event actions.
- `POST /api/sourcing-events/:id/negotiations`: reserves a supplier session, calls the existing Negotiator create API with a separately supplied private mandate, and links its returned requisition ID.
- Existing quote, decision, document and MCP endpoints remain in place. Re-negotiation creates a successor record; either authorized party can link its successor to the event without receiving the other workspace's private records. Approved outcomes cannot be re-negotiated through the current backend decision endpoint; use a new event for a later purchase.

The Advisor and configurable MCP registry remain read-only. Module writes require explicit user actions. A supplier's own product catalog is not automatically asserted as compliant with the buyer's specification; supplier-product/requirement mapping and alternative-offer review are reserved.

## Operational decisions

Closing an event is an administrative closure, not upstream cancellation. It blocks new supplier sessions and linked re-negotiation attempts through the Companion; an already running upstream job may finish. The gateway does not invent an unsupported cancellation endpoint. Users supply a closure or reopening reason and retain the decision history.

The upstream create endpoint has no idempotency key contract. A UUID reservation prevents automatic duplicate starts. If creation or linkage is uncertain, the session is flagged for reconciliation, and automatic retries are rejected. Inspect the upstream organization records before linking or removing a reservation using an operator-controlled database operation. Do not delete a reservation merely because a response timed out. Decisions retain the upstream idempotency key contract. If a decision succeeds but successor linkage fails, the UI receives a linkage warning and the upstream result remains available in All negotiations.

Invitation email uses Resend only when `RESEND_API_KEY` and `RELATIONSHIP_EMAIL_FROM` are configured server-side. The sender must be verified with the provider; `APP_ORIGIN` supplies the fixed return URL. No email credentials enter the browser. Delivery state is displayed as unsent, sent or failed, and acceptance is always verified independently of email delivery. There is no automatic re-send or delivery webhook in this milestone. No messages are sent by installing or testing the code. The demo uses local synthetic invitations across the sample organizations and never sends email.

## Validation

`npm test` runs gateway, domain and PostgreSQL policy tests, including the original workspace SQL suite, using PGlite. `npm run build` checks TypeScript and production bundling. `npm run format:check` validates formatting. SQL fixtures are transactional and roll back.

Before live activation, apply the migration to staging, configure the optional email provider, and provision both organizations' Negotiator credentials so their organization IDs agree with the managed workspace organization IDs. Perform a two-account test with distinct verified emails. A synthetic demo is not proof of production mail delivery or backend execution.

## Reserved follow-ups

- Published requirement amendments with supplier acknowledgement and a new requirement baseline per session.
- Supplier catalog item mapping to buyer requirements, qualification and explicit alternative proposals.
- Distributed email outbox, provider delivery callbacks, safe resend and invitation audit exports.
- Attachment scanning, immutable document content hashes, retention and full negotiation transcript ingestion.
- Formal approval roles, revision effectivity, supplier onboarding/compliance and ERP/SRM/CRM connectors.
