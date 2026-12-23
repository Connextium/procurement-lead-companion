# Local EDI ordering proof

The demo Buyer workspace now has **Orders · EDI proof** at `#/app/orders`.
It turns a synthetic sourcing baseline into a locally approved PO, generates an
850, feeds its serialized JSON to a simulated supplier, and compares the returned
855 before commercial confirmation. It has no network calls, Orderful credentials,
external supplier contact, ERP writes or payment capability.

## System context and Orderful integration

![Work Companion EDI system context: separate buyer and supplier boundaries, grey third-party applications, proposed Orderful exchange and built local supplier simulation](diagrams/Work_Companion_Orderful_EDI_System_Context.svg)

[Open the SVG diagram](diagrams/Work_Companion_Orderful_EDI_System_Context.svg)
or [download the PDF diagram](diagrams/Work_Companion_Orderful_EDI_System_Context.pdf).

### Read the diagram

- **Green application blocks** identify Work Companion and our local proof code.
  The simulated supplier is part of the proof, not a connected supplier system.
- **Grey blocks** identify people or applications outside our application:
  the purchaser, Orderful, the optional buyer ERP, the supplier ERP/OMS and the
  supplier order desk. Grey does not imply that buyer and supplier share access.
- **Dashed arrows in the upper view** show the proposed Orderful integration.
  **Solid arrows in the lower view** show the built browser-local proof on this
  PR branch. The upper view is a design target, not an enabled external connection.

### Proposed Orderful exchange

| Participant or exchange                              | Responsibility and approval boundary                                                                                                                                                                   |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Purchaser and Work Companion                         | Prepare a versioned PO from released sourcing terms. The purchaser approves the exact version before release; an edit requires fresh approval.                                                         |
| 850 Purchase Order: buyer to supplier                | A future server-side adapter submits the approved business document through Orderful's JSON API. Orderful validates, transforms and routes it to the configured supplier trading partner.              |
| Supplier ERP/OMS and order desk                      | Receive the PO, check stock, price and delivery commitments, and release their own commercial response. Buyer approval cannot stand in for supplier acceptance.                                        |
| 855 Purchase Order Acknowledgment: supplier to buyer | Retrieve the response through the configured API inbox or fetch path, then compare it with the released PO. Exact acceptance confirms the order; changed, partial or rejected terms open buyer review. |
| Optional buyer ERP / purchasing system               | Supply authoritative PO identifiers, release decisions and receipt references when an ERP is introduced. Choose a single PO system of record for the integrated pilot.                                 |

**Technical delivery and commercial acceptance are separate facts.** Orderful
receiving or delivering a document does not establish that the supplier accepted
the PO's quantities, prices or dates. Work Companion must preserve both statuses
and route discrepancies to the purchaser.

### Built local proof

The lower view follows the current implementation: a demo purchaser approves a
synthetic PO; Work Companion generates its test X12 and JSON 850; our simulated
supplier reads the released JSON and returns a local 855. No Orderful, ERP or
external supplier application participates. The source agreement is a seeded
fixture, not an extraction from a live sourcing agreement.

For the diagram's example, the CAD 4,000 PO receives an 855 proposing CAD 150 more
and delivery five days later. Work Companion keeps the released PO unchanged and
opens buyer review. The purchaser can request correction, reject the proposal or
prepare a revised PO. A revision clears approval and needs fresh purchaser
approval plus a new supplier acceptance before confirmation. The local replacement
replay does not implement the production 860/865 change workflow.

### Privacy and the integration gate

The proposed design keeps buyer and supplier private contexts separate. Only
released commercial terms cross their boundary; buyer mandates, internal limits
and Advisor context stay private, as do supplier margin and capacity assumptions.
The current proof uses synthetic data and browser-local isolation, as described
under [Contracts and state](#contracts-and-state); it does not establish
server-enforced purchasing authority or production privacy controls.

Connecting Orderful requires a configured test trading relationship, a validated
mapping to the selected API schema, server-side credentials and approval checks,
durable order/receipt/audit records, and controlled retry and reconciliation.
The existing local JSON is a proof contract and must not be treated as a certified
Orderful payload.

## Run locally

Use Node 24 and the repository's locked dependencies. Start the local gateway in
one terminal:

```sh
npm ci
INTEGRATION_ENVIRONMENT=staging APP_ORIGIN=http://127.0.0.1:5173 npm start
```

Start Vite in a second terminal:

```sh
INTEGRATION_ENVIRONMENT=staging VITE_SAMPLE_MODE=true npm run dev -- --host 127.0.0.1
```

Open the Vite URL (normally `http://127.0.0.1:5173`). Choose **Log in**,
**Continue with a demo profile**, then the
Acme Electronics **Buyer** workspace and **Orders · EDI proof**. The gateway must
have `INTEGRATION_ENVIRONMENT=staging`; its production session policy intentionally
disables demo sign-in. The gateway only provides the initial demo session policy;
the ordering proof itself runs entirely in the browser.

No `.env`, Supabase migration or provider API key is needed for this proof. Do not
change production environment settings to try it. An optional static-only preview
uses a staging sample build served with Vite preview; unlike Vite dev's API proxy,
the static HTML fallback can support demo sign-in without the gateway.

## Walkthrough

1. Inspect the synthetic approved sourcing baseline: `AGR-EDI-001` v3,
   `PACKAGING-V1`, CAD, net 30, included freight and a synthetic zero-tax fixture.
   It is an explicitly seeded baseline, not an extraction from a live agreement.
2. The draft `POC-EDI-001` v1 contains 1,000 cartons at CAD 2.40 and 200 liners at
   CAD 8.00, both due 29 January 2027. Total: CAD 4,000.00.
3. Click **Approve PO version**, then **Generate & release test 850**. Approval
   records the demo purchaser, exact snapshot and 30-minute expiry. Delivery
   becomes “Delivered to local simulator”; commercial status still awaits 855.
4. Choose a supplier scenario and receive its test 855:
   - Exact acceptance confirms all required lines and terms.
   - Changed response proposes CAD 2.55 for line 1 and delivery five days later.
     The comparison shows CAD 150.00 extra and opens buyer review.
   - Partial response reports 600 cartons available and 400 backordered, with the
     original 1,000 retained in the released order. It cannot confirm the order.
   - Rejection opens an owned review, with no automatic acceptance.
5. For changed terms, enter a review note and choose:
   - **Request supplier correction**: keep the original order; receive another
     855 and retain the prior response and decision in archived evidence.
   - **Reject proposed changes**: close that response with a recorded decision.
   - **Prepare revised PO**: create v2 at CAD 4,150.00 with the later line-1 date.
     Prior approval is cleared. Reapprove, release locally, and receive an exact
     855 to confirm v2. Partial/rejected responses cannot be revised as accepted.
6. Expand **Integration detail & downloads** for X12 850, local 850/855 JSON and
   the complete evidence/history export. Reset requires a separate confirmation.

## Contracts and state

`src/edi/proof.ts` defines strict, bounded order and acknowledgment schemas,
integer-cent arithmetic, an immutable transition function, validation and response
comparison. Approval is checked again on release, including actor, exact terms and
expiry. A draft edit creates a new version and clears approval. A released version
cannot be edited. Duplicate release actions reuse the already-generated 850.

The supplier receives serialized 850 JSON rather than the editable draft. Each
response carries the PO version and partner identifiers. Currency, ship-to,
payment days, freight, tax, line identity, item references, UOM, quantity, backorder,
unit price, delivery and acknowledgment status all participate in comparison.
Missing mandatory values, duplicate lines and wrong PO/partner/version references
fail validation; missing/additional lines cannot match.

An 855 line's `quantity` is the available/acknowledged quantity in this local
contract; `backorderedQuantity` separately records the remainder. The schema is
an internal proof contract, not a representation of every valid X12 ACK pattern.

The generated X12 004010 fixture has test indicator `T`, fixed-width ISA fields,
control-number pairs, ST/SE counts, item/price/UOM/date fields and total. EDI sender
and receiver ISA IDs are `BUYERTEST01` and `SUPPLIERTEST01`; the business party IDs
remain `BUYER-TEST-01` and `SUPPLIER-TEST-01`. An initial release uses BEG purpose
`00`. Replaying a previously released version as a replacement uses `05` and is
marked `localReplacement` in JSON. **This is a local version replay, not a
production 860/865 change protocol.** A pre-release edit still generates an
original order. Partner-specific codes, tax, charges, pack conversions and a
generalized X12 translator require a separate integration.

State lives in `sessionStorage` under a key containing user, workspace,
organization and buyer role. Refresh in the same tab restores approval, dispatch,
response, review and audit evidence. Navigation between buyer workspaces uses
different keys. Supplier and live-account routes cannot instantiate the proof.
Malformed saved state requires an explicit reset; it is not silently overwritten.
Storage failure is visible and leaves only an in-memory proof.

This is client-side demo isolation, not a real authorization or tamper-proof audit
boundary. Anyone controlling their browser can edit their own synthetic data.
Closing the tab can discard its proof. No cross-tab concurrency or distributed
exactly-once guarantee is claimed. History is bounded to 20 archived snapshots and
the audit trail to 200 events, after which a fresh proof may be required.

The production adapter must replace browser approval/storage with server-enforced
purchasing authority, durable transactional outbox/inbox and audit, versioned master
data, real trading-partner mapping, controlled change messages and ambiguous-send
reconciliation. Never send the local JSON directly to Orderful as a certified API
payload.

## Verification

```sh
node --experimental-strip-types --test test/edi-proof.test.js test/edi-proof-ui.test.js
npm test
npm run build
npm run format:check
```

Domain tests cover approval/version/actor/expiry checks, X12 structure, idempotent
generation, missing and mismatched 855 fields, exact/changed/partial/rejected
responses, revision/reapproval, correction history, storage isolation and invalid
order data. The integrated React test clicks through the demo Buyer workflow,
refresh recovery, correction and revision, and denies supplier/live routes. It
fails if the proof attempts a network API request.

Official design references, reviewed 22 December 2026:

- [Orderful order acknowledgment](https://docs.orderful.com/reference/order-acknowledgement)
  describes accepted, changed, rejected and line-detail distinctions.
- [Orderful retail testing](https://docs.orderful.com/reference/testing-for-retail)
  distinguishes standard orders, seller changes, buyer changes and cancellations,
  and separates workflow correctness from partner-guideline validation.

These references informed the boundary and scenarios. Passing the local suite is
not evidence of Orderful or trading-partner certification.
