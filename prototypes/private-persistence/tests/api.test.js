import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createPrototypeApp } from "../app.js";
import { emptyPrivateSpace } from "../../../src/private-space.ts";
import { database, ids, keys, recordId } from "./harness.js";

const env = {
  PERSISTENCE_PROTOTYPE_ENABLED: "true",
  PERSISTENCE_ENVIRONMENT: "local",
  PERSISTENCE_APP_ORIGIN: "http://127.0.0.1:3201",
  PERSISTENCE_ACTIVE_KEY: "v1",
  PERSISTENCE_KEYS_JSON: JSON.stringify(keys),
};
test("standalone server refuses disabled, production and public-host configurations", () => {
  for (const changes of [
    { PERSISTENCE_PROTOTYPE_ENABLED: "false" },
    { PERSISTENCE_ENVIRONMENT: "production" },
    { NODE_ENV: "production" },
    { VERCEL_ENV: "production" },
    { PERSISTENCE_APP_ORIGIN: "https://public.example.com" },
  ])
    assert.throws(() => createPrototypeApp({ env: { ...env, ...changes } }));
  assert.throws(() => createPrototypeApp({ env })); // No implicit production Supabase fallback.
});

test("HTTP API authenticates users and enforces private persistence boundaries", async (t) => {
  const { db, client } = await database();
  const app = createPrototypeApp({
    env,
    authFactory: (req) => {
      const actor = {
        "verified=member": ids.member,
        "verified=owner": ids.owner,
        "verified=outsider": ids.outsider,
      }[req.get("Cookie")];
      return {
        ...client(actor),
        auth: {
          getUser: async () => ({
            data: { user: actor ? { id: actor } : null },
            error: null,
          }),
        },
      };
    },
  });
  const server = createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    await db.close();
  });
  const base = `http://127.0.0.1:${server.address().port}/api/prototype/persistence`;
  const id = recordId(),
    path = `/private/${id}`;
  const request = (path, { method = "GET", body, headers = {} } = {}) =>
    fetch(base + path, {
      method,
      headers: {
        Cookie: "verified=member",
        "X-Workspace": ids.buyer,
        ...(method !== "GET"
          ? {
              Origin: env.PERSISTENCE_APP_ORIGIN,
              "Content-Type": "application/json",
              "If-Match": '"0"',
            }
          : {}),
        ...headers,
      },
      ...(body !== undefined
        ? { body: typeof body === "string" ? body : JSON.stringify(body) }
        : {}),
    });
  const state = emptyPrivateSpace();
  state.chatInput = "API-PRIVATE-SENTINEL";
  state.create.buyer_mandate = "API-COMMERCIAL-SENTINEL";

  await t.test(
    "simulated sessions, forged space keys and cross-site writes fail",
    async () => {
      assert.equal(
        (await request(path, { headers: { Cookie: "demo-session=synthetic" } }))
          .status,
        401,
      );
      assert.equal(
        (await request(path, { headers: { Cookie: "" } })).status,
        401,
      );
      assert.equal(
        (await request(path, { headers: { "X-Workspace": "buyer-acme" } }))
          .status,
        400,
      );
      assert.equal(
        (await request(path, { headers: { "X-Workspace": ids.other } })).status,
        404,
      );
      assert.equal(
        (
          await request(path, {
            method: "PUT",
            body: { state },
            headers: { Origin: "https://evil.example" },
          })
        ).status,
        403,
      );
      assert.equal(
        (
          await request(path, {
            method: "PUT",
            body: { state },
            headers: { Origin: "" },
          })
        ).status,
        403,
      );
      assert.equal(
        (
          await request(path, {
            method: "PUT",
            body: { state },
            headers: { "Sec-Fetch-Site": "cross-site" },
          })
        ).status,
        403,
      );
    },
  );
  await t.test(
    "revision preconditions, strict fields and malformed payloads fail safely",
    async () => {
      assert.equal(
        (
          await request(path, {
            method: "PUT",
            body: { state },
            headers: { "If-Match": "" },
          })
        ).status,
        428,
      );
      assert.equal(
        (
          await request(path, {
            method: "PUT",
            body: { state },
            headers: { "If-Match": "*" },
          })
        ).status,
        400,
      );
      for (const injection of [
        { user_id: ids.owner },
        { organization_id: ids.otherOrg },
        { scope: "supplier" },
        { shared: true },
      ])
        assert.equal(
          (
            await request(path, {
              method: "PUT",
              body: { state, ...injection },
            })
          ).status,
          400,
        );
      const invalid = await request(path, {
        method: "PUT",
        body: { state: { ...state, page: "API-PRIVATE-SENTINEL" } },
      });
      assert.equal(invalid.status, 400);
      assert.doesNotMatch(await invalid.text(), /API-PRIVATE-SENTINEL/);
      assert.equal(
        (await request(path, { method: "PUT", body: "{" })).status,
        400,
      );
      const large = {
        ...state,
        chat: Array.from({ length: 10 }, (_, i) => ({
          id: String(i),
          role: "user",
          text: "x".repeat(30000),
        })),
      };
      assert.equal(
        (await request(path, { method: "PUT", body: { state: large } })).status,
        413,
      );
    },
  );
  await t.test(
    "saves, reloads, conflicts, team opt-in and deletion use the real database",
    async () => {
      let response = await request(path, { method: "PUT", body: { state } });
      assert.equal(response.status, 201);
      assert.equal(response.headers.get("etag"), '"1"');
      assert.equal(response.headers.get("cache-control"), "private, no-store");
      response = await request(path + `?user_id=${ids.owner}`, {
        headers: { "X-Scope": "supplier" },
      });
      assert.deepEqual((await response.json()).record.state, state);
      assert.equal(
        (
          await (
            await request(path, { headers: { Cookie: "verified=owner" } })
          ).json()
        ).record,
        null,
      );
      assert.equal(
        (await request(path, { method: "PUT", body: { state } })).status,
        409,
      );
      assert.equal(
        (
          await request(`/team/${id}`, {
            method: "PUT",
            body: { state, confirm_share: true },
          })
        ).status,
        400,
      );
      response = await request(`/team/${id}`, {
        method: "PUT",
        body: {
          confirm_share: true,
          note: { title: "Next step", body: "A deliberately shared note" },
        },
      });
      assert.equal(response.status, 201);
      const shared = await (
        await request(`/team/${id}`, { headers: { Cookie: "verified=owner" } })
      ).json();
      assert.equal(shared.record.note.title, "Next step");
      assert.doesNotMatch(
        JSON.stringify(shared),
        /API-PRIVATE-SENTINEL|API-COMMERCIAL-SENTINEL/,
      );
      response = await request(path, {
        method: "DELETE",
        headers: { "If-Match": '"1"' },
      });
      assert.equal(response.status, 200);
      assert.equal((await response.json()).deleted, true);
      assert.equal((await request(path)).status, 410);
      const rows = (
        await db.query(
          "select * from wc_persistence.records where visibility='private' and record_id=$1",
          [id],
        )
      ).rows;
      assert.equal(rows[0].context_envelope, null);
      assert.equal(rows[0].commercial_envelope, null);
    },
  );
});
