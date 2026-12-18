import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { zipSync, strToU8 } from "fflate";
import { advisorConfiguration } from "../server/advisor-config.js";
import { answerAdvisor } from "../server/advisor.js";
import { createWorkspaceApp } from "../server/app.js";

const appOrigin = "https://workspace.example.com";
const googleOrigin = "https://generativelanguage.googleapis.com/v1beta/openai";
const oldSettings = {
  ADVISOR_API_ORIGIN: "https://model.example.com/v1/",
  ADVISOR_API_KEY: "old-provider-key",
  ADVISOR_MODEL: "old-provider-model",
};

test("Gemini has independent server credentials and defaults while existing model settings remain supported", () => {
  const old = advisorConfiguration(oldSettings);
  assert.equal(old.enabled, true);
  assert.equal(old.origin, "https://model.example.com/v1");
  assert.equal(old.apiKey, oldSettings.ADVISOR_API_KEY);
  assert.equal(old.model, oldSettings.ADVISOR_MODEL);
  assert.equal(old.maxCompletionTokens, 900);
  const gemini = advisorConfiguration({
    ...oldSettings,
    ADVISOR_PROVIDER: "gemini",
    GEMINI_API_KEY: "gemini-test-key",
  });
  assert.equal(gemini.origin, googleOrigin);
  assert.equal(gemini.apiKey, "gemini-test-key");
  assert.equal(gemini.model, "gemini-4-hydrogen");
  assert.equal(gemini.maxCompletionTokens, 8192);
  assert.equal(gemini.enabled, true);
  assert.equal(
    advisorConfiguration({ ...oldSettings, ADVISOR_PROVIDER: "gemini" })
      .enabled,
    false,
  );
  assert.equal(
    advisorConfiguration({
      ADVISOR_PROVIDER: "gemini",
      GEMINI_MODEL: "account-enabled-gemini-model",
      ADVISOR_MAX_COMPLETION_TOKENS: "4096",
    }).model,
    "account-enabled-gemini-model",
  );
  for (const value of ["0", "NaN", "3.5", "32769"])
    assert.throws(() =>
      advisorConfiguration({ ADVISOR_MAX_COMPLETION_TOKENS: value }),
    );
  assert.throws(() => advisorConfiguration({ ADVISOR_PROVIDER: "unknown" }));
});

async function start(t, scope, fetcher, modelSettings = {}) {
  const member = {
    key: `${scope}-workspace`,
    org_id: scope === "buyer" ? "acme" : "pacific",
    scope,
    name: "Fixture organization",
  };
  const app = createWorkspaceApp({
    serveStatic: false,
    env: {
      ...oldSettings,
      APP_ORIGIN: appOrigin,
      NEGOTIATOR_API_ORIGIN: "https://negotiator.example.com",
      WORKSPACE_MEMBERSHIPS_JSON: JSON.stringify({ "user-one": [member] }),
      WORKSPACE_INTEGRATIONS_JSON: JSON.stringify({
        [member.key]: {
          client_id: `${scope}-client`,
          client_secret: "workspace-client-secret",
        },
      }),
      ADVISOR_PROVIDER: "gemini",
      GEMINI_API_KEY: "gemini-test-key",
      ...modelSettings,
    },
    authFactory: (req) => ({
      auth: {
        getUser: async () => ({
          data: {
            user:
              req.get("Cookie") === "session=valid" ? { id: "user-one" } : null,
          },
        }),
      },
    }),
    fetcher,
  });
  const server = createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const headers = {
    Cookie: "session=valid",
    "X-Workspace": member.key,
    Origin: appOrigin,
    "Content-Type": "application/json",
  };
  return {
    request: (path, options = {}) =>
      fetch(base + path, { headers, ...options }),
    review: () =>
      fetch(base + "/api/advisor", {
        method: "POST",
        headers,
        body: JSON.stringify({
          agent_id: "document-reviewer",
          requisition_id: "req_fixture",
          message:
            "Read my brief and the shared agreement and flag inconsistencies.",
        }),
      }),
  };
}

for (const scope of ["buyer", "supplier"])
  test(`Gemini reviews the ${scope}'s generated documents across tool rounds without accessing the other party's brief`, async (t) => {
    const ownKind = `${scope}-brief`;
    const otherKind = `${scope === "buyer" ? "supplier" : "buyer"}-brief`;
    const documents = [];
    let modelCalls = 0;
    const signed = (name, args, step) => ({
      role: "assistant",
      content: null,
      tool_calls: [
        {
          id: `call-${step}`,
          type: "function",
          function: { name, arguments: JSON.stringify(args) },
          extra_content: { google: { thought_signature: `signature-${step}` } },
        },
      ],
    });
    const result = {
      requisition_id: "req_fixture",
      buyer_org_id: "acme",
      supplier_org_id: "pacific",
      status: "AWAITING_HUMAN_REVIEW",
      draft_agreement_url: "/documents/draft-agreement",
    };
    const { request, review } = await start(t, scope, async (url, options) => {
      const u = new URL(url);
      if (u.origin === "https://generativelanguage.googleapis.com") {
        modelCalls++;
        assert.equal(url, `${googleOrigin}/chat/completions`);
        assert.equal(options.headers.Authorization, "Bearer gemini-test-key");
        assert.equal(options.redirect, "error");
        const body = JSON.parse(options.body);
        assert.equal(body.model, "gemini-4-hydrogen");
        assert.equal(body.reasoning_effort, "low");
        assert.equal(body.max_tokens, 8192);
        assert.equal(body.max_completion_tokens, undefined);
        assert.equal(options.body.includes("workspace-client-secret"), false);
        assert.equal(options.body.includes("old-provider-key"), false);
        assert.deepEqual(
          body.tools.map((tool) => tool.function.name),
          ["get_negotiation_result", "read_document"],
        );
        if (modelCalls === 1)
          return Response.json({
            choices: [
              {
                message: signed(
                  "get_negotiation_result",
                  { requisition_id: "req_fixture" },
                  "result",
                ),
              },
            ],
          });
        const first = body.messages.find(
          (m) => m.tool_calls?.[0]?.id === "call-result",
        );
        assert.equal(
          first.tool_calls[0].extra_content.google.thought_signature,
          "signature-result",
        );
        if (modelCalls === 2) {
          const reply = signed(
            "read_document",
            { requisition_id: "req_fixture", kind: ownKind },
            "documents",
          );
          reply.tool_calls.push(
            {
              id: "call-agreement",
              type: "function",
              function: {
                name: "read_document",
                arguments: JSON.stringify({
                  requisition_id: "req_fixture",
                  kind: "draft-agreement",
                }),
              },
            },
            {
              id: "call-opposite",
              type: "function",
              function: {
                name: "read_document",
                arguments: JSON.stringify({
                  requisition_id: "req_fixture",
                  kind: otherKind,
                }),
              },
            },
          );
          return Response.json({ choices: [{ message: reply }] });
        }
        const second = body.messages.find(
          (m) => m.tool_calls?.[0]?.id === "call-documents",
        );
        assert.equal(
          second.tool_calls[0].extra_content.google.thought_signature,
          "signature-documents",
        );
        const outputs = body.messages.filter((m) => m.role === "tool");
        const own = JSON.parse(
          outputs.find((m) => m.tool_call_id === "call-documents").content,
        );
        assert.equal(own.source, ownKind);
        assert.match(own.text, /Private fixture brief/);
        assert.match(
          outputs.find((m) => m.tool_call_id === "call-agreement").content,
          /Payment within 30 days/,
        );
        assert.deepEqual(
          JSON.parse(
            outputs.find((m) => m.tool_call_id === "call-opposite").content,
          ),
          {
            error:
              "The requested result is unavailable. Do not infer its contents.",
          },
        );
        assert.equal(body.tool_choice, "none");
        return Response.json({
          choices: [
            {
              message: {
                role: "assistant",
                content:
                  "Review the 30-day payment obligation before approving.",
              },
              finish_reason: "stop",
            },
          ],
        });
      }
      assert.equal(u.origin, "https://negotiator.example.com");
      if (u.pathname === "/oauth2/token") {
        assert.equal(new URLSearchParams(options.body).get("scope"), scope);
        return Response.json({
          access_token: "fixture-access-token",
          scope,
          expires_in: 3600,
        });
      }
      assert.equal(
        options.headers.Authorization,
        "Bearer fixture-access-token",
      );
      if (u.pathname === "/mcp") {
        const body = JSON.parse(options.body);
        return Response.json({
          jsonrpc: "2.0",
          id: body.id,
          result:
            body.method === "initialize"
              ? { protocolVersion: "2025-03-26" }
              : { structuredContent: result },
        });
      }
      if (u.pathname === "/v1/requisitions/req_fixture")
        return Response.json(result);
      const kind = u.pathname.split("/").at(-1);
      assert.ok([ownKind, "draft-agreement"].includes(kind));
      documents.push(kind);
      return new Response(
        zipSync({
          "word/document.xml": strToU8(
            `<w:document><w:p><w:t>${kind === ownKind ? "Private fixture brief" : "Payment within 30 days"}</w:t></w:p></w:document>`,
          ),
        }),
      );
    });
    const session = await (await request("/api/session")).json();
    assert.equal(session.advisor_enabled, true);
    assert.equal(JSON.stringify(session).includes("gemini-test-key"), false);
    const catalog = await (await request("/api/agents")).json();
    assert.equal(
      catalog.agents.find((a) => a.id === "document-reviewer").connected,
      true,
    );
    assert.equal(JSON.stringify(catalog).includes("gemini-test-key"), false);
    const response = await review();
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      text: "Review the 30-day payment obligation before approving.",
      tools_used: 4,
    });
    assert.equal(modelCalls, 3);
    assert.deepEqual(documents, [ownKind, "draft-agreement"]);
  });

test("a missing Gemini key disables Advisor and never falls back to the old provider key", async (t) => {
  let calls = 0;
  const { request, review } = await start(
    t,
    "buyer",
    async () => {
      calls++;
      throw Error("No model request should be sent");
    },
    { GEMINI_API_KEY: "" },
  );
  assert.equal(
    (await (await request("/api/session")).json()).advisor_enabled,
    false,
  );
  const response = await review();
  assert.equal(response.status, 503);
  assert.equal((await response.json()).error, "advisor_pending");
  assert.equal(calls, 0);
});

test("model auth, quota and truncated replies produce safe errors without exposing provider payloads", async () => {
  for (const [response, code] of [
    [
      () => new Response("private-provider-error", { status: 403 }),
      "advisor_model_auth_failed",
    ],
    [
      () => new Response("private-provider-error", { status: 429 }),
      "advisor_rate_limited",
    ],
    [
      () =>
        Response.json({
          choices: [
            { finish_reason: "length", message: { content: "partial review" } },
          ],
        }),
      "advisor_incomplete",
    ],
  ])
    await assert.rejects(
      answerAdvisor({
        ...advisorConfiguration({
          ADVISOR_PROVIDER: "gemini",
          GEMINI_API_KEY: "gemini-test-key",
        }),
        member: { scope: "buyer", org_id: "acme" },
        message: "Review my brief",
        fetcher: async () => response(),
      }),
      (error) =>
        error.code === code &&
        !error.message.includes("private-provider-error"),
    );
});
