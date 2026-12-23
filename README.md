# Work Companion

A procurement workplace by Procurement Lead AI. One account opens authorized organization workspaces, with separate private Buyer and Supplier spaces for conversations, documents, drafts and decisions. An organization can act as buyer in one relationship and supplier in another.

This repository owns the React interface, Google sign-in gateway and configurable MCP agent integration layer. Negotiation execution and its API/MCP service remain in [Negotiator-API-MCP-ExternalSupport](https://github.com/Connextium/Negotiator-API-MCP-ExternalSupport).

## Review the complete entry journey

The demo starts at a compact evergreen-and-sage landing page. Overview, How it works and Plans form one continuous page, with section navigation in the left pane. An open, full-width curved ribbon carries moving procurement wording across the hero; a pause control and reduced-motion support keep it optional. Light abstract illustrations appear in the workflow blocks, with burnt orange used sparingly alongside evergreen and sage. Follow **Log in → Continue with Google (Demo) → choose a workspace → open Buyer space or Supplier space**. The sign-in is clearly simulated and uses the fictional Avery Chen profile, without requesting Google credentials.

Acme Electronics and Pacific Components each have Buyer and Supplier spaces. Conversations, case-specific Advisor threads, draft requisitions, quote drafts and review inputs are kept separately. Switching spaces preserves the previous space's work. Sign out through **Your account**; the private workplace routes return to the login flow.

The review edition uses synthetic records and browser-local changes. It does not contact suppliers, run real negotiations or collect payments.

## Run

Use Node.js **22.18 or newer**; Node 24 is supported. From the repository root:

```sh
npm ci
cp .env.example .env
npm run build
npm start
```

The Node gateway serves the application at `http://localhost:3100`. Set `INTEGRATION_ENVIRONMENT=staging` to enable **Continue with a demo profile**. Production uses Google sign-in, which requires the Auth settings.

For a static review build whose Google button simulates the workflow:

```sh
INTEGRATION_ENVIRONMENT=staging VITE_SAMPLE_MODE=true npm run build
```

For frontend development, run the Node server and Vite in separate terminals. Set `APP_ORIGIN=http://localhost:5173` before starting the server, then open Vite's URL. Vite proxies `/api` to port 3100; the mutation origin must match `APP_ORIGIN` exactly.

```sh
npm start
# In a second terminal:
npm run dev
```

The static review is not a live API deployment. For connected use, build with `VITE_SAMPLE_MODE=false` and deploy the Node gateway plus `dist/` behind one HTTPS origin. See [activation requirements](docs/ACTIVATION.md).

## Private spaces and authentication

Buyer and Supplier are market-role contexts, separate from a person's identity and access permissions. Every active context comes from the verified user's membership list. The gateway resolves organization credentials and allowed MCP tools from that context; a UI label cannot grant another role or organization.

The demo saves synthetic context in separate browser-local records. The connected UI can hydrate and autosave encrypted private conversations, drafts and the active procurement editor through the gated [private persistence integration](docs/PRIVATE_PERSISTENCE.md). It shows acknowledged save status, explicit conflicts and expiry/reset controls. Deployments without that feature show **Session only**. Authoritative requisitions/documents remain in their existing API. See [the role-space model](docs/ROLE_SPACES.md).

## Configure more MCP agents

Set `AGENT_REGISTRY_FILE` to an operator-managed JSON catalog, or use `AGENT_REGISTRY_JSON`. The [example catalog](agents.example.json) contains two built-in profiles and an external-service template. Provision workspace-specific server credentials and approved read-only tools, then restart. The UI loads the agent catalog without a frontend change.

See [agent configuration](docs/AGENT_REGISTRY.md) for role policies, discovery, credential references and the approval boundary for future action agents.

For Google Gemini, configure `ADVISOR_PROVIDER=gemini` and a server-only `GEMINI_API_KEY` on the Work Companion gateway. Negotiation Advisor and Document Reviewer share this model connection while retaining their separate instructions and approved read tools. Follow the [Gemini setup guide](docs/GEMINI_SETUP.md) for the model setting, agent JSON and generated-document review workflow.

## Validate

```sh
npm test
npm run build
npm run format:check
```

Tests cover membership and origin checks, Google PKCE initiation, principal-specific documents, decision idempotency, MCP compatibility, registry policy, document limits, simulated-session route guards and private-space preservation/isolation. They use local servers and synthetic fixtures. Production accounts, database access and Google credentials are not required.

## Design and reserved work

- [Role spaces and persistence](docs/ROLE_SPACES.md)
- [Architecture and API mapping](docs/ARCHITECTURE.md)
- [Google, organization and model activation](docs/ACTIVATION.md)
- [Agent registry](docs/AGENT_REGISTRY.md)
- [Stripe, credit ledger and production tasks](docs/RESERVED_TASKS.md)

The interface uses a floating sidebar, neutral surfaces, rounded panels and restrained Figtree typography. Advisor remains alongside the work. Monthly/yearly plans and allowances are proposals until billing setup is complete.

### Procurement modules

Sourcing, Products & specifications, and role-specific Suppliers/Customers are described in [Procurement modules](docs/PROCUREMENT_MODULES.md), including migration, optional invitation email setup, session/document lineage, and operational limits. The demo supports the same workflow with synthetic data; connected modules use authenticated workspace storage.

### Local EDI ordering proof

Demo Buyer workspaces include **Orders · EDI proof**: approve a versioned synthetic PO, generate a test X12/JSON 850, receive a simulated supplier 855 and review changed terms before preparing a revised order. Exact, changed, partial and rejected responses are available. The [local walkthrough](docs/LOCAL_EDI_PROOF.md) explains setup, tab-local recovery, downloads and acceptance checks. This simulation has no Orderful connection or external ordering authority.
