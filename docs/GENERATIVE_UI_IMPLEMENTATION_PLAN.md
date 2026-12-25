# Generative UI implementation plan

Status: proposed implementation; no application behavior is enabled by this document. Reviewed on December 25, 2026.

Add supplier comparisons, total-cost breakdowns and negotiation-round charts to Work Companion using its existing React/Vite frontend and Express gateway. The Advisor may request a view from a fixed catalogue; authorized server services supply its evidence and calculations. Human users retain the existing submission and review responsibilities. Begin with read-only views and synthetic fixtures, then enable connected data behind separate capability gates.

## 1. Review baseline and findings

The review used Work Companion `main` at [`3b205e9`](https://github.com/Connextium/procurement-lead-companion/tree/3b205e9054f829cfae9d48a45fa5869e4a6d739b) and a targeted dependency review of Negotiator API/MCP `main` at [`369d32e`](https://github.com/Connextium/Negotiator-API-MCP-ExternalSupport/tree/369d32eba29d1f997f7a62fb8988844d77b84a38). Findings below describe source code, not a verification of deployed configuration, production access or current database migrations. The initial source review inspected tests without exercising a deployed system; PR validation is reported separately.

| Area                | Verified in the reviewed source                                                                                                                                | Implementation consequence                                                                                                                       |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Stack               | React 19, TypeScript, Vite, Express, Zod and Supabase; no CopilotKit, AG-UI, A2UI or chart dependency in `package.json`                                        | Extend the current application; do not require a framework migration.                                                                            |
| Advisor             | `POST /api/advisor` accepts a question, optional requisition ID and agent ID; replies contain `text` and `tools_used`. Each call builds a fresh model context. | Add optional typed views and explicit event context. Persisted chat is not currently replayed as model memory.                                   |
| Tool boundary       | The registry permits approved platform read tools and allowlisted external MCP read tools. Advisor has three model iterations and six tool calls per question. | Keep mutation tools outside the catalogue; reuse bounded read orchestration.                                                                     |
| Requisition data    | `Requisition` has status, run identity, text `final_terms` and `rounds_used`; there is no typed quote-cost model or per-round series.                          | Add normalized evidence contracts. A round count cannot populate a round chart.                                                                  |
| Sourcing            | Events freeze product specifications, quantities and selected relationships; sessions link event, relationship and requisition, including successors.          | Compare sessions from one authorized event and compatible requirement baseline.                                                                  |
| Supplier projection | The latest supplier-event SQL filters relationships and linked sessions to the supplier organization and strips private product/revision IDs.                  | Preserve this projection in every new read, aggregate, chart and error response.                                                                 |
| Private persistence | Merged runtime code hydrates and saves encrypted, user-private snapshots with revision checks, role checks, retention and conflict handling.                   | Extend the implemented service rather than describing persistence as an unmerged prototype. Deployment readiness still needs staging validation. |
| Human decision      | The UI opens an explicit review dialog and sends an idempotency key. Upstream authorizes the party and checks decision state under a row lock.                 | Retain this flow and add exact-result binding before new view-linked approval controls go live.                                                  |
| Approval semantics  | One authorized party's recorded decision can set the global state to `AGREED` or `WALKED_AWAY`; dedicated approver roles and two-party signatures are absent.  | Do not label a result as a signed contract or claim dual approval. Formal approval segregation is a separate policy dependency.                  |
| Environments        | Existing procurement documentation says staging/production can share the event index and upstream dataset.                                                     | Environment labels alone are not data isolation; verify dataset provenance and staging setup.                                                    |

Open PRs were checked separately: [#14](https://github.com/Connextium/procurement-lead-companion/pull/14) is an unmerged, demo-only EDI proof; [#15](https://github.com/Connextium/procurement-lead-companion/pull/15) adds persistence documentation and diagrams. Neither is a prerequisite for these read-only views, and neither is counted as implemented in the reviewed `main` baseline.

### Evidence map

These paths exist at the pinned Work Companion baseline:

| Concern                                                                  | Source                                                                                                                                                                                                                                                                                                                                                    |
| ------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Runtime stack and validation commands                                    | [package.json](../package.json), [CI](../.github/workflows/ci.yml)                                                                                                                                                                                                                                                                                        |
| Authentication, workspace resolution, no-store responses and route order | [server/app.js](../server/app.js), [server/workspaces.js](../server/workspaces.js)                                                                                                                                                                                                                                                                        |
| Advisor response and model/tool bounds                                   | [server/advisor.js](../server/advisor.js), [server/advisor-config.js](../server/advisor-config.js), [server/agents.js](../server/agents.js)                                                                                                                                                                                                               |
| Live adapter and domain types                                            | [src/api.ts](../src/api.ts), [src/types.ts](../src/types.ts), [src/procurement.ts](../src/procurement.ts)                                                                                                                                                                                                                                                 |
| Sourcing selection and current review dialog                             | [src/modules/ProcurementModules.tsx](../src/modules/ProcurementModules.tsx), [src/App.tsx](../src/App.tsx), [src/NegotiationProgress.tsx](../src/NegotiationProgress.tsx)                                                                                                                                                                                 |
| Negotiator role and document checks                                      | [server/negotiator.js](../server/negotiator.js)                                                                                                                                                                                                                                                                                                           |
| Supplier event/session projection                                        | [20261215000300_organization_supplier_sourcing.sql](../supabase/migrations/20261215000300_organization_supplier_sourcing.sql)                                                                                                                                                                                                                             |
| Private schema, encryption binding and lifecycle                         | [shared/private-space-schema.js](../shared/private-space-schema.js), [server/private-persistence/service.js](../server/private-persistence/service.js), [server/private-persistence/vault.js](../server/private-persistence/vault.js), [src/private-persistence.ts](../src/private-persistence.ts), [docs/PRIVATE_PERSISTENCE.md](PRIVATE_PERSISTENCE.md) |
| Existing regression patterns                                             | [test/agents.test.js](../test/agents.test.js), [test/gemini-advisor.test.js](../test/gemini-advisor.test.js), [test/sourcing-ui.test.js](../test/sourcing-ui.test.js), [test/private-persistence-api.test.js](../test/private-persistence-api.test.js), [supabase/tests/procurement.sql](../supabase/tests/procurement.sql)                               |

The dependency review confirmed that the current upstream [result projection and decision operation](https://github.com/Connextium/Negotiator-API-MCP-ExternalSupport/blob/369d32eba29d1f997f7a62fb8988844d77b84a38/src/requisitions.js), [completion bridge](https://github.com/Connextium/Negotiator-API-MCP-ExternalSupport/blob/369d32eba29d1f997f7a62fb8988844d77b84a38/src/bridge.js) and [latest decision SQL](https://github.com/Connextium/Negotiator-API-MCP-ExternalSupport/blob/369d32eba29d1f997f7a62fb8988844d77b84a38/supabase/migrations/20261215000200_close_negotiation.sql) do not provide typed rounds, a structured cost result or an expected-result-revision decision contract.

## 2. Scope and architecture decision

Implement three reviewed React components and a server-owned discriminated union: `supplier_comparison`, `total_cost_breakdown`, and `negotiation_round_chart`. Reuse the current Advisor panel and place larger views in the sourcing-event or negotiation detail area. Users can also open each available view directly, without paying for a model call.

The model selects a read operation and eligible resource IDs. The gateway derives the actor, organization, role and environment, verifies event/session relationships, loads authorized evidence and constructs the view payload. The renderer never executes model-generated code, HTML, SQL, URLs or arbitrary component trees. Start with ordinary JSON responses; streaming is optional later.

| Option                            | Decision for this increment                                                                                                               |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Existing Express + React contract | Adopt. Fits the current adapter, authorization, provider support and tests.                                                               |
| CopilotKit / AG-UI                | Reassess if shared streaming state or a broader agent canvas becomes necessary; not required for three views.                             |
| A2UI                              | A future adapter can translate the same reviewed view contracts. Do not make protocol adoption a launch prerequisite.                     |
| MCP Apps / runtime app generation | Defer. Embedded apps would require additional host, sandbox, tool-permission and CSP decisions.                                           |
| Charts                            | Begin with small React/SVG bar and line renderers plus accessible data tables. No new chart package is required for these bounded series. |

Initial scope excludes automated awards, new supplier contact, contract execution, POs, EDI and payments. A recommended supplier is a private analysis result, not an award or a new state in the procurement workflow.

### Proposed request and review flow

```mermaid
sequenceDiagram
    participant H as Human
    participant U as React UI
    participant G as Companion gateway
    participant D as Companion database
    participant N as Negotiator API
    H->>U: Compare suppliers or inspect a result
    U->>G: Analysis request and X-Workspace
    G->>D: Verify member and visible event/session
    D-->>G: Authorized evidence and private scenario
    G->>N: Read authorized result or round data
    N-->>G: Role-filtered source revision
    G-->>U: Validated view, provenance and availability
    H->>U: Open human review
    U->>G: Prepare review of exact source revision
    G->>D: Save actor-bound review context
    G-->>U: Review summary and expiry
    H->>U: Explicitly confirm decision
    U->>G: Review ID and idempotency key
    G->>N: Decision with expected result revision
    N-->>G: Transactional receipt or conflict
    G-->>U: Confirmed outcome or refresh required
```

The review portion is proposed hardening, not a description of an existing review-context service.

## 3. Data and privacy contracts

### Authorization before analysis

Require a managed workspace for new event analysis. Legacy environment-only memberships keep their existing text/negotiation experience; they do not establish access to managed event analytics. Resolve the workspace with the authenticated database identity, not solely `WORKSPACE_MEMBERSHIPS_JSON` or a client-supplied role.

For every requested event, requisition, evidence revision, scenario and restored view reference:

1. Verify active workspace access and derive its organization/market role on the server.
2. Resolve event visibility using the existing procurement policy. Buyers can compare only their workspace's event sessions; suppliers receive only the supplier organization's visible sessions under the current shared-event policy.
3. Verify the requisition is linked to that visible event and relationship, then check the upstream party identity. Organization-wide upstream access alone does not authorize a join into another workspace's event.
4. For private scenario inputs, additionally require the current user's ownership. Organization management rights do not grant access to another user's private analysis.
5. Apply an explicit field allowlist before serialization, aggregation, model context or logs. An authorization failure fails the requested view; it must not leak hidden row counts or a silently changed ranking.

The same organization may hold both roles. Each request uses one role boundary; never union Buyer and Supplier permissions because a user can open both spaces.

### Proposed Companion API

| Route                                 | Behavior and boundary                                                                                                                                                                              |
| ------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/analysis/capabilities`      | Derive feature/data readiness for the managed workspace and role; no private figures.                                                                                                              |
| `POST /api/analysis/views`            | Strict union of the three view requests with context IDs and bounded selectors. Resolve identity and permitted fields server-side; perform no procurement mutation.                                |
| `POST /api/analysis/evidence/confirm` | Explicit human confirmation of a draft transcription against authorized source evidence; record actor, source revision and validation state. This is not supplier publication or outcome approval. |
| `POST /api/advisor`                   | Extend the existing strict body with a validated analysis context; return optional server-built views alongside the current text fields.                                                           |
| `POST /api/reviews`                   | Prepare an expiring, actor-bound review of the current official result; requires the review capability.                                                                                            |
| `POST /api/requisitions/:id/decision` | Keep the existing explicit decision route; add the bound review requirement for the new view-linked flow and forward an expected result revision when supported.                                   |

Register analysis after verified user and managed-workspace resolution, with its own authorization checks. Mount local evidence/cost reads before the current blanket `integration_pending` middleware so a manually confirmed local scenario does not require working Negotiator OAuth. Upstream-dependent result/round reads must check their integration capability explicitly and return an unavailable state without blocking local analysis. Preserve the current same-origin mutation checks and request limits; scenario persistence continues through the encrypted private-persistence routes.

| Information                                                   | Buyer view                                                         | Supplier view                                            |
| ------------------------------------------------------------- | ------------------------------------------------------------------ | -------------------------------------------------------- |
| Frozen shared requirements                                    | Authorized event                                                   | Authorized customer event                                |
| Published commercial offer terms                              | Authorized offers for that event                                   | Only its own offers and bilateral shared terms           |
| Cross-supplier ranking, competitors and counts                | Buyer workspace only                                               | Omitted, including tooltips, summaries and error details |
| Buyer ceiling, carrying assumptions and total-cost scenario   | Current owner's private Buyer analysis                             | Omitted                                                  |
| Supplier internal costs, margin floor or capacity assumptions | Omitted unless separately and explicitly published as shared terms | Current owner's private Supplier analysis                |
| Round offers                                                  | Only authorized bilateral shared fields                            | Only authorized bilateral shared fields                  |
| Private threshold/utility overlay                             | Own party and owner only                                           | Own party and owner only                                 |
| Private generated brief                                       | Buyer brief only                                                   | Supplier brief only                                      |

Do not infer private ceilings or margins from mandates. A threshold overlay requires an explicit, typed private input. The prior PCB-5410 limits are synthetic example values, never default limits for a connected case.

### Proposed contract inventory

Add shared Zod schemas in a proposed `shared/generative-ui.js` and analysis contracts in `shared/analysis.js`; TypeScript consumes inferred types rather than maintaining independent frontend/backend definitions.

| Contract          | Required content                                                                                                                                                                                                                                                                            |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AnalysisContext` | Event ID, optional linked requisition ID and scenario ID. Actor, organization, role, dataset/environment and workspace are server-derived.                                                                                                                                                  |
| `EvidenceRef`     | Source kind, source ID, immutable revision, event/baseline revision, observed timestamp, validation status and permitted visibility. Never a provider secret, private document URL or bearer capability.                                                                                    |
| `NormalizedOffer` | Event/relationship/requisition linkage, supplier identity, offer revision, requirement/line mapping, quantities/UOM, decimal unit price, currency, freight basis, Incoterm, lot size, lead time, payment terms, deviations, validity and provenance. Explicit nulls for unavailable fields. |
| `CostScenario`    | Owner-private assumption revision, demand/horizon, quantity basis, lot size, carrying-rate basis, safety stock, ordering cost, freight treatment, tax treatment and optional explicit FX evidence.                                                                                          |
| `RoundRecord`     | Requisition, attempt/run identity, round number, source event ID/revision, timestamp, offered-by party and typed shared terms. Private economics use a separate authorized projection.                                                                                                      |
| `AnalysisView`    | Schema version, allowlisted kind, server-derived context, evidence revisions, generated timestamp, availability, warnings and kind-specific validated data.                                                                                                                                 |
| `ReviewContext`   | Actor/workspace/organization/role, requisition and expected result revision, visible terms snapshot, scenario/evidence revisions, payload identity, expiry, decision type and execution receipt. Stored server-side.                                                                        |

Keep publication distinct from validation: a human-checked transcription of a quote is evidence for analysis, not a newly published supplier offer. Publication must originate from the authorized supplier or a separately approved bilateral publication flow. MVP supports confirmed manual transcription of authorized shared evidence and later upstream structured offers. Any model extraction remains a draft until a person verifies it against its source.

### Storage, restoration and request lifetime

- Store normalized shared evidence and publication/validation audit metadata in new private `worktime` tables, with authenticated RPCs, RLS and no direct authenticated table grants, following existing procurement storage. Exact migration filenames are assigned when implementation begins.
- Persist owner-private cost assumptions and view references through the existing encrypted snapshot service. Extend its commercial compartment; do not store authoritative shared quotes inside a user's private snapshot or publish private scenarios as event data.
- Introduce a version-2 snapshot reader and explicit v1-to-v2 migration, then a coordinated writer. Keep old snapshots readable, preserve user drafts and handle older clients with a visible upgrade conflict rather than silent overwrites. Extend `splitState`, restore parsing, bounded history and conflict tests together.
- Persist compact selectors, assumptions and evidence references, not full chart series, credentials, document bytes, approval authorizations or long-lived action tokens. The existing 256 KiB snapshot bound remains enforced. Expired/deleted source access prevents restoration even if the reference was saved earlier.
- Cache keys include actor, organization, workspace, market role, dataset/environment, event, requisition/attempt, scenario revision and source revisions. Private responses retain `private, no-store`; exclude them from browser disk caches and analytics telemetry. Demo storage remains synthetic and separately namespaced.
- Add an abortable analysis request scope that changes on event, requisition, role, workspace, account, source revision and scenario revision. `App.tsx` currently has workspace/member lifecycle protection; new event-level work must not rely on that epoch alone. Ignore late responses and clear view state on a context switch or revoked access.
- Pass the active event from `ProcurementModules` to the Advisor; it currently lives inside that module, while Advisor case context follows the selected requisition. Use distinct event and requisition thread keys. This increment does not add automatic model-history retrieval.

## 4. Supplier comparison

Place **Compare suppliers** on the Buyer sourcing-event detail. Display supplier, offer/attempt revision, specification match/deviations, normalized price, currency/UOM, lot size, lead time, payment terms, freight treatment, comparable total cost and evidence status. Allow sorting and choosing metrics; show why an offer is not comparable.

Rules:

- Join through authorized event sessions, never through an unrestricted organization-wide requisition list. Default to the latest eligible offer per supplier; expose earlier attempts explicitly rather than mixing them as different suppliers.
- Require a consistent requirement revision, demand/horizon, quantity and currency/UOM basis. Mark alternatives as deviations; do not imply qualification from product-name similarity or an LLM judgment.
- Mixed currency requires an explicit dated FX source and scenario revision. Without it, show separate currency groups and disable overall cost ranking. Unit conversions need explicit conversion factors; never infer unit-to-weight conversions.
- Missing price, freight or demand is unknown, not zero. A partial subtotal cannot win a complete-total ranking. Expired offers and incomplete/non-comparable rows remain visible with status but are excluded from the default ranking.
- A private **Review this negotiation** link opens the exact session's normal review flow. Sorting or selecting a supplier does not approve an outcome, close an event or notify a supplier.
- Supplier space presents **My offer history** for its own authorized sessions, using the same reviewed table primitives. It never receives the cross-supplier comparison DTO.

## 5. Total-cost breakdown

Place **Analyze total cost** beside an eligible offer/result. The Buyer edits private assumptions and sees a component bar chart, component table, total, comparison basis and a reconciliation row. Supplier space may show its own explicit cost scenario using a separate supplier-economics schema and calculator; until implemented, show authorized shared offer terms without a buyer-cost model or margin claim.

The initial Buyer calculation is a transparent annual steady-state scenario. Demand is uniform and the model assumes average cycle stock of half a lot. Lead time can inform an explicitly supplied safety-stock assumption, but is not itself a safety-stock calculation. Define:

- `D`: annual demand in the normalized unit.
- `p`: material unit price, excluding separately itemized freight/taxes.
- `Q`: replenishment lot quantity; `SS`: explicit safety-stock units.
- `v`: declared inventory valuation per unit; `i`: annual carrying rate.
- `K`: fixed cost per order; `F`: separately charged freight per shipment; `f`: separately charged freight per unit.
- `N = D / Q`: continuous annual order frequency for this analytical model.

| Component             | Annual formula                                                                  |
| --------------------- | ------------------------------------------------------------------------------- |
| Material              | `D * p`                                                                         |
| Cycle carrying        | `(Q / 2) * v * i`                                                               |
| Safety-stock carrying | `SS * v * i`                                                                    |
| Ordering              | `N * K`                                                                         |
| Transport             | `N * F + D * f`, counting only charges not already included in the quoted price |
| Total                 | Sum of the five components                                                      |

Clearly label `N` as analytical frequency. Actual shipment scheduling, tiered prices, minimum orders, container constraints and discrete last shipments need a different declared model; do not silently round `N` and continue using the steady-state assumptions. Payment terms remain visible; discounting, recoverable tax, duties and financing effects are separately identified extensions, excluded from the initial total unless an explicit model revision includes them. Avoid double counting financing through both carrying rate and an added payment-term adjustment.

Use decimal strings at boundaries and a deterministic server calculation with fixed-scale/rational or reviewed decimal arithmetic. Specify precision, rounding and currency minor units; never use LLM arithmetic or unbounded binary floating-point accumulation for recorded totals. Sum at calculation precision, then allocate display-rounding residuals deterministically so displayed components equal the displayed total. Reject invalid/overflowing values, zero lot size, negative demand/costs and unknown mandatory bases. Retain explicit zero values. Return inputs, formulas, model version, assumptions and source revisions with the result.

### Synthetic calculation fixture

With `D=12,000`, `p=v=10.00 USD`, `Q=1,000`, `i=0.20`, `SS=200`, `K=50.00 USD`, `F=100.00 USD`, `f=0`, and freight excluded from price:

| Component             |     Annual USD |
| --------------------- | -------------: |
| Material              |     120,000.00 |
| Cycle carrying        |       1,000.00 |
| Safety-stock carrying |         400.00 |
| Ordering              |         600.00 |
| Transport             |       1,200.00 |
| **Total**             | **123,200.00** |

Changing only `Q` to `2,000` produces `2,000.00` cycle carrying, `300.00` ordering and `600.00` transport; material and safety carrying stay the same. The new total is `123,300.00`, illustrating why a larger lot need not lower total cost. These are proposed test fixtures, not live supplier data.

## 6. Negotiation-round chart

Place the chart below `NegotiationProgress` in the selected negotiation. The existing progress component remains the lifecycle indicator; it is not a round transcript.

- Plot one explicitly selected metric, such as unit price or recalculated Buyer annual total cost, against recorded round number. Distinguish offer authors by series/markers and include a data table with the same values and source timestamps.
- Keep attempts separate using requisition, `flow_run_id` and recorded attempt identity. A successor starts a new attempt; do not connect R6 of one attempt to R1 of another.
- For annual-cost comparisons across rounds, apply one visible cost-scenario revision consistently to every round and label the result as recalculated. Historical calculations using old assumptions are a separate view, never a hidden mix of models.
- Draw a private threshold only for its authorized owner. Never add supplier margin/utility to a Buyer view or Buyer walk-away limits to a Supplier view. Shared offer data does not imply shared private utilities.
- Render absent metric values as gaps. Never interpolate missing rounds or derive a fictional trajectory from `rounds_used`, final terms, elapsed time or generated narrative. Label partial history and unavailable metrics.
- A preliminary outcome marker identifies proposed terms; human decision status is a separate annotation. `AWAITING_HUMAN_REVIEW` must not be labeled final acceptance.
- Use the existing status polling cadence for refresh and fetch changed series by source revision. Stop background polling when hidden, disposed or unauthorized. Do not require streaming to ship the initial chart.

### Required upstream dependency

Negotiator API/MCP and the actual negotiation runner must publish typed, party-filtered round records. Propose an authorized `GET /v1/requisitions/:id/rounds` and read-only `get_negotiation_rounds` MCP tool; these endpoints/tools do not exist in the reviewed baseline.

The runner-to-API ingestion must authenticate the active run/claim, validate schemas and round bounds against that run, deduplicate source-event IDs, reject conflicting duplicates, preserve ordering and exclude raw prompts, private reasoning, mandates and private costs from the shared stream. Add round/source revisions and explicit availability. Private economics, if later supported, require separate principal-specific storage and projection. Extend completion evidence/fingerprints deliberately so retries cannot silently replace an accepted result or its series.

Historical cases with no trustworthy structured history remain **Round history unavailable**. A manually entered historical point must be marked as human-transcribed evidence and verified against an authorized source; it does not become runner-authored history.

## 7. Advisor integration and human approval

### Read-only view orchestration

Add proposed platform tools `show_supplier_comparison`, `show_total_cost_breakdown`, and `show_negotiation_round_chart` to the registry's explicit enum and role policy. The Document Reviewer does not automatically inherit every new tool. Each tool calls the same analysis service used by direct UI requests and is bound to the server-verified active context.

Extend `answerAdvisor`, `Adapter.chat`, the live/sample adapters and message rendering with optional `views`. Collect validated view objects on the server outside the model message stream; return only a compact permitted evidence summary/tool receipt to the model. The final model text cannot fabricate a numeric payload, component type, resource reference or action. Reauthorize any later reference resolution; a view ID is not a bearer permission.

Keep the current three-iteration/six-call bounds. Initially cap each answer at three views, a comparison at the event's existing maximum 50 suppliers, and each attempt at its configured maximum 10 rounds. Bound line data to the existing 50-line event limit; use pagination for larger derived detail. Define response byte limits and fail with a visible size warning rather than slicing JSON. The existing 30,000-character tool-result truncation is not a valid parser for structured view evidence.

For unsupported capabilities, malformed output, provider errors or missing data, retain the plain-text answer and direct view controls. A failed view must not silently substitute synthetic data in a connected workspace. Keep Gemini and the existing OpenAI-compatible provider path supported; the feature should rely on the gateway's tool validation rather than a provider-specific UI generation API.

### Approval integrity

Viewing, sorting, selecting, editing private assumptions and asking the Advisor are read-only with respect to procurement commitments. Draft persistence and explicit evidence validation are separate authenticated writes. A button in an analysis view may open a human review dialog; it never invokes `adapter.decide` directly or supplies an approval on the user's behalf.

Before enabling view-linked live review actions:

1. A proposed `POST /api/reviews` reauthorizes the actor and target, loads the latest official outcome, and creates a short-lived server-side review context. Bind the exact requisition/result revision, visible terms, decision type, context and any displayed evidence/scenario revisions. No arbitrary client payload becomes an executable action.
2. Display the current official terms, role, offer/result revision, assumptions and warnings. Editing assumptions, changing the target, receiving a newer result or reaching expiry invalidates the prepared review and requires a new human confirmation.
3. On explicit confirmation, the Companion checks the review owner, current membership, expiry and payload identity and forwards the user's idempotency key plus expected result revision. The upstream decision transaction must compare the expected revision under its row lock before recording a decision. A gateway-only pre-read cannot remove the race between review and execution.
4. Update the upstream decision schema, RPC and idempotency fingerprint for the new revision contract; keep retry receipts durable and role-bound. The Companion records the authenticated human actor and reconciles uncertain upstream responses rather than executing a fresh decision. Do not treat an optimistic UI update as a successful receipt.
5. Test stale revisions, changed payloads, duplicate confirmations, lost responses, revoked access and concurrent Buyer/Supplier decisions. If the upstream extension is unavailable, ship read-only analysis and keep view-linked live approval controls disabled. Existing explicit review remains available with its current documented semantics; do not claim new integrity guarantees for it.

Preparing a private preferred-supplier analysis is not an award. Event closure remains administrative. The existing `AGREED` status remains a recorded authorized-party outcome, not evidence of both parties' signatures, a PO, payment or an executed contract. A separate requester/approver policy or dual-principal approval mechanism requires an explicit follow-up design and migration.

## 8. Delivery backlog and release gates

All tasks below are proposed. Do not mark a control implemented until its code and appropriate tests are merged; mark deployed only after staging/production evidence supports it. File paths labeled new are implementation targets, not files added by this documentation change.

| Task                                        | Priority and dependencies                                                       | Work and proposed code locations                                                                                                                                                                                      | Acceptance gate                                                                                                                                                                                 |
| ------------------------------------------- | ------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GUI-01: Contracts and scope resolver        | P0; first                                                                       | New `shared/analysis.js`, `shared/generative-ui.js`, `server/analysis/access.js`; authenticated analysis RPC migration; update `server/app.js` route ordering                                                         | Reject cross-user private scenarios, cross-workspace events and forged event/session joins before fetching or calculating data. Supplier DTO has no competitor fields.                          |
| GUI-02: Evidence and cost calculator        | P0; GUI-01                                                                      | New evidence RPCs/tables, `server/analysis/evidence.js`, `server/analysis/cost.js`; extend `server/procurement.js` or a dedicated analysis route module                                                               | Confirmed evidence preserves publication status, revisions and provenance; decimal fixtures reconcile; missing/FX/UOM cases cannot create a false ranking.                                      |
| GUI-03: Direct views and demo               | P1; GUI-01/02                                                                   | New `src/generative-ui/` registry, comparison, cost, rounds and evidence-status components; update `src/modules/ProcurementModules.tsx`, `src/App.tsx`, `src/api.ts`, `src/types.ts`, `src/sample.ts`                 | Direct views work without a model; Supplier sees only own history; keyboard/mobile/empty/error states work; unavailable rounds are explicit. Synthetic fixtures never enter live reads.         |
| GUI-04: Structured rounds                   | P1; GUI-01 and upstream runner/API work                                         | Separate upstream PR for ingestion, schema/migration, REST/MCP reads and tests; Companion `server/negotiator.js` and new `server/analysis/rounds.js`                                                                  | Genuine typed rounds preserve attempt identity, party filtering and deduplication. Historical gaps remain gaps. End-to-end runner evidence is required for a connected chart.                   |
| GUI-05: Private scenarios and Advisor views | P1; GUI-01/02/03; GUI-04 only for connected rounds                              | Snapshot v2 migration and commercial split; update private-space/persistence types and tests, `server/agents.js`, `server/advisor.js`, `src/PrivateWorkplace.tsx`; event-context callback and abortable analysis hook | Refresh restores private selectors/assumptions then reauthorizes sources; late results never cross context; both provider paths preserve read-only tools and text fallback.                     |
| GUI-06: Exact-result review                 | P0 before new live review actions; GUI-01/02; separate upstream decision change | New `server/analysis/reviews.js`, review-context RPC/table, `server/contracts.js`, `server/negotiator.js`, `src/App.tsx`; upstream decision schema/RPC/fingerprint                                                    | Explicit human confirmation is bound to current official result and actor; stale/concurrent/replayed requests cannot record an unintended decision. Uncertain responses reconcile to a receipt. |
| GUI-07: Staging pilot and rollout           | P0 launch gate; relevant tasks above                                            | Two-party fixture accounts, feature capabilities, staging checklist, operator documentation and redacted audit verification                                                                                           | Privacy, approval, totals, persistence and accessibility tests pass; dataset/environment setup is verified; no external business action occurs in demo.                                         |

Implement GUI-06 alongside data work rather than waiting until the end. It is a dependency for the new approval affordance, not for read-only visual inspection.

### Capability and rollout policy

Expose server-derived capabilities per workspace/role for comparison, cost, rounds and review. Proposed flags are `GENERATIVE_UI_ENABLED`, `ANALYSIS_ROUNDS_ENABLED` and `ANALYSIS_REVIEW_ENABLED`, with explicit sample-mode behavior; final names should follow the implementation's configuration conventions.

1. **Synthetic preview:** GUI-01/02/03 with no external model, email, upstream mutation, PO or payment calls. Show sample labels and sources.
2. **Connected read-only pilot:** GUI-01/02/03/05, current authenticated data, private scenario persistence if configured, and all privacy gates. Enable a connected round chart only after GUI-04 passes; otherwise keep its unavailable state.
3. **View-linked review:** enable only after GUI-06 and staging concurrency/revocation tests pass. Separate approval-policy extensions remain out of scope.

Deploy new schemas/RPCs before advertising capabilities; use additive database changes and versioned readers. Keep old text responses and ordinary pages working while disabled. If analysis fails, preserve private drafts and existing records and disable only the affected capability. Rollback hides the feature and stops new analysis/review preparation; it must not reverse or replay recorded decisions. Retain official receipts and audit records under their retention policy.

## 9. Acceptance matrix

Use synthetic Buyer A and Buyer B organizations, Supplier X and Supplier Y, two users in Buyer A, separate Buyer A workspaces, and the same organization in both market roles. Include at least one revoked grant, suspended relationship, successor attempt and event with non-comparable offers.

| Test      | Scenario and expected result                                                                                                                                                                                                                                  |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AUTH-01   | Forge workspace, role, event, relationship, requisition or scenario IDs. Deny the requested view with no unauthorized evidence, counts or model call. Test a same-organization event in another unauthorized workspace.                                       |
| AUTH-02   | Supplier X requests the Buyer comparison or Supplier Y session. Deny; serialized bodies, model context, chart labels/tooltips and logs contain no competitor information, Buyer ceiling or private assumptions.                                               |
| AUTH-03   | Another Buyer A user or organization owner requests a user's private cost scenario. Deny despite shared workspace/management access. Existing allowed shared evidence remains readable.                                                                       |
| AUTH-04   | Suspend a trading relationship. Preserve historically authorized read access under the existing policy; block new negotiation starts. Revoke workspace access and all new analysis/restored references fail.                                                  |
| LIFE-01   | Delay a response, then switch event, requisition, role, workspace or account. Abort/discard it; it never appears in the new context, becomes a selected review target or enters that thread's saved state.                                                    |
| COST-01   | Run the two synthetic lot-size fixtures above. Totals are exactly USD 123,200.00 and USD 123,300.00; all components and comparison deltas reconcile.                                                                                                          |
| COST-02   | Test fractional unit prices, decimal quantities, zero costs, invalid/large inputs, included freight and display-rounding residuals. Reject invalid cases and avoid duplicate charges; displayed components sum to total.                                      |
| COMP-01   | Mix currencies without FX, units without conversion, expired offers, missing freight and a changed specification baseline. Explain non-comparability; no complete-total ranking or award is inferred.                                                         |
| EVID-01   | Model extracts a plausible price from a document. Keep it unverified until human source confirmation; confirmation does not publish a new supplier offer. Malicious document instructions cannot change tools or permissions.                                 |
| ROUND-01  | Receive duplicate, conflicting, out-of-order and missing round events, and R1 from a successor run. Deduplicate safely, reject conflicts, preserve gaps and separate attempts; never infer R1-R5 from `rounds_used=6`.                                        |
| ROUND-02  | Change the private cost scenario and show round costs. Recalculate every eligible point with one displayed scenario revision; remove unauthorized private overlays.                                                                                           |
| UI-01     | Send an unknown kind, extra action/HTML/URL fields, malformed metric, oversized view or unsupported provider output. Schema rejects it; render a safe status/text fallback with no arbitrary execution.                                                       |
| MODEL-01  | Simulated Gemini and OpenAI-compatible calls use only approved read tools, stay within iteration/call/view limits and cannot invoke decision/quote/create operations. Direct view buttons still work with Advisor disabled.                                   |
| SAVE-01   | Restore v1 and v2 snapshots, race two saves, expire/reset a record and revoke a source. Preserve drafts, show conflicts and unavailable sources; no live private data is persisted to browser disk or another user's snapshot.                                |
| REVIEW-01 | Open a view, change the official outcome or private assumptions, then confirm. Invalidate preparation and require a new review. Upstream concurrent result change fails its transactional expected-revision check.                                            |
| REVIEW-02 | Confirm twice, reuse a key with altered terms, lose the response, revoke the actor, or race the counterparty decision. At most one valid receipt is recorded; retries return/reconcile it; no automatic new action occurs.                                    |
| UI-02     | At 375 px and desktop widths, long supplier names and currencies remain readable. Tables scroll within their container; keyboard sorting and focus work; charts have equivalent tables, clear axes/units, non-color-only markers and reduced-motion behavior. |
| ENV-01    | Inspect request/cache keys and data provenance across staging and production. No synthetic/live fallback or accidental cross-environment reuse; document any intentionally shared upstream dataset rather than claiming isolation.                            |

Proposed test files: `test/analysis-access.test.js`, `test/analysis-cost.test.js`, `test/analysis-api.test.js`, `test/generative-ui.test.js`, `test/analysis-review.test.js`, plus extensions to the existing provider, persistence and procurement SQL suites. Use the repository's Node test runner, Happy DOM and PGlite patterns rather than introducing a second test framework. UI tests should exercise rendered interactions and outgoing requests; financial tests should use independently specified expected values.

For implementation PRs, run the repository's existing `npm test`, `npm run build` and `npm run format:check` checks. Upstream round/decision PRs also run that repository's integration suite. Before launch, execute the two-account staging scenarios and inspect the persisted records, role-filtered network payloads and official decision receipts. Passing synthetic tests alone is not proof of deployment, live round ingestion or production approval policy.

## 10. First implementation slice

Start GUI-01 and GUI-02 with one authorized sourcing event and two manually confirmed, synthetic offers. Deliver the comparison table and deterministic cost breakdown through the direct UI path, including a Supplier own-history view and an unavailable-round state. Exercise the privacy joins and the two cost fixtures before connecting any model-generated view selection.

In parallel planning, settle the runner's structured round contract and exact-result decision revision contract with the Negotiator API implementation. Those dependencies determine when connected round charts and new review controls can be enabled; they should not delay an honestly labeled read-only comparison/cost preview.
