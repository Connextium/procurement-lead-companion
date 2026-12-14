import test from "node:test";
import assert from "node:assert/strict";
import {
  ownedWorkspaces,
  selectSpace,
  privateSpaceKey,
  readRoute,
  entryStage,
} from "../src/workspaces.ts";
import {
  createPrivateSpaceStore,
  emptyPrivateSpace,
} from "../src/private-space.ts";
import {
  readDemoSession,
  saveDemoSession,
  clearDemoSession,
  DEMO_SESSION_KEY,
} from "../src/demo-session.ts";

const buyer = {
  key: "acme-buyer",
  workspace_id: "acme",
  org_id: "acme-org",
  name: "Acme",
  scope: "buyer",
};
const supplier = { ...buyer, key: "acme-supplier", scope: "supplier" };
const otherBuyer = {
  ...buyer,
  key: "pacific-buyer",
  workspace_id: "pacific",
  org_id: "pacific-org",
  name: "Pacific",
};
function storage() {
  const values = new Map();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: (key) => values.delete(key),
  };
}

test("one organization workspace can expose both authorized market-role spaces", () => {
  const workspaces = ownedWorkspaces([buyer, supplier, otherBuyer]);
  assert.equal(workspaces.length, 2);
  assert.deepEqual(
    workspaces[0].spaces.map((s) => s.scope),
    ["buyer", "supplier"],
  );
  assert.equal(
    selectSpace([buyer, supplier], "acme", "supplier").key,
    supplier.key,
  );
  assert.throws(
    () => selectSpace([buyer, otherBuyer], "acme", "supplier"),
    /do not have access/,
  );
  assert.throws(
    () => ownedWorkspaces([buyer, { ...supplier, org_id: "wrong-org" }]),
    /one organization/,
  );
});

test("switching Buyer and Supplier spaces preserves their separate conversation and private draft", () => {
  const disk = storage();
  const spaces = createPrivateSpaceStore("avery", disk);
  const buying = emptyPrivateSpace();
  buying.chat = [{ id: "one", role: "user", text: "BUYER-ONLY conversation" }];
  buying.create.buyer_mandate = "BUYER-ONLY private limit";
  buying.advisorThreads.req_one = [
    { id: "case-one", role: "assistant", text: "Buyer brief interpretation" },
  ];
  const supplying = emptyPrivateSpace();
  supplying.chat = [
    { id: "two", role: "user", text: "SUPPLIER-ONLY conversation" },
  ];
  supplying.quoteDrafts.req_incoming = {
    supplier_mandate: "SUPPLIER-ONLY private margin",
    supplier_opening_quote: "Sample shared quote",
  };
  spaces.write(buyer, buying);
  spaces.write(supplier, supplying);
  assert.equal(
    spaces.read(buyer).create.buyer_mandate,
    "BUYER-ONLY private limit",
  );
  assert.equal(
    spaces.read(supplier).quoteDrafts.req_incoming.supplier_mandate,
    "SUPPLIER-ONLY private margin",
  );
  assert.equal(spaces.read(supplier).create.buyer_mandate, "");
  assert.deepEqual(spaces.read(supplier).advisorThreads, {});
  const refreshed = createPrivateSpaceStore("avery", disk);
  assert.equal(refreshed.read(buyer).chat[0].text, "BUYER-ONLY conversation");
  assert.equal(
    refreshed.read(supplier).chat[0].text,
    "SUPPLIER-ONLY conversation",
  );
});

test("private-space cache is isolated by user, workspace and role, and returns copies", () => {
  const disk = storage();
  const first = createPrivateSpaceStore("avery", disk);
  const buying = emptyPrivateSpace();
  buying.create.buyer_mandate = "private";
  first.write(buyer, buying);
  assert.notEqual(
    privateSpaceKey("avery", buyer),
    privateSpaceKey("avery", supplier),
  );
  assert.notEqual(
    privateSpaceKey("avery", buyer),
    privateSpaceKey("morgan", buyer),
  );
  assert.equal(
    createPrivateSpaceStore("morgan", disk).read(buyer).create.buyer_mandate,
    "",
  );
  assert.equal(first.read(otherBuyer).create.buyer_mandate, "");
  const copy = first.read(buyer);
  copy.create.buyer_mandate = "changed";
  assert.equal(first.read(buyer).create.buyer_mandate, "private");
});

test("connected-context default is memory-only and malformed demo data fails safely", () => {
  const spaces = createPrivateSpaceStore("real-user");
  const snapshot = emptyPrivateSpace();
  snapshot.chatInput = "Private question";
  spaces.write(buyer, snapshot);
  assert.equal(spaces.read(buyer).chatInput, "Private question");
  assert.equal(createPrivateSpaceStore("real-user").read(buyer).chatInput, "");
  const disk = storage();
  disk.setItem(
    `work-companion.demo-space.v1:${privateSpaceKey("avery", buyer)}`,
    '{"version":999}',
  );
  assert.deepEqual(
    createPrivateSpaceStore("avery", disk).read(buyer),
    emptyPrivateSpace(),
  );
});

test("protected workplace routes require identity and an assigned private space", () => {
  const route = readRoute("#/app/documents");
  assert.equal(route.kind, "workplace");
  assert.equal(entryStage(route, false, false), "login");
  assert.equal(entryStage(route, true, false), "workspaces");
  assert.equal(entryStage(route, true, true), "workplace");
  assert.equal(readRoute("#https://untrusted.example").kind, "landing");
  assert.equal(readRoute("#/app/https://untrusted.example").page, "home");
});

test("demo sign-in can resume, expires safely and signs out without deleting role-space data", () => {
  const disk = storage(),
    now = 100000;
  const session = { version: 1, startedAt: now, memberKey: "acme-buyer" };
  saveDemoSession(disk, session);
  assert.deepEqual(readDemoSession(disk, now + 1000), session);
  assert.equal(readDemoSession(disk, now + 8 * 60 * 60 * 1000), null);
  assert.equal(readDemoSession(disk, now - 1), null);
  clearDemoSession(disk);
  assert.equal(readDemoSession(disk, now), null);
  disk.setItem(DEMO_SESSION_KEY, "bad json");
  assert.equal(readDemoSession(disk, now), null);
});

test("Settings is a protected system page independent of workspace selection", () => {
  const route = readRoute("#/settings?organization=organization-a");
  assert.deepEqual(route, {
    kind: "settings",
    organizationId: "organization-a",
  });
  assert.equal(entryStage(route, false, false), "login");
  assert.equal(entryStage(route, true, false), "settings");
  assert.equal(entryStage(route, true, true), "settings");
  assert.equal(readRoute("#/settings-injected").kind, "landing");
  assert.deepEqual(readRoute("#/app/settings"), {
    kind: "workplace",
    page: "settings",
  });
});
