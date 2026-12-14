# Implementation task: Reflect negotiation status in Companion UI using flow run ID

**Component:** Procurement Lead Companion (UI / work companion)
**Dependency:** Backend task already applied in negotiator MCP external support: flow run ID support
**Type:** Frontend behavior update
**Priority:** High

---

## 1. Summary

Update the Companion negotiation status display to derive state from backend response fields:

- **Queued**: no `flow_run_id` yet
- **Running**: `flow_run_id` exists but no final result yet
- **Complete**: final result exists

This makes the UI status align with backend run lifecycle.

## 2. Required behavior

For each negotiation/requisition status payload shown in the Companion:

1. If `flow_run_id` is missing/empty, show status **Queued**.
2. If `flow_run_id` is present and final result is not present, show status **Running**.
3. If result is present (successful or failed completion), show status **Complete**.
4. When available, display the run ID value in the status area for traceability.

## 3. Mapping rules

Use the following deterministic mapping in UI state formatting:

| Backend data shape | UI status |
|---|---|
| `flow_run_id` is null/empty | `Queued` |
| `flow_run_id` exists and result absent | `Running` |
| result exists | `Complete` |

Notes:
- "result exists" means the requisition has completion outcome data returned by backend.
- Keep current wording/style patterns already used in Companion status badges.

## 4. Scope

In scope:
- Status derivation logic in Companion frontend.
- Rendering of run ID in negotiation status section.
- Minimal UI wiring changes needed to consume new status data.

Out of scope:
- Backend contract changes (already implemented in external support repo).
- New workflow steps unrelated to status display.

## 5. Acceptance criteria

- [ ] A negotiation with no `flow_run_id` renders **Queued**.
- [ ] A negotiation with `flow_run_id` and no final result renders **Running**.
- [ ] A negotiation with final result renders **Complete**.
- [ ] Run ID is visible when present.
- [ ] Existing status rendering does not regress for unrelated views.

## 6. Test checklist

- [ ] Unit/formatting test for the status mapping function.
- [ ] UI test (or integration test) covering queued, running, complete states.
- [ ] Manual check in local Companion UI with representative API responses.
