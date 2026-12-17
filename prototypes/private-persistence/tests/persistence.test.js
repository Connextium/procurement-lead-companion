import test from "node:test";
import assert from "node:assert/strict";
import { readFile, mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { PGlite } from "@electric-sql/pglite";
import { emptyPrivateSpace } from "../../../src/private-space.ts";
import { createContextVault, encryptionContext } from "../vault.js";
import { createPersistenceService } from "../service.js";
import { database, rpcClient, ids, keys, recordId } from "./harness.js";

const vault = () =>
  createContextVault({ keys, activeKey: "v1", namespace: "local" });
const status = (code) => (error) => error.status === code;

test("encrypted private drafts survive closing and reopening a file-backed database", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "companion-persistence-"));
  let activeDb;
  t.after(async () => {
    await activeDb?.close();
    await rm(directory, { recursive: true, force: true });
  });
  const initial = await database(directory);
  activeDb = initial.db;
  const id = recordId(),
    state = emptyPrivateSpace();
  state.chatInput = "RESTORED-AFTER-DATABASE-RESTART";
  await createPersistenceService(vault()).write(
    initial.client(ids.member),
    ids.member,
    ids.buyer,
    id,
    false,
    0,
    { state },
  );
  await activeDb.close();
  activeDb = undefined;
  activeDb = new PGlite(directory);
  const restored = await createPersistenceService(vault()).read(
    rpcClient(activeDb, ids.member),
    ids.member,
    ids.buyer,
    id,
    false,
  );
  assert.deepEqual(restored.state, state);
  assert.equal(restored.revision, 1);
});

test("encryption binds every scope field, compartment and revision; supports key rotation", () => {
  const c = {
    workspace_id: ids.buyer,
    organization_id: ids.org,
    scope: "buyer",
    actor_id: ids.member,
  };
  const context = encryptionContext(c, recordId(), "private", 1, "personal");
  const v = vault(),
    sealed = v.seal({ secret: "UNSENT-PRIVATE" }, context);
  assert.doesNotMatch(JSON.stringify(sealed), /UNSENT-PRIVATE/);
  assert.notDeepEqual(v.seal({ secret: "UNSENT-PRIVATE" }, context), sealed);
  assert.deepEqual(v.open(sealed, context), { secret: "UNSENT-PRIVATE" });
  for (let index = 0; index < context.length; index++) {
    const changed = [...context];
    changed[index] = `${changed[index]}-forged`;
    assert.throws(() => v.open(sealed, changed), status(503));
  }
  for (const field of ["data", "tag", "iv"]) {
    const changed = structuredClone(sealed);
    const bytes = Buffer.from(changed[field], "base64");
    bytes[0] ^= 1;
    changed[field] = bytes.toString("base64");
    assert.throws(() => v.open(changed, context), status(503));
  }
  const wrongNamespace = createContextVault({
    keys,
    activeKey: "v1",
    namespace: "staging",
  });
  assert.throws(() => wrongNamespace.open(sealed, context), status(503));
  const rotated = createContextVault({
    keys,
    activeKey: "v2",
    namespace: "local",
  });
  assert.deepEqual(rotated.open(sealed, context), { secret: "UNSENT-PRIVATE" });
  const fresh = rotated.seal(rotated.open(sealed, context), context);
  assert.equal(fresh.kid, "v2");
  const newOnly = createContextVault({
    keys: { v2: keys.v2 },
    activeKey: "v2",
    namespace: "local",
  });
  assert.throws(() => newOnly.open(sealed, context), status(503));
  assert.deepEqual(newOnly.open(fresh, context), { secret: "UNSENT-PRIVATE" });
  assert.throws(() =>
    createContextVault({
      keys: { bad: "short" },
      activeKey: "bad",
      namespace: "local",
    }),
  );
});

test("real PostgreSQL migration and encrypted service isolation", async (t) => {
  const { db, client } = await database();
  t.after(() => db.close());
  const service = createPersistenceService(vault());
  const owner = client(ids.owner),
    member = client(ids.member),
    teammate = client(ids.teammate),
    outsider = client(ids.outsider);
  const write = (actor, workspace, record, rev, state, shared = false) =>
    service.write(
      client(actor),
      actor,
      workspace,
      record,
      shared,
      rev,
      shared ? state : { state },
    );
  const read = (actor, workspace, record, shared = false) =>
    service.read(client(actor), actor, workspace, record, shared);

  await t.test("anon, raw tables and maintenance are denied", async () => {
    assert.equal(
      (
        await client(null, "anon").rpc("wc_persistence_context", {
          target_workspace: ids.buyer,
        })
      ).error.code,
      "42501",
    );
    assert.equal(
      (
        await client(null).rpc("wc_persistence_context", {
          target_workspace: ids.buyer,
        })
      ).error.code,
      "PT401",
    );
    assert.equal(
      (await member.rpc("wc_persistence_expire")).error.code,
      "42501",
    );
    const { rows } = await db.query(
      "select has_schema_privilege('authenticated','wc_persistence','usage') as schema_access, has_table_privilege('authenticated','wc_persistence.records','select') as table_access",
    );
    assert.deepEqual(rows[0], { schema_access: false, table_access: false });
  });

  await t.test(
    "personal and commercial compartments survive a new service instance",
    async () => {
      const id = recordId(),
        state = emptyPrivateSpace();
      state.chatInput = "UNSENT-PRIVATE";
      state.reviewNote = "REVIEW-PRIVATE";
      state.create.buyer_mandate = "CEILING-PRIVATE";
      state.advisorThreads.req_one = [
        { id: "one", role: "user", text: "CASE-PRIVATE" },
      ];
      state.page = "sourcing";
      state.selectedId = "req_one";
      await write(ids.member, ids.buyer, id, 0, state);
      const restarted = createPersistenceService(vault());
      assert.deepEqual(
        (
          await restarted.read(
            client(ids.member),
            ids.member,
            ids.buyer,
            id,
            false,
          )
        ).state,
        state,
      );
      const row = (
        await db.query(
          "select * from wc_persistence.records where record_id=$1",
          [id],
        )
      ).rows[0];
      assert.doesNotMatch(
        JSON.stringify(row),
        /UNSENT-PRIVATE|REVIEW-PRIVATE|CEILING-PRIVATE|CASE-PRIVATE/,
      );
      const ctx = (
        await member.rpc("wc_persistence_context", {
          target_workspace: ids.buyer,
        })
      ).data;
      const personal = vault().open(
        row.context_envelope,
        encryptionContext(ctx, id, "private", 1, "personal"),
      );
      const commercial = vault().open(
        row.commercial_envelope,
        encryptionContext(ctx, id, "private", 1, "commercial"),
      );
      assert.equal(personal.create, undefined);
      assert.equal(personal.quoteDrafts, undefined);
      assert.equal(personal.mandate, undefined);
      assert.equal(commercial.create.buyer_mandate, "CEILING-PRIVATE");
      assert.equal(commercial.chatInput, undefined);
      assert.equal(await read(ids.owner, ids.buyer, id), null); // Manager has no private-content override.
      assert.equal(await read(ids.teammate, ids.buyer, id), null);
      assert.equal(await read(ids.member, ids.buyer, id, true), null);
    },
  );

  await t.test(
    "cross-organization, workspace and role boundaries are enforced",
    async () => {
      const id = recordId(),
        buying = emptyPrivateSpace(),
        supplying = emptyPrivateSpace();
      buying.create.buyer_mandate = "BUYER-CEILING";
      supplying.quoteDrafts.req_one = {
        supplier_mandate: "SUPPLIER-MARGIN",
        supplier_opening_quote: "Offer",
      };
      await write(ids.owner, ids.buyer, id, 0, buying);
      await write(ids.owner, ids.supplier, id, 0, supplying);
      assert.equal(
        (await read(ids.owner, ids.buyer, id)).state.create.buyer_mandate,
        "BUYER-CEILING",
      );
      assert.equal(
        (await read(ids.owner, ids.supplier, id)).state.quoteDrafts.req_one
          .supplier_mandate,
        "SUPPLIER-MARGIN",
      );
      assert.equal(await read(ids.owner, ids.personal, id), null);
      await assert.rejects(
        () => read(ids.member, ids.supplier, id),
        status(404),
      );
      await assert.rejects(() => read(ids.member, ids.other, id), status(404));
      await assert.rejects(
        () => read(ids.outsider, ids.buyer, id),
        status(404),
      );
      await assert.rejects(
        () => write(ids.owner, ids.buyer, recordId(), 0, supplying),
        status(400),
      );
      await assert.rejects(
        () => write(ids.owner, ids.supplier, recordId(), 0, buying),
        status(400),
      );
      await assert.rejects(
        () => service.read(owner, ids.member, ids.buyer, id, false),
        status(401),
      );
    },
  );

  await t.test(
    "team sharing is explicit, narrow, scoped, and author/manager editable",
    async () => {
      const id = recordId();
      await assert.rejects(() =>
        write(
          ids.member,
          ids.buyer,
          id,
          0,
          { note: { title: "Status", body: "Reviewed" } },
          true,
        ),
      );
      await assert.rejects(() =>
        write(
          ids.member,
          ids.buyer,
          id,
          0,
          { confirm_share: true, state: emptyPrivateSpace() },
          true,
        ),
      );
      await write(
        ids.member,
        ids.buyer,
        id,
        0,
        { confirm_share: true, note: { title: "Status", body: "Reviewed" } },
        true,
      );
      assert.equal(
        (await read(ids.teammate, ids.buyer, id, true)).note.body,
        "Reviewed",
      );
      assert.equal(await read(ids.member, ids.buyer, id), null);
      await assert.rejects(
        () =>
          write(
            ids.teammate,
            ids.buyer,
            id,
            1,
            {
              confirm_share: true,
              note: { title: "Changed", body: "Not mine" },
            },
            true,
          ),
        status(403),
      );
      await write(
        ids.owner,
        ids.buyer,
        id,
        1,
        {
          confirm_share: true,
          note: { title: "Status", body: "Approved for team" },
        },
        true,
      );
      assert.equal((await read(ids.member, ids.buyer, id, true)).revision, 2);
      assert.equal(await read(ids.owner, ids.supplier, id, true), null);
      await assert.rejects(
        () => read(ids.outsider, ids.buyer, id, true),
        status(404),
      );
    },
  );

  await t.test(
    "database ciphertext transplantation between records fails without reflecting content",
    async () => {
      const first = recordId(),
        second = recordId(),
        state = emptyPrivateSpace();
      state.chatInput = "TRANSPLANT-SECRET";
      await write(ids.member, ids.buyer, first, 0, state);
      await write(ids.member, ids.buyer, second, 0, emptyPrivateSpace());
      await db.query(
        "update wc_persistence.records set context_envelope=(select context_envelope from wc_persistence.records where record_id=$1) where record_id=$2",
        [first, second],
      );
      await assert.rejects(
        () => read(ids.member, ids.buyer, second),
        (error) =>
          error.status === 503 && !error.message.includes("TRANSPLANT-SECRET"),
      );
      assert.equal(
        (await read(ids.member, ids.buyer, first)).state.chatInput,
        "TRANSPLANT-SECRET",
      );
    },
  );

  await t.test(
    "optimistic concurrent saves keep exactly one winner",
    async () => {
      const id = recordId(),
        base = emptyPrivateSpace();
      await write(ids.member, ids.buyer, id, 0, base);
      const results = await Promise.allSettled(
        ["first", "second"].map((chatInput) =>
          write(ids.member, ids.buyer, id, 1, { ...base, chatInput }),
        ),
      );
      assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
      assert.equal(
        results.find((r) => r.status === "rejected").reason.status,
        409,
      );
      assert.equal((await read(ids.member, ids.buyer, id)).revision, 2);
      await assert.rejects(
        () => write(ids.member, ids.buyer, id, 0, base),
        status(409),
      );
    },
  );

  await t.test(
    "workspace grant revocation between context lookup and write denies the write",
    async () => {
      const id = recordId();
      const racing = {
        rpc: async (name, args) => {
          if (name === "wc_persistence_write")
            await db.query(
              "delete from worktime.workspace_grants where workspace_id=$1 and user_id=$2",
              [ids.buyer, ids.member],
            );
          return member.rpc(name, args);
        },
      };
      await assert.rejects(
        () =>
          service.write(racing, ids.member, ids.buyer, id, false, 0, {
            state: emptyPrivateSpace(),
          }),
        status(404),
      );
      assert.equal(
        (
          await db.query(
            "select count(*)::int as n from wc_persistence.records where record_id=$1",
            [id],
          )
        ).rows[0].n,
        0,
      );
      await db.query(
        "insert into worktime.workspace_grants(workspace_id,user_id,granted_by) values($1,$2,$3)",
        [ids.buyer, ids.member, ids.owner],
      );
    },
  );

  await t.test(
    "organization revocation denies private/team reads, saves and deletes despite a remaining grant",
    async () => {
      const id = recordId(),
        team = recordId(),
        state = emptyPrivateSpace();
      await write(ids.member, ids.buyer, id, 0, state);
      await write(
        ids.member,
        ids.buyer,
        team,
        0,
        {
          confirm_share: true,
          note: { title: "Team", body: "Shared deliberately" },
        },
        true,
      );
      await db.query(
        "delete from worktime.organization_members where organization_id=$1 and user_id=$2",
        [ids.org, ids.member],
      );
      await assert.rejects(() => read(ids.member, ids.buyer, id), status(404));
      await assert.rejects(
        () => read(ids.member, ids.buyer, team, true),
        status(404),
      );
      await assert.rejects(
        () => write(ids.member, ids.buyer, id, 1, state),
        status(404),
      );
      await assert.rejects(
        () =>
          service.write(
            member,
            ids.member,
            ids.buyer,
            id,
            false,
            1,
            null,
            true,
          ),
        status(404),
      );
      await db.query(
        "insert into worktime.organization_members(organization_id,user_id) values($1,$2)",
        [ids.org, ids.member],
      );
    },
  );

  await t.test(
    "retention is bounded in SQL and expiration wipes both encrypted compartments",
    async () => {
      const id = recordId(),
        state = emptyPrivateSpace();
      await write(ids.member, ids.buyer, id, 0, state);
      const args = {
        target_workspace: ids.buyer,
        target_record: recordId(),
        shared: false,
        expected_revision: 0,
        expected_organization: ids.org,
        expected_scope: "buyer",
        context_envelope: null,
        commercial_envelope: null,
        retention_days: 31,
        erase: false,
      };
      assert.equal(
        (await member.rpc("wc_persistence_write", args)).error.code,
        "PT400",
      );
      await db.query(
        "update wc_persistence.records set expires_at=now()-interval '1 day' where record_id=$1",
        [id],
      );
      await assert.rejects(() => read(ids.member, ids.buyer, id), status(410));
      await assert.rejects(
        () => write(ids.member, ids.buyer, id, 1, state),
        status(410),
      );
      const result = await client(null, "service_role").rpc(
        "wc_persistence_expire",
      );
      assert.equal(result.error, null);
      assert.equal(result.data, 1);
      const row = (
        await db.query(
          "select * from wc_persistence.records where record_id=$1",
          [id],
        )
      ).rows[0];
      assert.equal(row.context_envelope, null);
      assert.equal(row.commercial_envelope, null);
      assert.equal(row.revision, 2);
      await assert.rejects(
        () => write(ids.member, ids.buyer, id, 0, state),
        status(409),
      );
    },
  );

  await t.test(
    "delete clears ciphertext, preserves a revision tombstone and redacts audit events",
    async () => {
      const id = recordId(),
        state = emptyPrivateSpace();
      state.chatInput = "DELETE-MY-CONTENT";
      await write(ids.member, ids.buyer, id, 0, state);
      await assert.rejects(
        () =>
          service.write(
            member,
            ids.member,
            ids.buyer,
            id,
            false,
            0,
            null,
            true,
          ),
        status(409),
      );
      const deleted = await service.write(
        member,
        ids.member,
        ids.buyer,
        id,
        false,
        1,
        null,
        true,
      );
      assert.equal(deleted.revision, 2);
      assert.equal(deleted.deleted, true);
      await assert.rejects(() => read(ids.member, ids.buyer, id), status(410));
      await assert.rejects(
        () => write(ids.member, ids.buyer, id, 2, state),
        status(410),
      );
      const row = (
        await db.query(
          "select * from wc_persistence.records where record_id=$1",
          [id],
        )
      ).rows[0];
      assert.equal(row.context_envelope, null);
      assert.equal(row.commercial_envelope, null);
      const audits = (await db.query("select * from wc_persistence.audit"))
        .rows;
      assert.doesNotMatch(
        JSON.stringify(audits),
        /DELETE-MY-CONTENT|CEILING-PRIVATE|UNSENT-PRIVATE|@prototype|wrapped_key/,
      );
      await db.exec(
        "update wc_persistence.audit set occurred_at=now()-interval '91 days'",
      );
      await client(null, "service_role").rpc("wc_persistence_expire");
      assert.equal(
        (await db.query("select count(*)::int as n from wc_persistence.audit"))
          .rows[0].n,
        0,
      );
    },
  );

  await t.test(
    "workspace attachment fails closed on old ciphertext and stale scope writes",
    async () => {
      const id = recordId();
      await write(ids.owner, ids.personal, id, 0, emptyPrivateSpace());
      const before = (
        await owner.rpc("wc_persistence_context", {
          target_workspace: ids.personal,
        })
      ).data;
      await db.query(
        "update worktime.workspaces set organization_id=$1 where id=$2",
        [ids.org, ids.personal],
      );
      await assert.rejects(
        () => read(ids.owner, ids.personal, id),
        status(409),
      );
      const result = await owner.rpc("wc_persistence_write", {
        target_workspace: ids.personal,
        target_record: id,
        shared: false,
        expected_revision: 1,
        expected_organization: before.organization_id,
        expected_scope: before.scope,
        context_envelope: null,
        commercial_envelope: null,
        retention_days: 1,
        erase: false,
      });
      assert.equal(result.error.code, "PT409");
    },
  );

  await t.test(
    "account deletion removes owned private envelopes and anonymizes retained team metadata",
    async () => {
      await db.query("delete from auth.users where id=$1", [ids.member]);
      assert.equal(
        (
          await db.query(
            "select count(*)::int as n from wc_persistence.records where owner_id=$1",
            [ids.member],
          )
        ).rows[0].n,
        0,
      );
      assert.equal(
        (
          await db.query(
            "select count(*)::int as n from wc_persistence.audit where actor_id=$1",
            [ids.member],
          )
        ).rows[0].n,
        0,
      );
      assert.equal(
        (
          await db.query(
            "select count(*)::int as n from wc_persistence.records where visibility='team' and created_by is null",
          )
        ).rows[0].n > 0,
        true,
      );
    },
  );

  await t.test(
    "isolated rollback removes only prototype functions and storage",
    async () => {
      await db.exec(
        await readFile(new URL("../rollback.sql", import.meta.url), "utf8"),
      );
      assert.equal(
        (await db.query("select to_regnamespace('wc_persistence') as schema"))
          .rows[0].schema,
        null,
      );
      assert.equal(
        (await owner.rpc("worktime_workspace", { workspace_id: ids.buyer }))
          .data.scope,
        "buyer",
      );
    },
  );
});
