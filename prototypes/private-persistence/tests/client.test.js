import test from "node:test";
import assert from "node:assert/strict";
import { createContextClient, reconcileContexts } from "../client.js";

test("three-way reconciliation merges independent fields and keeps competing edits explicit", () => {
  const base = {
    chatInput: "",
    reviewNote: "",
    advisorThreads: { one: [] },
    create: { buyer_mandate: "Original" },
  };
  const local = { ...structuredClone(base), chatInput: "Unsent" };
  const remote = { ...structuredClone(base), reviewNote: "Reviewed" };
  const merged = reconcileContexts(base, local, remote);
  assert.deepEqual(merged.conflicts, []);
  assert.equal(merged.state.chatInput, "Unsent");
  assert.equal(merged.state.reviewNote, "Reviewed");
  const localCost = structuredClone(base),
    remoteCost = structuredClone(base);
  localCost.create.buyer_mandate = "Local ceiling";
  remoteCost.create.buyer_mandate = "Remote ceiling";
  assert.deepEqual(reconcileContexts(base, localCost, remoteCost), {
    state: null,
    conflicts: ["/create/buyer_mandate"],
  });
  const localThread = structuredClone(base),
    remoteThread = structuredClone(base);
  localThread.advisorThreads.one.push({ id: "local", text: "Local message" });
  remoteThread.advisorThreads.one.push({
    id: "remote",
    text: "Remote message",
  });
  assert.deepEqual(
    reconcileContexts(base, localThread, remoteThread).conflicts,
    ["/advisorThreads/one"],
  );
  const localDelete = structuredClone(base);
  delete localDelete.create;
  assert.deepEqual(reconcileContexts(base, localDelete, remoteCost).conflicts, [
    "/create",
  ]);
  assert.equal(localCost.create.buyer_mandate, "Local ceiling"); // Inputs survive conflicts.
});

test("client sends only workspace/revision scope and does not retry a conflict", async () => {
  const calls = [];
  const client = createContextClient({
    workspaceId: "buyer-workspace",
    recordId: "draft-one",
    fetcher: async (url, options) => {
      calls.push({ url, options });
      if (options.method === "PUT")
        return new Response(
          JSON.stringify({ error: "revision_conflict", message: "Reconcile" }),
          { status: 409 },
        );
      return new Response(
        JSON.stringify({
          record: { state: { chatInput: "Saved" }, revision: 3 },
        }),
      );
    },
  });
  assert.equal((await client.load()).revision, 3);
  await assert.rejects(
    () => client.save({ chatInput: "Local" }, 3),
    (e) => e.status === 409,
  );
  assert.equal(calls.length, 2);
  assert.equal(calls[1].options.headers["If-Match"], '"3"');
  assert.equal(calls[1].options.credentials, "same-origin");
  assert.equal(calls[1].options.cache, "no-store");
  assert.deepEqual(JSON.parse(calls[1].options.body), {
    state: { chatInput: "Local" },
  });
  assert.equal(calls[1].options.headers["X-Workspace"], "buyer-workspace");
  client.dispose();
  await assert.rejects(() => client.load(), /closed/);
});

test("sign-out/workspace disposal aborts requests and rejects late results", async () => {
  let finish, signal;
  const client = createContextClient({
    workspaceId: "buyer",
    recordId: "draft",
    fetcher: async (url, options) => {
      signal = options.signal;
      return new Promise((resolve) => {
        finish = resolve;
      });
    },
  });
  const pending = client.load();
  client.dispose();
  assert.equal(signal.aborted, true);
  finish(
    new Response(
      JSON.stringify({ record: { state: "PRIVATE-LATE-RESULT", revision: 1 } }),
    ),
  );
  await assert.rejects(() => pending, /closed/);
});
