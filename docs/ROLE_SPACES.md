# One identity, private spaces by market role

Work Companion follows option 2: authenticate the person once, then choose an authorized workspace and private Buyer or Supplier space. Buyer and Supplier describe an organization's part in a commercial relationship. They are not permanent login identities.

## Model

| Concept            | Responsibility                                          | Example                                                            |
| ------------------ | ------------------------------------------------------- | ------------------------------------------------------------------ |
| User identity      | Verified account                                        | Avery Chen                                                         |
| Organization       | Commercial entity that can buy and supply               | Acme Electronics                                                   |
| Workspace          | Owned working environment with explicit membership      | Acme workplace                                                     |
| Private role space | Buyer or Supplier context, available only when assigned | Acme / Buyer; Acme / Supplier                                      |
| Access permission  | What the person may do                                  | Requester, approver, administrator; finer controls reserved        |
| Requisition party  | Organization and market role on one case                | Acme buys from Pacific on one case and supplies Pacific on another |

The interface keeps the active workspace and private role space visible. Users can switch spaces without signing out. An unavailable role space is hidden; changing labels cannot grant access. The gateway still resolves the submitted workspace credential key from the verified user's explicit membership map.

## Preserve work while changing views

Each private space keeps its conversation, case-specific Advisor threads, unsent message, requisition/quote draft, review notes, last case and navigation position. Switching unmounts the previous view and restores the selected space's state. It does not erase either space's work. Pending UI operations are guarded against stale context, and the visible space controls are disabled while a request is running.

State is keyed by user ID, workspace ID and market role. The example assigns Acme Electronics both Buyer and Supplier spaces. Pacific Components is a second owned demo workspace with both spaces, letting the same sample user review both principals. These are synthetic memberships, not a claim that a real buyer automatically has access to its supplier's account.

The active role also governs requisition selection, agent availability, integration credentials and document permissions. Buyer briefs stay within the buyer principal; supplier briefs stay within the supplier principal. The shared opening ask and draft agreement are available to the authorized parties on the case. Switching role cannot rewrite which organization was buyer or supplier on an existing requisition.

## Persistence in this milestone

| Data                              | Demo review                                            | Connected application foundation                                   |
| --------------------------------- | ------------------------------------------------------ | ------------------------------------------------------------------ |
| Identity                          | Labeled simulated session in tab session storage       | Supabase-verified user and server cookies after provider setup     |
| Private conversation and drafts   | Separate browser-local records per user/workspace/role | Separate memory records during the current page session            |
| Requisition results and documents | Synthetic fixtures and local case changes              | Authoritative Negotiation API with organization/role authorization |
| Durable shared role-space context | Not a multi-user service                               | Reserved datastore and access-policy milestone                     |

Demo storage is a presentation mechanism. It is never accepted as authentication by the Node gateway. Do not use the demo for confidential procurement records. The connected UI deliberately avoids silently putting live private mandates and conversations into persistent browser storage.

Before production, implement the durable private-space service with authenticated user/workspace/role keys, membership checks on every read/write, optimistic versioning, retention/deletion policy and an audit trail. Decide which context is private to one user and which may be shared with the authorized role-space team. The existing API authorizes negotiation records by organization and party role; `workspace_id` is a UI/context identifier, not an additional backend tenant-isolation boundary. Additional workspaces within one organization need explicit server-side record scope before records can be isolated between them.

## Membership example

```json
{
  "VERIFIED-SUPABASE-USER-ID": [
    {
      "key": "acme-buyer",
      "workspace_id": "acme-workplace",
      "org_id": "acme-electronics",
      "scope": "buyer",
      "name": "Acme Electronics"
    },
    {
      "key": "acme-supplier",
      "workspace_id": "acme-workplace",
      "org_id": "acme-electronics",
      "scope": "supplier",
      "name": "Acme Electronics"
    }
  ]
}
```

Each key resolves to its own server integration credential with the corresponding organization and OAuth scope. Profiles in the MCP agent registry are filtered by the active role space. An agent cannot change that space, choose another organization's credential, or read the other principal's private brief.
