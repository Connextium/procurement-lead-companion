# Google Gemini agents

Negotiation Advisor, Document Reviewer and custom agent profiles use one server model connection per deployment. `AGENT_REGISTRY_JSON` controls each profile's instructions, role visibility and allowed tools. The model connection is configured independently on the Work Companion gateway.

Gemini uses Google's [OpenAI-compatible endpoint](https://aistudio.google.com/docs/openai). Requests go directly from the Companion server to Google; they do not pass through OpenAI. This integration does not change the Negotiator API, the Quick negotiation flow, or the separate Buyer/Supplier OAuth2 Clients and MCP Connectors.

## Configure Vercel

Open the **work-companion** Vercel project's **Settings → Environment Variables**. Add these server variables to the deployment environment you want to use:

| Variable                        | Value                                                                                       |
| ------------------------------- | ------------------------------------------------------------------------------------------- |
| `ADVISOR_PROVIDER`              | `gemini`                                                                                    |
| `GEMINI_API_KEY`                | Your server-only Gemini API key from [Google AI Studio](https://aistudio.google.com/apikey) |
| `GEMINI_MODEL`                  | `gemini-4-hydrogen`, or another compatible model available to your Google project           |
| `ADVISOR_MAX_COMPLETION_TOKENS` | Optional; defaults to `8192` for Gemini. Allowed range: `256`–`32768`.                      |

The endpoint is fixed to `https://generativelanguage.googleapis.com/v1beta/openai/chat/completions`. Gemini requests use `reasoning_effort: "low"` and a bounded `max_tokens` budget. That budget includes thinking and output, so it is not a promised visible answer length. The application still asks for concise answers and permits at most three model requests and six tool calls per question. It does not automatically retry a paid model request.

Use a Google project with access to the selected model and sufficient quota. The default is the stable [Gemini 4 Hydrogen](https://aistudio.google.com/docs/models/gemini-4-hydrogen) model documented in December 2026. Model availability and quotas depend on your account. Confirm Google's commercial data-handling and residency terms before reviewing confidential production documents. Authorized document excerpts are sent to Google for the requested analysis; private Supabase storage does not determine the model provider's retention policy.

Keep the API key in Vercel's server secret settings. Do not put it in an agent profile, repository, browser storage, chat message or `VITE_` variable. Selecting Gemini requires `GEMINI_API_KEY`; it never falls back to `ADVISOR_API_KEY`. Existing `ADVISOR_API_ORIGIN`, `ADVISOR_API_KEY` and `ADVISOR_MODEL` values can remain and are ignored while `ADVISOR_PROVIDER=gemini`.

Redeploy **work-companion** after setting the values. Changing environment settings does not update an existing deployment. Configure Preview separately if you also want Gemini on preview deployments.

For local development, set the same variables in the untracked `.env` file and run `npm start` after installing dependencies and building the frontend.

## Agent JSON

The built-in Negotiation Advisor and Document Reviewer load when both registry variables are absent. No registry change is required to use Gemini with those profiles.

If `AGENT_REGISTRY_JSON` is already set, keep a complete JSON array containing every profile you want. For example:

```json
[
  {
    "id": "negotiation-advisor",
    "name": "Negotiation Advisor",
    "description": "Explain negotiation outcomes and tradeoffs.",
    "roles": ["buyer", "supplier"],
    "instructions": "Use authorized evidence and explain tradeoffs for human review.",
    "platform_tools": [
      "list_requisitions",
      "get_negotiation_result",
      "read_document"
    ]
  },
  {
    "id": "document-reviewer",
    "name": "Document Reviewer",
    "description": "Review your private brief and the shared draft agreement.",
    "roles": ["buyer", "supplier"],
    "instructions": "Read the authorized documents before reviewing them. Flag inconsistent terms, assumptions, missing obligations and unclear payment or delivery terms. Cite relevant passages. Do not claim legal approval.",
    "platform_tools": ["get_negotiation_result", "read_document"]
  }
]
```

A supplied registry replaces the defaults. Alternatively, deploy a JSON file containing the same array and set `AGENT_REGISTRY_FILE` to its server path. Set only one registry source. Provider, model and API-key fields do not belong in agent entries and are rejected by the profile schema. An `mcp` block is for an additional tool service; the built-in Document Reviewer uses the platform's authorized document reader.

`roles: ["buyer", "supplier"]` makes the profile available in both role contexts. Buyer and Supplier requests still use their own organization-scoped credentials and document permissions.

## Review generated documents

1. Sign in to an authorized Buyer or Supplier workspace.
2. In **Settings**, verify that role's OAuth2 Client, then test and activate its matching MCP Connector.
3. Open a sourcing event with generated Word documents. Verify that you can download your own brief and the shared agreement. The Quick bridge must persist the document bytes before either download or agent review can work.
4. Choose **Document Reviewer** in Support agents or the conversation selector. The sourcing event remains the active case. The sourcing detail's **Ask Advisor** action also selects Document Reviewer.
5. Ask: “Read my brief and the shared draft agreement. Compare their terms, flag inconsistencies and missing obligations, and cite the passages I should review.”

Gemini receives the selected profile's instructions and allowed read tools. When it requests a document, the gateway rechecks organization and role access, downloads the authorized DOCX and extracts its text. It returns that excerpt to Gemini to compose the answer. Full model tool-call messages are preserved within the request, including Google's thought signatures required for subsequent tool rounds. Signatures and model credentials are not returned to the browser.

Buyer sees the Buyer Brief and shared agreement; Supplier sees the Supplier Brief and shared agreement. Opposite-party private briefs remain denied even if the model requests them. The reviewer cannot submit, approve, purchase, pay or contact another party. Human decisions continue through the existing forms.

The DOCX reader retains its existing limits: 6 MiB compressed file, 1 MiB expanded document XML and 24,000 extracted characters. Long documents may be truncated. This is text review, without analysis of images or document layout. A model response that reaches its token limit is reported as incomplete rather than presented as a completed review.

## Verify and troubleshoot

Use an isolated case with synthetic documents for the first live check. Confirm that both roles can review their own brief and the shared agreement. The **Connected** agent indicator checks workspace tool configuration; it does not validate Google credentials. The session's `advisor_enabled` flag confirms model settings are present, rather than proving a successful Google request.

| Response                                  | Check                                                                                                         |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `advisor_pending`                         | Set `GEMINI_API_KEY` for the selected environment and redeploy.                                               |
| `advisor_model_auth_failed`               | Check the Gemini key, Google project restrictions and model access.                                           |
| `advisor_rate_limited`                    | Check Google project quota/billing or wait before retrying.                                                   |
| `advisor_unavailable`                     | Check the configured model and provider availability; provider error bodies are not exposed.                  |
| `advisor_incomplete`                      | Ask about one document or a narrower issue; adjust the bounded token budget if needed.                        |
| Integration setup or document unavailable | Verify the matching OAuth2/MCP settings and document download; confirm the Quick bridge saved the file bytes. |

Returning to the previous model connection requires `ADVISOR_PROVIDER=openai-compatible`, the three existing `ADVISOR_*` connection variables, and a redeployment. Neither provider setting changes the organization connection store or agent registry.

## Validation

`test/gemini-advisor.test.js` exercises the authenticated Advisor route with simulated Google responses and real DOCX extraction. It verifies separate Buyer/Supplier document reads, denied opposite-party brief access, multiple model/tool rounds, signature preservation, server-only credentials, missing-key behavior and safe provider error handling. These tests do not send documents to Google or incur model charges.
