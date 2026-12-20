import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { createContextVault } from "../server/private-persistence/vault.js";
import { createPersistenceService } from "../server/private-persistence/service.js";
import { createWorkspaceApp } from "../server/app.js";
import { emptyPrivateSpace } from "../src/private-space.ts";
import {
  database,
  rpcClient,
  ids,
  keys,
} from "../prototypes/private-persistence/tests/harness.js";

test("the connected gateway restores encrypted current snapshots before Negotiator setup and preserves their lifecycle boundaries", async (t) => {
  const { db, client } = await database();
  // Also validates rollout into a staging database where PR #10 was applied manually.
  for (const name of [
    "20261219000100_private_persistence.sql",
    "20261219000200_private_workspace_heads.sql",
  ])
    await db.exec(
      await readFile(
        new URL(`../supabase/migrations/${name}`, import.meta.url),
        "utf8",
      ),
    );
  const env = {
    APP_ORIGIN: "https://companion.test",
    PRIVATE_PERSISTENCE_ENABLED: "true",
    PRIVATE_PERSISTENCE_ACTIVE_KEY: "v1",
    PRIVATE_PERSISTENCE_KEYS_JSON: JSON.stringify(keys),
    WORKSPACE_MEMBERSHIPS_JSON: JSON.stringify({
      [ids.outsider]: [
        {
          key: ids.buyer,
          org_id: ids.org,
          name: "Forged legacy access",
          scope: "buyer",
        },
      ],
    }),
  };
  const app = createWorkspaceApp({
    env,
    serveStatic: false,
    authFactory: (req) => {
      const actor = Object.values(ids).includes(req.get("Cookie"))
        ? req.get("Cookie")
        : null;
      return {
        ...client(actor),
        auth: {
          getUser: async () => ({
            data: { user: actor ? { id: actor } : null },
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
  const base = `http://127.0.0.1:${server.address().port}`;
  const request = (
    path,
    {
      actor = ids.owner,
      workspace = ids.buyer,
      method = "GET",
      body,
      revision,
      headers = {},
    } = {},
  ) =>
    fetch(base + path, {
      method,
      headers: {
        Cookie: actor,
        "X-Workspace": workspace,
        ...(method !== "GET"
          ? { Origin: env.APP_ORIGIN, "Content-Type": "application/json" }
          : {}),
        ...(revision !== undefined ? { "If-Match": `"${revision}"` } : {}),
        ...headers,
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
  const root = "/api/private-persistence/current";
  let id;
  await t.test(
    "database capability, initial discovery and strict request boundaries",
    async () => {
      const session = await (await request("/api/session")).json();
      assert.equal(session.private_persistence.status, "available");
      assert.doesNotMatch(
        JSON.stringify(session),
        /PRIVATE_PERSISTENCE_KEYS|wrapped_key/,
      );
      const response = await request(root);
      assert.equal(response.status, 200);
      assert.match(response.headers.get("cache-control"), /no-store/);
      assert.match(response.headers.get("vary"), /X-Workspace/);
      const current = await response.json();
      id = current.record_id;
      assert.equal(id, ids.buyer);
      assert.equal(current.record, null);
      assert.equal(current.revision, 0);
      assert.equal(
        (await request(root, { actor: "demo-session" })).status,
        401,
      );
      assert.equal((await request(root, { actor: ids.outsider })).status, 404);
      assert.equal(
        (
          await request(`${root}/${id}`, {
            method: "PUT",
            body: { state: emptyPrivateSpace() },
          })
        ).status,
        428,
      );
      assert.equal(
        (
          await request(`${root}/${id}`, {
            method: "PUT",
            revision: 0,
            body: { state: emptyPrivateSpace() },
            headers: { Origin: "https://foreign.test" },
          })
        ).status,
        403,
      );
      assert.equal(
        (
          await request(`${root}/${id}`, {
            method: "PUT",
            revision: 0,
            body: { state: emptyPrivateSpace() },
            headers: { "Sec-Fetch-Site": "cross-site" },
          })
        ).status,
        403,
      );
      assert.equal(
        (
          await request(`${root}/${id}`, {
            method: "PUT",
            revision: 0,
            body: { state: emptyPrivateSpace(), owner_id: ids.member },
          })
        ).status,
        400,
      );
      assert.equal(
        (await request("/api/private-persistence/team/anything")).status,
        404,
      );
    },
  );
  await t.test(
    "personal and both role contexts are usable without OAuth credentials; large valid snapshots remain encrypted",
    async () => {
      const state = emptyPrivateSpace();
      state.chatInput = "OWNER-PRIVATE";
      state.create.buyer_mandate = "OWNER-COMMERCIAL";
      state.chat = Array.from({ length: 4 }, (_, index) => ({
        id: String(index),
        role: "user",
        text: "x".repeat(30000),
      }));
      assert.equal(
        (
          await request(`${root}/${id}`, {
            method: "PUT",
            revision: 0,
            body: { state },
          })
        ).status,
        201,
      );
      const restored = await (await request(root)).json();
      assert.deepEqual(restored.record.state, state);
      assert.equal(restored.record.revision, 1);
      const rows = await db.query("select * from wc_persistence.records");
      assert.doesNotMatch(
        JSON.stringify(rows.rows),
        /OWNER-PRIVATE|OWNER-COMMERCIAL/,
      );
      assert.equal((await request(root, { actor: ids.member })).status, 200);
      assert.equal(
        (await (await request(root, { actor: ids.member })).json()).record,
        null,
      );
      const supplier = await (
        await request(root, { workspace: ids.supplier })
      ).json();
      assert.equal(supplier.record, null);
      assert.equal(
        (
          await request(`${root}/${supplier.record_id}`, {
            workspace: ids.supplier,
            method: "PUT",
            revision: 0,
            body: { state },
          })
        ).status,
        400,
      );
      assert.equal(
        (await request(root, { workspace: ids.personal })).status,
        200,
      );
      assert.equal(
        (await request("/api/requisitions", { workspace: ids.personal }))
          .status,
        409,
      );
      assert.equal(
        (
          await request(`${root}/${id}`, {
            method: "PUT",
            revision: 0,
            body: { state },
          })
        ).status,
        409,
      );
      state.chat.push(
        ...Array.from({ length: 5 }, (_, index) => ({
          id: `extra-${index}`,
          role: "user",
          text: "y".repeat(30000),
        })),
      );
      assert.equal(
        (
          await request(`${root}/${id}`, {
            method: "PUT",
            revision: 1,
            body: { state },
          })
        ).status,
        413,
      );
      assert.equal((await (await request(root)).json()).record.revision, 1);
      assert.equal(
        (
          await request("/api/requisitions", {
            method: "POST",
            body: { payload: "z".repeat(70000) },
          })
        ).status,
        413,
      );
    },
  );
  await t.test(
    "clear creates a discoverable new record and rejects stale writers without resurrecting deleted work",
    async () => {
      const response = await request(`${root}/${id}/reset`, {
        method: "POST",
        revision: 1,
      });
      assert.equal(response.status, 200);
      const fresh = await response.json();
      assert.notEqual(fresh.record_id, id);
      assert.equal(fresh.record, null);
      assert.equal(
        (await (await request(root)).json()).record_id,
        fresh.record_id,
      );
      assert.equal(
        (
          await request(`${root}/${id}`, {
            method: "PUT",
            revision: 1,
            body: { state: emptyPrivateSpace() },
          })
        ).status,
        409,
      );
      const deleted = await db.query(
        "select context_envelope,commercial_envelope,deleted_at from wc_persistence.records where record_id=$1",
        [id],
      );
      assert.equal(deleted.rows[0].context_envelope, null);
      assert.equal(deleted.rows[0].commercial_envelope, null);
      assert.ok(deleted.rows[0].deleted_at);
      const state = emptyPrivateSpace();
      state.chatInput = "NEW-PRIVATE";
      assert.equal(
        (
          await request(`${root}/${fresh.record_id}`, {
            method: "PUT",
            revision: 0,
            body: { state },
          })
        ).status,
        201,
      );
      assert.equal(
        (await (await request(root)).json()).record.state.chatInput,
        "NEW-PRIVATE",
      );
      id = fresh.record_id;
    },
  );
  await t.test(
    "expiry is explicit and reset is revision protected",
    async () => {
      await db.query(
        "update wc_persistence.records set expires_at=now()-interval '1 second' where record_id=$1",
        [id],
      );
      const expired = await (await request(root)).json();
      assert.equal(expired.status, "expired");
      assert.equal(expired.record, null);
      assert.equal(expired.revision, 1);
      assert.equal(
        (
          await request(`${root}/${id}`, {
            method: "PUT",
            revision: 1,
            body: { state: emptyPrivateSpace() },
          })
        ).status,
        410,
      );
      assert.equal(
        (await request(`${root}/${id}/reset`, { method: "POST", revision: 0 }))
          .status,
        409,
      );
      assert.equal(
        (await request(`${root}/${id}/reset`, { method: "POST", revision: 1 }))
          .status,
        200,
      );
    },
  );
  await t.test(
    "revoked database access defeats stale legacy membership and blocks every later read",
    async () => {
      await db.query(
        "delete from worktime.workspace_grants where workspace_id=$1 and user_id=$2",
        [ids.buyer, ids.member],
      );
      assert.equal((await request(root, { actor: ids.member })).status, 404);
      assert.equal((await request(root, { actor: ids.outsider })).status, 404);
      const denied = await client(ids.owner, "service_role").rpc(
        "wc_persistence_ui_current",
        { target_workspace: ids.buyer },
      );
      assert.ok(denied.error);
      const anon = await client(null, "anon").rpc("wc_persistence_ui_ready");
      assert.ok(anon.error);
      await assert.rejects(
        db.exec(
          await readFile(
            new URL(
              "../prototypes/private-persistence/rollback.sql",
              import.meta.url,
            ),
            "utf8",
          ),
        ),
        /Connected private persistence/,
      );
      await db.exec("rollback");
      assert.ok(
        (
          await db.query(
            "select to_regclass('wc_persistence.ui_heads') as present",
          )
        ).rows[0].present,
      );
    },
  );
});

test("private saving capability stays disabled or unavailable unless both separate keys and the database RPC are ready", async () => {
  const { privatePersistence } =
    await import("../server/private-persistence.js");
  assert.equal(
    (await privatePersistence({}, "staging").capability()).status,
    "disabled",
  );
  assert.equal(
    (
      await privatePersistence(
        { PRIVATE_PERSISTENCE_ENABLED: "true" },
        "staging",
      ).capability()
    ).status,
    "unavailable",
  );
  const configured = {
    PRIVATE_PERSISTENCE_ENABLED: "true",
    PRIVATE_PERSISTENCE_KEYS_JSON: JSON.stringify(keys),
    PRIVATE_PERSISTENCE_ACTIVE_KEY: "v1",
  };
  assert.equal(
    (
      await privatePersistence(configured, "staging").capability({
        rpc: async () => ({ error: { code: "missing" } }),
      })
    ).status,
    "unavailable",
  );
  assert.equal(
    (
      await privatePersistence(
        { ...configured, INTEGRATION_ENCRYPTION_KEY: keys.v1 },
        "staging",
      ).capability({ rpc: async () => ({ data: { version: 1 } }) })
    ).status,
    "unavailable",
  );
});

test("the current snapshot pointer and replacement record survive a database and service restart", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "companion-ui-persistence-"));
  let activeDb;
  t.after(async () => {
    await activeDb?.close();
    await rm(directory, { recursive: true, force: true });
  });
  const fixture = await database(directory);
  activeDb = fixture.db;
  for (const name of [
    "20261219000100_private_persistence.sql",
    "20261219000200_private_workspace_heads.sql",
  ])
    await activeDb.exec(
      await readFile(
        new URL(`../supabase/migrations/${name}`, import.meta.url),
        "utf8",
      ),
    );
  const create = () =>
    createPersistenceService(
      createContextVault({ keys, activeKey: "v1", namespace: "staging" }),
      { currentRecord: true },
    );
  let service = create();
  const before = await service.current(
    fixture.client(ids.owner),
    ids.owner,
    ids.buyer,
  );
  await service.write(
    fixture.client(ids.owner),
    ids.owner,
    ids.buyer,
    before.record_id,
    false,
    0,
    { state: emptyPrivateSpace() },
  );
  const replacement = await service.reset(
    fixture.client(ids.owner),
    ids.owner,
    ids.buyer,
    before.record_id,
    1,
  );
  const state = emptyPrivateSpace();
  state.chatInput = "DURABLE-UI-AFTER-RESTART";
  state.create.buyer_name = "Buyer signatory";
  await service.write(
    fixture.client(ids.owner),
    ids.owner,
    ids.buyer,
    replacement.record_id,
    false,
    0,
    { state },
  );
  await activeDb.close();
  activeDb = undefined;
  activeDb = new PGlite(directory);
  service = create();
  const restored = await service.current(
    rpcClient(activeDb, ids.owner),
    ids.owner,
    ids.buyer,
  );
  assert.equal(restored.record_id, replacement.record_id);
  assert.deepEqual(restored.record.state, state);
  assert.equal(restored.record.revision, 1);
});
