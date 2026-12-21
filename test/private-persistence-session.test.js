import test from "node:test";
import assert from "node:assert/strict";
import {
  createPersistenceSession,
  createPrivateContextPort,
} from "../src/private-persistence.ts";
import { emptyPrivateSpace } from "../src/private-space.ts";
const id = "40000000-0000-4000-8000-000000000001";
const expiry = "2027-01-18T00:00:00Z";
const conflict = () => Object.assign(Error("Conflict"), { status: 409 });
function storage() {
  let state = null,
    revision = 0;
  const writes = [];
  return {
    writes,
    read: () => ({
      record_id: id,
      revision,
      status: "active",
      expires_at: state ? expiry : null,
      record: state
        ? { state: structuredClone(state), revision, expires_at: expiry }
        : null,
    }),
    port: () => ({
      load: async () => ({
        record_id: id,
        revision,
        status: "active",
        expires_at: state ? expiry : null,
        record: state
          ? { state: structuredClone(state), revision, expires_at: expiry }
          : null,
      }),
      save: async (value, expected) => {
        writes.push({ state: structuredClone(value), revision: expected });
        if (expected !== revision) throw conflict();
        state = structuredClone(value);
        return { revision: ++revision, expires_at: expiry };
      },
      recordId: () => id,
      dispose() {},
      reset: async () => {
        throw Error("Unused");
      },
    }),
  };
}
const edit = (session, change) => {
  const state = structuredClone(session.getSnapshot().initial);
  change(state);
  session.update(state);
  return state;
};

test("hydration finishes before writes, and an unavailable load never creates an empty save", async () => {
  const load = Promise.withResolvers();
  let writes = 0;
  const session = createPersistenceSession({
    load: () => load.promise,
    save: async () => {
      writes++;
    },
    dispose() {},
    recordId: () => id,
  });
  const pending = session.load();
  session.update(emptyPrivateSpace());
  assert.equal(writes, 0);
  assert.equal(session.getSnapshot().initial, null);
  load.reject(Object.assign(Error("Unavailable"), { status: 503 }));
  await pending;
  assert.equal(session.getSnapshot().status, "unavailable");
  session.update(emptyPrivateSpace());
  assert.equal(writes, 0);
  session.dispose();
});

test("save acknowledgements cover only their captured edits and serialize the next generation", async () => {
  const first = Promise.withResolvers(),
    second = Promise.withResolvers(),
    writes = [];
  let active = 0,
    maximum = 0;
  const port = {
    load: async () => ({
      record_id: id,
      revision: 0,
      status: "active",
      expires_at: null,
      record: null,
    }),
    save: async (state, revision) => {
      active++;
      maximum = Math.max(maximum, active);
      writes.push({ state: structuredClone(state), revision });
      const result = await (writes.length === 1 ? first : second).promise;
      active--;
      return result;
    },
    recordId: () => id,
    dispose() {},
  };
  const session = createPersistenceSession(port);
  await session.load();
  const state = edit(session, (s) => (s.chatInput = "First"));
  const pending = session.flush();
  state.chatInput = "Edited during save";
  session.update(state);
  first.resolve({ revision: 1, expires_at: expiry });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(session.getSnapshot().dirty, true);
  assert.equal(writes.length, 2);
  assert.equal(writes[1].revision, 1);
  assert.equal(writes[1].state.chatInput, "Edited during save");
  second.resolve({ revision: 2, expires_at: expiry });
  await pending;
  assert.equal(maximum, 1);
  assert.equal(session.getSnapshot().status, "saved");
  assert.equal(session.getSnapshot().dirty, false);
  session.dispose();
});

test("independent fields merge after a conflict while competing commercial edits require choices", async () => {
  const backing = storage(),
    a = createPersistenceSession(backing.port()),
    b = createPersistenceSession(backing.port());
  await a.load();
  await b.load();
  edit(a, (s) => (s.chatInput = "Unsent buyer message"));
  await a.flush();
  edit(b, (s) => (s.reviewNote = "Independent review"));
  await b.flush();
  assert.equal(backing.read().record.state.chatInput, "Unsent buyer message");
  assert.equal(backing.read().record.state.reviewNote, "Independent review");
  a.dispose();
  b.dispose();
  const c = createPersistenceSession(backing.port()),
    d = createPersistenceSession(backing.port());
  await c.load();
  await d.load();
  edit(c, (s) => (s.create.buyer_mandate = "Ceiling 100"));
  await c.flush();
  edit(d, (s) => (s.create.buyer_mandate = "Ceiling 90"));
  await assert.rejects(d.flush());
  assert.equal(d.getSnapshot().status, "conflict");
  assert.deepEqual(d.getSnapshot().conflicts.paths, ["/create/buyer_mandate"]);
  assert.equal(backing.read().record.state.create.buyer_mandate, "Ceiling 100");
  await d.resolve({ "/create/buyer_mandate": "local" });
  assert.equal(backing.read().record.state.create.buyer_mandate, "Ceiling 90");
  assert.equal(d.getSnapshot().dirty, false);
  c.dispose();
  d.dispose();
});

test("a lost save response is reconciled by reading rather than blindly replaying", async () => {
  const backing = storage(),
    port = backing.port(),
    save = port.save;
  let uncertain = true;
  port.save = async (...args) => {
    const result = await save(...args);
    if (uncertain) {
      uncertain = false;
      throw Error("Connection lost after commit");
    }
    return result;
  };
  const session = createPersistenceSession(port);
  await session.load();
  edit(session, (s) => (s.chatInput = "Committed but not acknowledged"));
  await assert.rejects(session.flush());
  assert.equal(session.getSnapshot().status, "unsaved");
  await session.retry();
  assert.equal(backing.writes.length, 1);
  assert.equal(session.getSnapshot().dirty, false);
  assert.equal(session.getSnapshot().status, "saved");
  session.dispose();
});

test("oversized live conversations stay unsaved without truncation or a retry that replaces them with an older snapshot", async () => {
  const backing = storage(),
    session = createPersistenceSession(backing.port());
  await session.load();
  const state = emptyPrivateSpace();
  state.chat = Array.from({ length: 101 }, (_, index) => ({
    id: String(index),
    role: "user",
    text: `Message ${index}`,
  }));
  const initialRestore = session.getSnapshot().restoreId;
  session.update(state);
  await session.retry();
  assert.equal(session.getSnapshot().status, "unsaved");
  assert.equal(session.getSnapshot().dirty, true);
  assert.equal(session.getSnapshot().restoreId, initialRestore);
  assert.equal(backing.writes.length, 0);
  session.dispose();
});

test("choices are requested again when the saved version changes after a conflict was shown", async () => {
  const backing = storage(),
    a = createPersistenceSession(backing.port()),
    b = createPersistenceSession(backing.port());
  await a.load();
  await b.load();
  edit(a, (s) => (s.create.buyer_mandate = "First remote mandate"));
  await a.flush();
  edit(b, (s) => (s.create.buyer_mandate = "My mandate"));
  await assert.rejects(b.flush());
  const third = createPersistenceSession(backing.port());
  await third.load();
  edit(third, (s) => (s.create.buyer_mandate = "Newer remote mandate"));
  await third.flush();
  await b.resolve({ "/create/buyer_mandate": "remote" });
  assert.equal(b.getSnapshot().status, "conflict");
  assert.equal(
    b.getSnapshot().conflicts.remote.create.buyer_mandate,
    "Newer remote mandate",
  );
  a.dispose();
  b.dispose();
  third.dispose();
});

test("revocation clears decrypted state, and disposal rejects late hydration without notifying another workspace", async () => {
  const backing = storage(),
    port = backing.port();
  let revoked = false,
    disposed = false;
  const load = port.load;
  port.save = async () => {
    throw conflict();
  };
  port.load = async () => {
    if (revoked)
      throw Object.assign(Error("Membership removed"), { status: 404 });
    return load();
  };
  port.dispose = () => {
    disposed = true;
  };
  const session = createPersistenceSession(port);
  await session.load();
  edit(session, (s) => (s.chatInput = "PRIVATE-REVOKED"));
  revoked = true;
  await assert.rejects(session.flush());
  assert.equal(disposed, true);
  assert.equal(session.getSnapshot().initial, null);
  assert.equal(session.getSnapshot().status, "revoked");
  assert.equal(session.getSnapshot().dirty, false);
  const pending = Promise.withResolvers();
  let notified = 0;
  const late = createPersistenceSession({
    ...backing.port(),
    load: () => pending.promise,
  });
  late.subscribe(() => notified++);
  const opened = late.load();
  late.dispose();
  const before = notified;
  pending.resolve(backing.read());
  await opened;
  assert.equal(late.getSnapshot().initial, null);
  assert.equal(notified, before);
});

test("autosave waits for an active model/procurement operation to finish", async () => {
  const backing = storage(),
    session = createPersistenceSession(backing.port(), { debounceMs: 5 });
  await session.load();
  session.setOperationBusy(true);
  edit(session, (s) => (s.chatInput = "Waiting for the reply"));
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(backing.writes.length, 0);
  await assert.rejects(session.flush());
  session.setOperationBusy(false);
  await session.flush();
  assert.equal(backing.writes.length, 1);
  session.dispose();
});

test("the connected transport aborts on disposal and ignores an older read that arrives after a newer one", async () => {
  const pending = [Promise.withResolvers(), Promise.withResolvers()];
  let index = 0,
    signal;
  const port = createPrivateContextPort(
    { key: id, org_id: null, scope: "buyer", name: "Private workspace" },
    async (url, options) => {
      signal = options.signal;
      return pending[index++].promise;
    },
  );
  const older = port.load(),
    newer = port.load();
  pending[1].resolve(
    Response.json({
      record_id: id,
      revision: 0,
      status: "active",
      expires_at: null,
      record: null,
    }),
  );
  await newer;
  pending[0].resolve(
    Response.json({
      record_id: "40000000-0000-4000-8000-000000000002",
      revision: 0,
      status: "active",
      expires_at: null,
      record: null,
    }),
  );
  await assert.rejects(
    older,
    (error) => error.code === "context_session_stale",
  );
  assert.equal(port.recordId(), id);
  port.dispose();
  const late = Promise.withResolvers();
  const closed = createPrivateContextPort(
    { key: id, org_id: null, scope: "buyer", name: "Private workspace" },
    async (url, options) => {
      signal = options.signal;
      return late.promise;
    },
  );
  const load = closed.load();
  closed.dispose();
  assert.equal(signal.aborted, true);
  late.resolve(
    Response.json({
      record_id: id,
      revision: 0,
      status: "active",
      expires_at: null,
      record: null,
    }),
  );
  await assert.rejects(load, /closed/);
  assert.equal(closed.recordId(), null);
});
